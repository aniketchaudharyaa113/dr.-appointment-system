import { Injectable, Inject } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/database/prisma.service';
import {
  computeSemanticEmbedding,
  formatPgVectorLiteral,
} from '@medibook/shared';

export interface HybridDoctorCandidate {
  id: string;
  userId: string;
  userName: string;
  specialty: string;
  qualifications: string | null;
  experienceYears: number;
  clinicName: string | null;
  clinicAddress: string | null;
  consultationFeePaise: number;
  ratingAvg: number;
  ratingCount: number;
  photoUrl: string | null;
  distanceKm: number | null;
  semanticScore: number;
  bm25Score: number;
  trgmScore: number;
  searchText: string;
}

export interface KnowledgeSearchRow {
  id: string;
  source: string;
  title: string;
  content: string;
  semanticScore: number;
  bm25Score: number;
  hybridScore: number;
}

export interface DoctorDocumentSource {
  doctorId: string;
  name: string;
  specialty: string;
  qualifications: string | null;
  clinicName: string | null;
  clinicAddress: string | null;
  experienceYears: number;
  consultationFeePaise: number;
  ratingAvg: number;
  ratingCount: number;
  isVerified: boolean;
  isActive: boolean;
  symptomsText: string;
  searchText: string;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[!%_]/g, '!$&');
}

/**
 * Data-Access Repository (MVC Model Layer) for pgvector semantic search,
 * PostgreSQL tsvector full-text ranking, pg_trgm autocomplete, and index hydration.
 */
@Injectable()
export class SearchRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async getAllDoctorIndexSources(onlyVerifiedActive = false): Promise<DoctorDocumentSource[]> {
    const doctors = await this.prisma.doctor.findMany({
      where: onlyVerifiedActive
        ? { isVerified: true, user: { isActive: true } }
        : undefined,
      include: {
        user: { select: { name: true, isActive: true } },
      },
    });

    const symptomRows = await this.prisma.symptomSpecialty.findMany();
    const symptomsBySpec = new Map<string, string[]>();
    for (const row of symptomRows) {
      const key = row.specialty.toLowerCase();
      if (!symptomsBySpec.has(key)) symptomsBySpec.set(key, []);
      symptomsBySpec.get(key)!.push(row.symptom);
    }

    return doctors.map((doc) => {
      const relatedSymptoms = symptomsBySpec.get(doc.specialty.toLowerCase()) || [];
      const symptomsText = relatedSymptoms.join(', ');
      const searchText = [
        doc.user.name,
        doc.specialty,
        doc.qualifications || '',
        doc.clinicName || '',
        doc.clinicAddress || '',
        symptomsText,
      ]
        .filter(Boolean)
        .join(' | ');

      return {
        doctorId: doc.id,
        name: doc.user.name,
        specialty: doc.specialty,
        qualifications: doc.qualifications,
        clinicName: doc.clinicName,
        clinicAddress: doc.clinicAddress,
        experienceYears: doc.experienceYears,
        consultationFeePaise: doc.consultationFeePaise,
        ratingAvg: doc.ratingAvg,
        ratingCount: doc.ratingCount,
        isVerified: doc.isVerified,
        isActive: doc.user.isActive,
        symptomsText,
        searchText,
      };
    });
  }

  async getSingleDoctorIndexSource(doctorId: string): Promise<DoctorDocumentSource | null> {
    const doc = await this.prisma.doctor.findUnique({
      where: { id: doctorId },
      include: { user: { select: { name: true, isActive: true } } },
    });
    if (!doc) return null;

    const symptoms = await this.prisma.symptomSpecialty.findMany({
      where: { specialty: { equals: doc.specialty, mode: 'insensitive' } },
    });
    const symptomsText = symptoms.map((s) => s.symptom).join(', ');
    const searchText = [
      doc.user.name,
      doc.specialty,
      doc.qualifications || '',
      doc.clinicName || '',
      doc.clinicAddress || '',
      symptomsText,
    ]
      .filter(Boolean)
      .join(' | ');

    return {
      doctorId: doc.id,
      name: doc.user.name,
      specialty: doc.specialty,
      qualifications: doc.qualifications,
      clinicName: doc.clinicName,
      clinicAddress: doc.clinicAddress,
      experienceYears: doc.experienceYears,
      consultationFeePaise: doc.consultationFeePaise,
      ratingAvg: doc.ratingAvg,
      ratingCount: doc.ratingCount,
      isVerified: doc.isVerified,
      isActive: doc.user.isActive,
      symptomsText,
      searchText,
    };
  }

  async upsertVectorDocument(doc: DoctorDocumentSource, vectorLiteral: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO doctor_search_documents (doctor_id, specialty, search_text, embedding, indexed_at)
      VALUES (${doc.doctorId}::uuid, ${doc.specialty}, ${doc.searchText}, ${vectorLiteral}::vector, NOW())
      ON CONFLICT (doctor_id) DO UPDATE SET
        specialty = EXCLUDED.specialty,
        search_text = EXCLUDED.search_text,
        embedding = EXCLUDED.embedding,
        indexed_at = NOW();
    `;
  }

  async deleteVectorDocument(doctorId: string): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM doctor_search_documents
      WHERE doctor_id = ${doctorId}::uuid;
    `;
  }

  async findMissingIndexedDoctorIds(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT d.id
      FROM doctors d
      JOIN users u ON d.user_id = u.id
      LEFT JOIN doctor_search_documents dsd ON dsd.doctor_id = d.id
      WHERE d.is_verified = true
        AND u.is_active = true
        AND dsd.doctor_id IS NULL;
    `;
    return rows.map((r) => r.id);
  }

  async hybridSearchDoctors(params: {
    rawQuery?: string;
    specialty?: string;
    maxFeePaise?: number;
    minRating?: number;
    userLat?: number;
    userLng?: number;
    maxDistanceKm?: number;
    limit: number;
  }): Promise<{
    candidates: HybridDoctorCandidate[];
    specialtyFacets: Array<{ specialty: string; count: number }>;
  }> {
    const q = params.rawQuery?.trim() || '';
    const hasQuery = q.length > 0;
    const vectorLiteral = formatPgVectorLiteral(
      computeSemanticEmbedding(q || 'general physician consultation'),
    );

    const conditions: Prisma.Sql[] = [
      Prisma.sql`d.is_verified = true`,
      Prisma.sql`u.is_active = true`,
    ];

    if (params.specialty) {
      const lower = params.specialty.toLowerCase();
      const specs =
        lower === 'general physician' || lower === 'general medicine'
          ? ['General Medicine', 'General Physician']
          : [params.specialty];
      conditions.push(Prisma.sql`d.specialty IN (${Prisma.join(specs)})`);
    }

    if (params.maxFeePaise !== undefined) {
      conditions.push(Prisma.sql`d.consultation_fee_paise <= ${params.maxFeePaise}`);
    }

    if (params.minRating !== undefined && params.minRating > 0) {
      conditions.push(Prisma.sql`d.rating_avg >= ${params.minRating}`);
    }

    const hasGeo =
      params.userLat !== undefined &&
      params.userLng !== undefined &&
      !isNaN(params.userLat) &&
      !isNaN(params.userLng);

    const distanceExpr = hasGeo
      ? Prisma.sql`
          CASE
            WHEN d.clinic_lat IS NOT NULL AND d.clinic_lng IS NOT NULL THEN
              6371 * acos(
                LEAST(1.0, GREATEST(-1.0,
                  cos(radians(${params.userLat!})) * cos(radians(d.clinic_lat::double precision)) *
                  cos(radians(d.clinic_lng::double precision) - radians(${params.userLng!})) +
                  sin(radians(${params.userLat!})) * sin(radians(d.clinic_lat::double precision))
                ))
              )
            ELSE NULL
          END
        `
      : Prisma.sql`NULL::double precision`;

    if (hasGeo && params.maxDistanceKm !== undefined && params.maxDistanceKm > 0) {
      conditions.push(
        Prisma.sql`d.clinic_lat IS NOT NULL AND d.clinic_lng IS NOT NULL AND ${distanceExpr} <= ${params.maxDistanceKm}`,
      );
    }

    const whereSql = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;

    const semanticExpr = hasQuery
      ? Prisma.sql`COALESCE(1.0 - (dsd.embedding <=> ${vectorLiteral}::vector), 0.0)::double precision`
      : Prisma.sql`0.0::double precision`;

    const bm25Expr = hasQuery
      ? Prisma.sql`COALESCE(ts_rank_cd(dsd.tsv, plainto_tsquery('english', ${q})), 0.0)::double precision`
      : Prisma.sql`0.0::double precision`;

    const escapedLike = hasQuery ? `%${escapeLikePattern(q)}%` : '%';
    const trgmExpr = hasQuery
      ? Prisma.sql`GREATEST(
          COALESCE(similarity(u.name || ' ' || d.specialty, ${q}), 0.0),
          COALESCE(similarity(COALESCE(dsd.search_text, ''), ${q}), 0.0),
          CASE
            WHEN u.name ILIKE ${escapedLike} ESCAPE '!'
              OR d.specialty ILIKE ${escapedLike} ESCAPE '!'
              OR COALESCE(dsd.search_text, '') ILIKE ${escapedLike} ESCAPE '!'
            THEN 0.55
            ELSE 0.0
          END
        )::double precision`
      : Prisma.sql`0.0::double precision`;

    const facetRows = await this.prisma.$queryRaw<Array<{ specialty: string; count: bigint }>>`
      SELECT d.specialty, COUNT(*) AS count
      FROM doctors d
      JOIN users u ON d.user_id = u.id
      ${whereSql}
      GROUP BY d.specialty
      ORDER BY COUNT(*) DESC, d.specialty ASC;
    `;

    const rows = await this.prisma.$queryRaw<HybridDoctorCandidate[]>`
      SELECT
        d.id,
        d.user_id AS "userId",
        u.name AS "userName",
        d.specialty,
        d.qualifications,
        d.experience_years AS "experienceYears",
        d.clinic_name AS "clinicName",
        d.clinic_address AS "clinicAddress",
        d.consultation_fee_paise AS "consultationFeePaise",
        d.rating_avg AS "ratingAvg",
        d.rating_count AS "ratingCount",
        d.photo_url AS "photoUrl",
        ${distanceExpr} AS "distanceKm",
        ${semanticExpr} AS "semanticScore",
        ${bm25Expr} AS "bm25Score",
        ${trgmExpr} AS "trgmScore",
        COALESCE(dsd.search_text, '') AS "searchText"
      FROM doctors d
      JOIN users u ON d.user_id = u.id
      LEFT JOIN doctor_search_documents dsd ON dsd.doctor_id = d.id
      ${whereSql}
      ORDER BY
        (${semanticExpr} * 0.5 + LEAST(${bm25Expr}, 1.0) * 0.3 + ${trgmExpr} * 0.2) DESC,
        d.rating_avg DESC,
        d.experience_years DESC
      LIMIT ${params.limit};
    `;

    return {
      candidates: rows,
      specialtyFacets: facetRows.map((f) => ({
        specialty: f.specialty,
        count: Number(f.count),
      })),
    };
  }

  async getAutocompleteSuggestions(query: string, limit: number) {
    const trimmed = query.trim();
    const likePattern = `%${escapeLikePattern(trimmed)}%`;

    const [symptoms, specialties, doctors] = await Promise.all([
      this.prisma.$queryRaw<Array<{ symptom: string; specialty: string }>>`
        SELECT DISTINCT symptom, specialty
        FROM symptom_specialty_map
        WHERE symptom ILIKE ${likePattern} ESCAPE '!'
           OR symptom % ${trimmed}
        ORDER BY symptom ASC
        LIMIT ${limit};
      `,
      this.prisma.$queryRaw<Array<{ specialty: string }>>`
        SELECT DISTINCT d.specialty
        FROM doctors d
        JOIN users u ON d.user_id = u.id
        WHERE d.is_verified = true
          AND u.is_active = true
          AND d.specialty ILIKE ${likePattern} ESCAPE '!'
        ORDER BY d.specialty ASC
        LIMIT 5;
      `,
      this.prisma.$queryRaw<Array<{ id: string; name: string; specialty: string }>>`
        SELECT d.id, u.name, d.specialty
        FROM doctors d
        JOIN users u ON d.user_id = u.id
        WHERE d.is_verified = true
          AND u.is_active = true
          AND (u.name ILIKE ${likePattern} ESCAPE '!' OR d.specialty ILIKE ${likePattern} ESCAPE '!')
        ORDER BY d.rating_avg DESC
        LIMIT 5;
      `,
    ]);

    return { symptoms, specialties, doctors };
  }

  async searchClinicalKnowledge(query: string, limit: number): Promise<KnowledgeSearchRow[]> {
    const q = query.trim();
    if (!q) return [];
    const vectorLiteral = formatPgVectorLiteral(computeSemanticEmbedding(q));

    try {
      const rows = await this.prisma.$queryRaw<KnowledgeSearchRow[]>`
        WITH ranked AS (
          SELECT
            id,
            source,
            title,
            content,
            COALESCE(1.0 - (embedding <=> ${vectorLiteral}::vector), 0.0)::double precision AS "semanticScore",
            COALESCE(ts_rank_cd(tsv, plainto_tsquery('english', ${q})), 0.0)::double precision AS "bm25Score"
          FROM ai_knowledge_chunks
        )
        SELECT
          id,
          source,
          title,
          content,
          "semanticScore",
          "bm25Score",
          ("semanticScore" * 0.65 + LEAST("bm25Score", 1.0) * 0.35)::double precision AS "hybridScore"
        FROM ranked
        WHERE "semanticScore" >= 0.12 OR "bm25Score" > 0.01
        ORDER BY "hybridScore" DESC
        LIMIT ${limit};
      `;
      return rows;
    } catch {
      return [];
    }
  }

  async getIndexMetrics(): Promise<{
    indexedDoctors: number;
    verifiedActiveDoctors: number;
    knowledgeChunks: number;
  }> {
    const [indexedRes, verifiedCount, chunksRes] = await Promise.all([
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*) AS count FROM doctor_search_documents;
      `,
      this.prisma.doctor.count({
        where: { isVerified: true, user: { isActive: true } },
      }),
      this.prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*) AS count FROM ai_knowledge_chunks;
      `.catch(() => [{ count: BigInt(0) }]),
    ]);

    return {
      indexedDoctors: Number(indexedRes[0]?.count ?? 0),
      verifiedActiveDoctors: verifiedCount,
      knowledgeChunks: Number(chunksRes[0]?.count ?? 0),
    };
  }
}
