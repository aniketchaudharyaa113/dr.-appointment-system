import { Injectable } from '@nestjs/common';

export interface DoctorSearchHitView {
  id: string;
  name: string;
  specialty: string;
  qualifications: string | null;
  experienceYears: number;
  clinicName: string | null;
  clinicAddress: string | null;
  consultationFeePaise: number;
  averageRating: number;
  reviewCount: number;
  distanceKm: number | null;
  nextAvailableSlot: string | null;
  photoUrl: string | null;
  scores: {
    semanticScore: number;
    bm25Score: number;
    hybridScore: number;
  };
  highlights: string[];
}

export interface DoctorSearchResponseView {
  engine: 'elasticsearch+pgvector-hybrid' | 'pgvector-hybrid';
  data: DoctorSearchHitView[];
  facets: {
    specialties: Array<{ specialty: string; count: number }>;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/**
 * ViewModel Presenter (MVC Presentation Layer) for search endpoints.
 * Guarantees deterministic score rounding and zero PII leaks (never exposes doctor emails).
 */
@Injectable()
export class SearchPresenter {
  presentDoctorHit(input: {
    id: string;
    userName: string;
    specialty: string;
    qualifications: string | null;
    experienceYears: number;
    clinicName: string | null;
    clinicAddress: string | null;
    consultationFeePaise: number;
    ratingAvg: number;
    ratingCount: number;
    distanceKm: number | null;
    nextAvailableSlot: string | null;
    photoUrl: string | null;
    semanticScore: number;
    bm25Score: number;
    hybridScore: number;
    highlights: string[];
  }): DoctorSearchHitView {
    return {
      id: input.id,
      name: input.userName,
      specialty: input.specialty,
      qualifications: input.qualifications,
      experienceYears: input.experienceYears,
      clinicName: input.clinicName,
      clinicAddress: input.clinicAddress,
      consultationFeePaise: input.consultationFeePaise,
      averageRating: Math.round(Number(input.ratingAvg) * 10) / 10,
      reviewCount: input.ratingCount,
      distanceKm:
        input.distanceKm !== null ? Math.round(Number(input.distanceKm) * 10) / 10 : null,
      nextAvailableSlot: input.nextAvailableSlot,
      photoUrl: input.photoUrl,
      scores: {
        semanticScore: Number(input.semanticScore.toFixed(4)),
        bm25Score: Number(input.bm25Score.toFixed(4)),
        hybridScore: Number(input.hybridScore.toFixed(4)),
      },
      highlights: input.highlights,
    };
  }

  presentSearchResponse(params: {
    engine: 'elasticsearch+pgvector-hybrid' | 'pgvector-hybrid';
    hits: DoctorSearchHitView[];
    specialtyFacets: Array<{ specialty: string; count: number }>;
    page: number;
    limit: number;
    total: number;
  }): DoctorSearchResponseView {
    return {
      engine: params.engine,
      data: params.hits,
      facets: {
        specialties: params.specialtyFacets,
      },
      pagination: {
        page: params.page,
        limit: params.limit,
        total: params.total,
        totalPages: Math.max(1, Math.ceil(params.total / params.limit)),
      },
    };
  }

  presentKnowledgeResults(
    query: string,
    rows: Array<{
      id: string;
      source: string;
      title: string;
      content: string;
      semanticScore: number;
      bm25Score: number;
      hybridScore: number;
    }>,
  ) {
    return {
      query,
      engine: 'pgvector-tsvector-rrf',
      total: rows.length,
      results: rows.map((r) => ({
        id: r.id,
        source: r.source,
        title: r.title,
        excerpt: r.content.length > 360 ? `${r.content.slice(0, 357).trim()}...` : r.content,
        semanticScore: Number(r.semanticScore.toFixed(4)),
        bm25Score: Number(r.bm25Score.toFixed(4)),
        hybridScore: Number(r.hybridScore.toFixed(4)),
      })),
    };
  }
}
