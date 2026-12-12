import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../platform/database/prisma.service';
import { RedisService } from '../../platform/redis/redis.service';
import { SlotService, NEXT_SLOT_NONE_SENTINEL } from '../../scheduling/services/slot.service';
import { ElasticsearchClient } from '../elasticsearch.client';
import { SearchRepository, HybridDoctorCandidate } from '../repositories/search.repository';
import { SearchPresenter, DoctorSearchResponseView } from '../presenters/search.presenter';
import { SearchIndexService } from './search-index.service';
import { SEMANTIC_VECTOR_DIM, UnifiedDoctorSearchQuery } from '@medibook/shared';

/**
 * Unified Search Domain Service orchestrating Elasticsearch / Lucene +
 * PostgreSQL pgvector HNSW + tsvector RRF hybrid ranking.
 */
@Injectable()
export class SearchService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(forwardRef(() => SlotService)) private readonly slotService: SlotService,
    @Inject(ElasticsearchClient) private readonly esClient: ElasticsearchClient,
    @Inject(SearchRepository) private readonly searchRepo: SearchRepository,
    @Inject(SearchIndexService) private readonly searchIndex: SearchIndexService,
    @Inject(SearchPresenter) private readonly presenter: SearchPresenter,
  ) {}

  async searchDoctors(query: UnifiedDoctorSearchQuery): Promise<DoctorSearchResponseView> {
    await this.searchIndex.ensureIndexedIfMissing();

    const searchText = (query.q ?? query.symptom ?? '').trim();
    const page = query.page || 1;
    const limit = Math.min(50, Math.max(1, query.limit || 12));

    const [pgResult, esResult] = await Promise.all([
      this.searchRepo.hybridSearchDoctors({
        rawQuery: searchText || undefined,
        specialty: query.specialty,
        maxFeePaise: query.maxFeePaise,
        minRating: query.minRating,
        userLat: query.userLat,
        userLng: query.userLng,
        maxDistanceKm: query.maxDistanceKm,
        limit: 100,
      }),
      this.esClient.isConfigured()
        ? this.esClient.searchDoctors({
            query: searchText || undefined,
            specialty: query.specialty,
            maxFeePaise: query.maxFeePaise,
            minRating: query.minRating,
            page: 1,
            limit: 100,
          })
        : Promise.resolve(null),
    ]);

    const engine: DoctorSearchResponseView['engine'] = esResult
      ? 'elasticsearch+pgvector-hybrid'
      : 'pgvector-hybrid';

    const candidateById = new Map<string, HybridDoctorCandidate>();
    for (const c of pgResult.candidates) {
      candidateById.set(c.id, c);
    }

    // Reciprocal Rank Fusion (RRF) between PostgreSQL pgvector+tsvector and Elasticsearch Lucene hits
    const rrfScores = new Map<string, number>();
    const highlightMap = new Map<string, string[]>();
    const esScoreMap = new Map<string, number>();

    const k = 60;
    pgResult.candidates.forEach((c, idx) => {
      const baseSignal =
        c.semanticScore * 0.5 + Math.min(c.bm25Score, 1) * 0.3 + c.trgmScore * 0.2;
      const rankContribution = searchText ? 1 / (k + idx + 1) + baseSignal * 0.05 : baseSignal;
      rrfScores.set(c.id, (rrfScores.get(c.id) ?? 0) + rankContribution);
    });

    if (esResult) {
      esResult.hits.forEach((h, idx) => {
        esScoreMap.set(h.doctorId, h.score);
        if (h.highlights.length > 0) {
          highlightMap.set(h.doctorId, h.highlights);
        }
        const rankContribution = 1 / (k + idx + 1) + (h.score > 0 ? Math.min(h.score, 20) * 0.002 : 0);
        rrfScores.set(h.doctorId, (rrfScores.get(h.doctorId) ?? 0) + rankContribution);
      });
    }

    // Filter irrelevant low-confidence candidates only when user typed a specific query and ES also ran or strong text filter is needed
    let ranked = Array.from(candidateById.values());
    if (searchText.length > 0) {
      const strongMatches = ranked.filter(
        (c) =>
          c.semanticScore >= 0.22 ||
          c.bm25Score > 0.01 ||
          c.trgmScore >= 0.16 ||
          esScoreMap.has(c.id),
      );
      if (strongMatches.length > 0) {
        ranked = strongMatches;
      }
    }

    const computeCompositeScore = (c: HybridDoctorCandidate) => {
      const esBoost = esScoreMap.has(c.id) ? Math.min(esScoreMap.get(c.id)! / 10, 0.4) : 0;
      return c.semanticScore * 0.45 + Math.min(c.bm25Score, 1) * 0.3 + c.trgmScore * 0.15 + esBoost;
    };

    const sortBy = query.sortBy || (searchText ? 'RELEVANCE' : 'EXPERIENCE_DESC');
    ranked.sort((a, b) => {
      if (sortBy === 'FEE_ASC') {
        return a.consultationFeePaise - b.consultationFeePaise;
      }
      if (sortBy === 'RATING_DESC') {
        return b.ratingAvg - a.ratingAvg || b.ratingCount - a.ratingCount;
      }
      if (sortBy === 'DISTANCE_ASC') {
        return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
      }
      if (sortBy === 'EXPERIENCE_DESC') {
        return b.experienceYears - a.experienceYears || b.ratingAvg - a.ratingAvg;
      }
      const rrfDiff = (rrfScores.get(b.id) ?? 0) - (rrfScores.get(a.id) ?? 0);
      if (Math.abs(rrfDiff) > 1e-6) return rrfDiff;
      return b.ratingAvg - a.ratingAvg;
    });

    const total = ranked.length;
    const startIdx = (page - 1) * limit;
    const pageDoctors = ranked.slice(startIdx, startIdx + limit);

    // Batch fetch next available slot via single Redis MGET
    const client = this.redis.getClient();
    const slotMap = new Map<string, string | null>();
    if (client && pageDoctors.length > 0) {
      try {
        const keys = pageDoctors.map((d) => `cache:next_slot:${d.id}`);
        const cached = await client.mget(...keys);
        for (let i = 0; i < pageDoctors.length; i++) {
          const val = cached ? cached[i] : null;
          if (val !== null && val !== undefined) {
            slotMap.set(pageDoctors[i].id, val === NEXT_SLOT_NONE_SENTINEL ? null : val);
          }
        }
      } catch {
        // Non-fatal cache miss
      }
    }

    await Promise.all(
      pageDoctors.map(async (doc) => {
        if (!slotMap.has(doc.id)) {
          const nextSlot = await this.slotService.getNextAvailableSlot(doc.id);
          slotMap.set(doc.id, nextSlot);
        }
      }),
    );

    const hits = pageDoctors.map((doc) => {
      const existingHighlights = highlightMap.get(doc.id) || [];
      const fallbackHighlights: string[] = [];
      if (existingHighlights.length === 0 && searchText) {
        const tokens = searchText.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
        const haystacks = [doc.specialty, doc.qualifications || '', doc.clinicName || '', doc.searchText];
        for (const h of haystacks) {
          if (tokens.some((tok) => h.toLowerCase().includes(tok))) {
            fallbackHighlights.push(h.length > 90 ? `${h.slice(0, 87)}...` : h);
            break;
          }
        }
      }

      return this.presenter.presentDoctorHit({
        id: doc.id,
        userName: doc.userName,
        specialty: doc.specialty,
        qualifications: doc.qualifications,
        experienceYears: doc.experienceYears,
        clinicName: doc.clinicName,
        clinicAddress: doc.clinicAddress,
        consultationFeePaise: doc.consultationFeePaise,
        ratingAvg: doc.ratingAvg,
        ratingCount: doc.ratingCount,
        distanceKm: doc.distanceKm,
        nextAvailableSlot: slotMap.get(doc.id) ?? null,
        photoUrl: doc.photoUrl,
        semanticScore: doc.semanticScore,
        bm25Score: esScoreMap.get(doc.id) ?? doc.bm25Score,
        hybridScore: computeCompositeScore(doc),
        highlights: existingHighlights.length > 0 ? existingHighlights : fallbackHighlights,
      });
    });

    const specialtyFacets =
      esResult && esResult.specialtyFacets.length > 0
        ? esResult.specialtyFacets
        : pgResult.specialtyFacets;

    return this.presenter.presentSearchResponse({
      engine,
      hits,
      specialtyFacets,
      page,
      limit,
      total,
    });
  }

  async getSuggestions(query: string, limit = 8) {
    const raw = await this.searchRepo.getAutocompleteSuggestions(query, limit);
    return {
      query,
      symptoms: raw.symptoms,
      specialties: raw.specialties.map((s) => s.specialty),
      doctors: raw.doctors,
    };
  }

  async searchKnowledge(query: string, limit = 4) {
    const rows = await this.searchRepo.searchClinicalKnowledge(query, limit);
    return this.presenter.presentKnowledgeResults(query, rows);
  }

  async getStatus() {
    const [esPing, metrics] = await Promise.all([
      this.esClient.ping(),
      this.searchRepo.getIndexMetrics(),
    ]);

    return {
      engine: esPing.connected ? 'elasticsearch+pgvector-hybrid' : 'pgvector-hybrid',
      vectorDatabase: {
        provider: 'pgvector',
        indexType: 'HNSW (vector_cosine_ops)',
        dimensions: SEMANTIC_VECTOR_DIM,
      },
      searchEngine: {
        provider: esPing.connected ? 'elasticsearch-lucene' : 'postgres-tsvector-trgm',
        configured: this.esClient.isConfigured(),
        connected: esPing.connected,
        clusterName: esPing.clusterName ?? null,
        luceneVersion: esPing.luceneVersion ?? null,
      },
      indexes: metrics,
    };
  }
}
