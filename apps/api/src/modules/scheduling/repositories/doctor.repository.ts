import { Injectable, Inject } from '@nestjs/common';
import { PrismaService } from '../../platform/database/prisma.service';
import { UpdateDoctorProfileInput, UpdateDoctorAvailabilityInput } from '@medibook/shared';

/**
 * Data-Access Repository (MVC Model Layer) for Scheduling Doctors.
 */
@Injectable()
export class DoctorRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async findPublicVerifiedById(doctorId: string) {
    return this.prisma.doctor.findUnique({
      where: { id: doctorId },
      include: {
        user: { select: { id: true, name: true, isActive: true } },
        availability: true,
        reviews: {
          include: { patient: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });
  }

  async findByUserId(userId: string) {
    return this.prisma.doctor.findUnique({ where: { userId } });
  }

  async findProfileByUserId(userId: string) {
    return this.prisma.doctor.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        availability: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
      },
    });
  }

  async findDashboardSourceByUserId(userId: string) {
    return this.prisma.doctor.findUnique({
      where: { userId },
      include: {
        user: true,
        leaves: { orderBy: { startDate: 'desc' } },
      },
    });
  }

  async loadDashboardAggregations(doctorId: string, startOfDay: Date, endOfDay: Date, now: Date) {
    const [
      doctorLedgers,
      todayAppts,
      upcomingCount,
      completedCount,
      cancelledCount,
      recentReviews,
    ] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: {
          accountType: 'DOCTOR_PAYABLE',
          entryType: 'CREDIT',
          payment: { appointment: { doctorId } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.appointment.findMany({
        where: {
          doctorId,
          slotTime: { gte: startOfDay, lte: endOfDay },
          status: { in: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] },
        },
        include: {
          patient: { select: { id: true, name: true, phone: true } },
          consultation: true,
        },
        orderBy: { slotTime: 'asc' },
      }),
      this.prisma.appointment.count({
        where: {
          doctorId,
          slotTime: { gt: now },
          status: 'CONFIRMED',
        },
      }),
      this.prisma.appointment.count({
        where: {
          doctorId,
          status: 'COMPLETED',
        },
      }),
      this.prisma.appointment.count({
        where: {
          doctorId,
          status: 'CANCELLED',
        },
      }),
      this.prisma.review.findMany({
        where: { doctorId },
        include: {
          appointment: {
            select: {
              patient: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    return {
      doctorLedgers,
      todayAppts,
      upcomingCount,
      completedCount,
      cancelledCount,
      recentReviews,
    };
  }

  async updateProfile(doctorId: string, input: UpdateDoctorProfileInput) {
    return this.prisma.doctor.update({
      where: { id: doctorId },
      data: {
        specialty: input.specialty,
        qualifications: input.qualifications,
        experienceYears: input.experienceYears,
        clinicName: input.clinicName,
        clinicAddress: input.clinicAddress,
        consultationFeePaise: input.consultationFeePaise,
        licenseNumber: input.licenseNumber,
        photoUrl: input.photoUrl,
      },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        availability: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
      },
    });
  }

  async replaceAvailability(doctorId: string, slots: UpdateDoctorAvailabilityInput['slots']) {
    return this.prisma.$transaction(async (tx) => {
      await tx.availability.deleteMany({
        where: { doctorId },
      });

      if (slots.length > 0) {
        await tx.availability.createMany({
          data: slots.map((s) => ({
            doctorId,
            dayOfWeek: s.dayOfWeek,
            startTime: s.startTime.length === 5 ? `${s.startTime}:00` : s.startTime,
            endTime: s.endTime.length === 5 ? `${s.endTime}:00` : s.endTime,
            slotDurationMinutes: s.slotDurationMinutes || 15,
          })),
        });
      }

      return tx.availability.findMany({
        where: { doctorId },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      });
    });
  }
}
