import { Injectable, Inject, Logger } from '@nestjs/common';
import { PrismaService } from '../../platform/database/prisma.service';
import { ElasticsearchClient, IndexedDoctorDocument } from '../elasticsearch.client';
import {
  SearchRepository,
  DoctorDocumentSource,
} from '../repositories/search.repository';
import {
  computeSemanticEmbedding,
  formatPgVectorLiteral,
} from '@medibook/shared';

/**
 * Coordinates dual indexing into PostgreSQL (pgvector HNSW + tsvector GIN)
 * and Elasticsearch / Apache Lucene when ELASTICSEARCH_URL is configured.
 */
@Injectable()
export class SearchIndexService {
  private readonly logger = new Logger(SearchIndexService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SearchRepository) private readonly searchRepo: SearchRepository,
    @Inject(ElasticsearchClient) private readonly esClient: ElasticsearchClient,
  ) {}

  private toEsDocument(source: DoctorDocumentSource): IndexedDoctorDocument {
    return {
      id: source.doctorId,
      name: source.name,
      specialty: source.specialty,
      qualifications: source.qualifications,
      clinicName: source.clinicName,
      clinicAddress: source.clinicAddress,
      experienceYears: source.experienceYears,
      consultationFeePaise: source.consultationFeePaise,
      averageRating: Math.round(Number(source.ratingAvg) * 10) / 10,
      reviewCount: source.ratingCount,
      isVerified: source.isVerified,
      isActive: source.isActive,
      symptomsText: source.symptomsText,
    };
  }

  async syncDoctor(doctorId: string): Promise<void> {
    const source = await this.searchRepo.getSingleDoctorIndexSource(doctorId);
    if (!source || !source.isVerified || !source.isActive) {
      await this.searchRepo.deleteVectorDocument(doctorId);
      await this.esClient.deleteDoctor(doctorId);
      return;
    }

    const vectorLiteral = formatPgVectorLiteral(computeSemanticEmbedding(source.searchText));
    await this.searchRepo.upsertVectorDocument(source, vectorLiteral);
    await this.esClient.upsertDoctor(this.toEsDocument(source));
  }

  async syncDoctorByUserId(userId: string): Promise<void> {
    const doc = await this.prisma.doctor.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (doc) {
      await this.syncDoctor(doc.id);
    }
  }

  async ensureIndexedIfMissing(): Promise<void> {
    const missingIds = await this.searchRepo.findMissingIndexedDoctorIds();
    if (missingIds.length === 0) return;

    for (const doctorId of missingIds) {
      try {
        await this.syncDoctor(doctorId);
      } catch (err) {
        this.logger.warn(`Failed lazy index sync for doctor ${doctorId}: ${(err as Error).message}`);
      }
    }
  }

  async reindexAll(): Promise<{
    indexedPostgresCount: number;
    indexedElasticsearchCount: number;
    knowledgeChunks: number;
    elasticsearchConnected: boolean;
  }> {
    const allSources = await this.searchRepo.getAllDoctorIndexSources(false);
    const verifiedActive: DoctorDocumentSource[] = [];

    for (const source of allSources) {
      if (source.isVerified && source.isActive) {
        const vectorLiteral = formatPgVectorLiteral(computeSemanticEmbedding(source.searchText));
        await this.searchRepo.upsertVectorDocument(source, vectorLiteral);
        verifiedActive.push(source);
      } else {
        await this.searchRepo.deleteVectorDocument(source.doctorId);
        await this.esClient.deleteDoctor(source.doctorId);
      }
    }

    const esDocs = verifiedActive.map((s) => this.toEsDocument(s));
    const indexedElasticsearchCount = await this.esClient.bulkIndexDoctors(esDocs);
    const metrics = await this.searchRepo.getIndexMetrics();
    const esPing = await this.esClient.ping();

    return {
      indexedPostgresCount: verifiedActive.length,
      indexedElasticsearchCount,
      knowledgeChunks: metrics.knowledgeChunks,
      elasticsearchConnected: esPing.connected,
    };
  }
}
