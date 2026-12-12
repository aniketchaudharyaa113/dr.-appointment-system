import { Injectable, NotFoundException, BadRequestException, Inject, Optional, forwardRef } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/database/prisma.service';
import { RedisService } from '../../platform/redis/redis.service';
import { SlotService, NEXT_SLOT_NONE_SENTINEL } from './slot.service';
import { DoctorRepository } from '../repositories/doctor.repository';
import { DoctorPresenter } from '../presenters/doctor.presenter';
import { SearchIndexService } from '../../search/services/search-index.service';
import { getIstDayBoundsUtc, getIstDateString } from '../../../common/utils/ist-time';
import { UpdateDoctorAvailabilityInput, UpdateDoctorProfileInput } from '@medibook/shared';

export interface DoctorSearchParams {
  symptomQuery?: string;
  specialty?: string;
  maxFeePaise?: number;
  minRating?: number;
  availableToday?: boolean;
  userLat?: number;
  userLng?: number;
  maxDistanceKm?: number;
  sortBy?: 'FEE_ASC' | 'RATING_DESC' | 'DISTANCE_ASC' | 'EXPERIENCE_DESC';
  page?: number;
  limit?: number;
}

@Injectable()
export class DoctorService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(SlotService) private readonly slotService: SlotService,
    @Inject(DoctorRepository) private readonly doctorRepo: DoctorRepository,
    @Inject(DoctorPresenter) private readonly presenter: DoctorPresenter,
    @Optional() @Inject(forwardRef(() => SearchIndexService)) private readonly searchIndex?: SearchIndexService,
  ) {}

  /**
   * Calculates Haversine distance in kilometers between two geo coordinates
   */
  calculateDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const R = 6371; // Earth radius in km
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  async searchDoctors(params: DoctorSearchParams) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(50, Math.max(1, params.limit || 10));
    const skip = (page - 1) * limit;

    let symptomSpecialties: string[] | null = null;
    const rawSearchQuery = params.symptomQuery?.trim();
    const escapedSearchQuery = rawSearchQuery ? rawSearchQuery.replace(/[!%_]/g, '!$&') : '';

    // 1. If symptom/search query provided, lookup matching specialties via pg_trgm similarity OR substring match
    if (rawSearchQuery) {
      const likePattern = `%${escapedSearchQuery}%`;
      try {
        const trgmMatches = await this.prisma.$queryRaw<
          Array<{ specialty: string; similarity: number }>
        >`
          SELECT DISTINCT ON (specialty) specialty, similarity(symptom, ${rawSearchQuery}) AS similarity
          FROM symptom_specialty_map
          WHERE symptom % ${rawSearchQuery}
             OR symptom ILIKE ${likePattern} ESCAPE '!'
             OR specialty ILIKE ${likePattern} ESCAPE '!'
          ORDER BY specialty, similarity DESC
          LIMIT 5;
        `;

        if (trgmMatches && trgmMatches.length > 0) {
          symptomSpecialties = trgmMatches.map((m) => m.specialty);
        } else {
          symptomSpecialties = [];
        }
      } catch {
        // Fallback to substring query if pg_trgm extension isn't in test memory
        const directMatches = await this.prisma.symptomSpecialty.findMany({
          where: {
            OR: [
              { symptom: { contains: rawSearchQuery, mode: 'insensitive' } },
              { specialty: { contains: rawSearchQuery, mode: 'insensitive' } },
            ],
          },
          take: 5,
        });
        symptomSpecialties = directMatches.map((m) => m.specialty);
      }
    }

    const expandSpecialtySynonyms = (spec: string): string[] => {
      const lower = spec.toLowerCase();
      if (lower === 'general physician' || lower === 'general medicine') {
        return ['General Medicine', 'General Physician'];
      }
      return [spec];
    };

    // P1-9 (b): Enforce AND condition when both symptom and specialty are provided,
    // while allowing direct match against doctor name / specialty / clinic when searching free text
    const whereConditions: Prisma.Sql[] = [
      Prisma.sql`d.is_verified = true`,
      Prisma.sql`u.is_active = true`,
    ];

    if (params.specialty) {
      const requestedSpecs = expandSpecialtySynonyms(params.specialty);
      if (symptomSpecialties !== null) {
        // Both symptom and specialty filters supplied: enforce intersection if symptom mapped to specialties,
        // or match free-text against doctor profile within the requested specialty
        const expandedSymptomSpecs = symptomSpecialties.flatMap(expandSpecialtySynonyms);
        const matches = expandedSymptomSpecs.filter((s) =>
          requestedSpecs.some((r) => r.toLowerCase() === s.toLowerCase()),
        );
        if (symptomSpecialties.length > 0 && matches.length === 0) {
          whereConditions.push(Prisma.sql`1 = 0`);
        } else {
          whereConditions.push(
            Prisma.sql`d.specialty IN (${Prisma.join(requestedSpecs)})`,
          );
          if (symptomSpecialties.length === 0 && rawSearchQuery) {
            const likeQ = `%${escapedSearchQuery}%`;
            whereConditions.push(
              Prisma.sql`(u.name ILIKE ${likeQ} ESCAPE '!' OR d.specialty ILIKE ${likeQ} ESCAPE '!' OR COALESCE(d.qualifications, '') ILIKE ${likeQ} ESCAPE '!' OR COALESCE(d.clinic_name, '') ILIKE ${likeQ} ESCAPE '!')`,
            );
          }
        }
      } else {
        whereConditions.push(
          Prisma.sql`d.specialty IN (${Prisma.join(requestedSpecs)})`,
        );
      }
    } else if (symptomSpecialties !== null && rawSearchQuery) {
      const expandedSpecs = Array.from(
        new Set(symptomSpecialties.flatMap(expandSpecialtySynonyms)),
      );
      const likeQ = `%${escapedSearchQuery}%`;
      if (expandedSpecs.length > 0) {
        whereConditions.push(
          Prisma.sql`(d.specialty IN (${Prisma.join(expandedSpecs)}) OR u.name ILIKE ${likeQ} ESCAPE '!' OR d.specialty ILIKE ${likeQ} ESCAPE '!')`,
        );
      } else {
        whereConditions.push(
          Prisma.sql`(u.name ILIKE ${likeQ} ESCAPE '!' OR d.specialty ILIKE ${likeQ} ESCAPE '!' OR COALESCE(d.qualifications, '') ILIKE ${likeQ} ESCAPE '!' OR COALESCE(d.clinic_name, '') ILIKE ${likeQ} ESCAPE '!')`,
        );
      }
    }

    if (params.maxFeePaise !== undefined) {
      whereConditions.push(
        Prisma.sql`d.consultation_fee_paise <= ${params.maxFeePaise}`,
      );
    }

    if (params.minRating !== undefined && params.minRating > 0) {
      whereConditions.push(
        Prisma.sql`d.rating_avg >= ${params.minRating}`,
      );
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
      whereConditions.push(
        Prisma.sql`d.clinic_lat IS NOT NULL AND d.clinic_lng IS NOT NULL AND ${distanceExpr} <= ${params.maxDistanceKm}`,
      );
    }

    const whereSql = Prisma.sql`WHERE ${Prisma.join(whereConditions, ' AND ')}`;

    // Order By
    let orderBySql = Prisma.sql`ORDER BY u.created_at DESC, d.id ASC`;
    if (params.sortBy === 'FEE_ASC') {
      orderBySql = Prisma.sql`ORDER BY d.consultation_fee_paise ASC, d.id ASC`;
    } else if (params.sortBy === 'RATING_DESC') {
      orderBySql = Prisma.sql`ORDER BY d.rating_avg DESC, d.rating_count DESC, d.id ASC`;
    } else if (params.sortBy === 'DISTANCE_ASC' && hasGeo) {
      orderBySql = Prisma.sql`ORDER BY (CASE WHEN d.clinic_lat IS NOT NULL AND d.clinic_lng IS NOT NULL THEN ${distanceExpr} ELSE 999999 END) ASC, d.id ASC`;
    } else if (params.sortBy === 'EXPERIENCE_DESC') {
      orderBySql = Prisma.sql`ORDER BY d.experience_years DESC, d.id ASC`;
    }

    // Total Count in SQL
    const countResult = await this.prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM doctors d
      JOIN users u ON d.user_id = u.id
      ${whereSql};
    `;
    const totalCount = Number(countResult[0]?.count || 0);

    // Paginated Doctors Query in SQL
    const doctors = await this.prisma.$queryRaw<
      Array<{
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
      }>
    >`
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
        ${distanceExpr} AS "distanceKm"
      FROM doctors d
      JOIN users u ON d.user_id = u.id
      ${whereSql}
      ${orderBySql}
      LIMIT ${limit} OFFSET ${skip};
    `;

    // P1-9 (c): Batch next available slot via Redis MGET for current page only
    const client = this.redis.getClient();
    const slotMap = new Map<string, string | null>();

    if (client && doctors.length > 0) {
      try {
        const keys = doctors.map((d) => `cache:next_slot:${d.id}`);
        const cached = await client.mget(...keys);
        for (let i = 0; i < doctors.length; i++) {
          const val = cached ? cached[i] : null;
          if (val !== null && val !== undefined) {
            slotMap.set(
              doctors[i].id,
              val === NEXT_SLOT_NONE_SENTINEL ? null : val,
            );
          }
        }
      } catch {
        // Ignore Redis error
      }
    }

    await Promise.all(
      doctors.map(async (doc) => {
        if (!slotMap.has(doc.id)) {
          const slot = await this.slotService.getNextAvailableSlot(doc.id);
          slotMap.set(doc.id, slot);
        }
      }),
    );

    const mapped = doctors.map((doc) => ({
      id: doc.id,
      name: doc.userName,
      specialty: doc.specialty,
      qualifications: doc.qualifications,
      experienceYears: doc.experienceYears,
      clinicName: doc.clinicName,
      clinicAddress: doc.clinicAddress,
      consultationFeePaise: doc.consultationFeePaise,
      averageRating: Math.round(Number(doc.ratingAvg) * 10) / 10,
      reviewCount: doc.ratingCount,
      distanceKm: doc.distanceKm !== null ? Math.round(Number(doc.distanceKm) * 10) / 10 : null,
      nextAvailableSlot: slotMap.get(doc.id) ?? null,
      photoUrl: doc.photoUrl,
    }));

    return {
      data: mapped,
      pagination: {
        page,
        limit,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    };
  }

  async getDoctorById(doctorId: string) {
    const doctor = await this.doctorRepo.findPublicVerifiedById(doctorId);
    if (!doctor || !doctor.isVerified || !doctor.user.isActive) {
      throw new NotFoundException('Doctor not found');
    }
    return this.presenter.presentPublicDoctor(doctor);
  }

  async getDoctorDashboard(userId: string) {
    const doctor = await this.doctorRepo.findDashboardSourceByUserId(userId);
    if (!doctor) {
      throw new NotFoundException('Doctor profile not found');
    }

    const { start: startOfDay, end: endOfDay } = getIstDayBoundsUtc(getIstDateString(new Date()));
    const now = new Date();
    const aggregations = await this.doctorRepo.loadDashboardAggregations(
      doctor.id,
      startOfDay,
      endOfDay,
      now,
    );

    return this.presenter.presentDashboard({
      doctor,
      ...aggregations,
      now,
    });
  }

  async getDoctorProfile(userId: string) {
    const doctor = await this.doctorRepo.findProfileByUserId(userId);
    if (!doctor) {
      throw new NotFoundException('Doctor profile not found');
    }
    return this.presenter.presentPrivateProfile(doctor);
  }

  async updateDoctorProfile(userId: string, input: UpdateDoctorProfileInput) {
    const doctor = await this.doctorRepo.findByUserId(userId);
    if (!doctor) {
      throw new NotFoundException('Doctor profile not found');
    }

    const updated = await this.doctorRepo.updateProfile(doctor.id, input);
    await this.searchIndex?.syncDoctor(doctor.id).catch(() => {});
    return updated;
  }

  async updateDoctorAvailability(userId: string, input: UpdateDoctorAvailabilityInput) {
    const doctor = await this.doctorRepo.findByUserId(userId);
    if (!doctor) {
      throw new NotFoundException('Doctor profile not found');
    }

    const parseMins = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    };
    const byDay = new Map<number, Array<{ startMins: number; endMins: number }>>();

    for (const s of input.slots) {
      const startMins = parseMins(s.startTime);
      const endMins = parseMins(s.endTime);
      const duration = s.slotDurationMinutes || 15;
      if (startMins >= endMins) {
        throw new BadRequestException(
          `startTime ${s.startTime} must be before endTime ${s.endTime}`,
        );
      }
      if ((endMins - startMins) % duration !== 0) {
        throw new BadRequestException(
          `slotDurationMinutes ${duration} must evenly divide window ${s.startTime}-${s.endTime}`,
        );
      }
      if (!byDay.has(s.dayOfWeek)) byDay.set(s.dayOfWeek, []);
      byDay.get(s.dayOfWeek)!.push({ startMins, endMins });
    }

    for (const [, daySlots] of byDay) {
      daySlots.sort((a, b) => a.startMins - b.startMins);
      for (let j = 0; j < daySlots.length - 1; j++) {
        if (daySlots[j].endMins > daySlots[j + 1].startMins) {
          throw new BadRequestException(
            'Overlapping availability windows on the same day are not allowed',
          );
        }
      }
    }

    const updated = await this.doctorRepo.replaceAvailability(doctor.id, input.slots);

    const redisClient = this.redis.getClient();
    if (redisClient) {
      try {
        await redisClient.del(`cache:next_slot:${doctor.id}`);
      } catch {
        // Non-fatal cache invalidation failure
      }
    }

    return updated;
  }
}
