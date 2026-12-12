import { Injectable, Inject } from '@nestjs/common';
import { DoctorVerificationStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../platform/database/prisma.service';
import { AuditService } from '../../platform/audit/audit.service';

/**
 * Data-Access Repository (MVC Model Layer) for Admin Operations.
 */
@Injectable()
export class AdminRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async getPlatformStats() {
    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);
    const [
      pendingDoctorsCount,
      stuckPaymentsCount,
      capturedPayments,
      activeConsultations,
      totalDoctors,
      totalPatients,
    ] = await Promise.all([
      this.prisma.doctor.count({ where: { verificationStatus: 'PENDING' } }),
      this.prisma.payment.count({
        where: { status: 'PENDING', createdAt: { lt: fifteenMinutesAgo } },
      }),
      this.prisma.payment.aggregate({
        where: { status: 'CAPTURED' },
        _sum: { amountPaise: true },
      }),
      this.prisma.consultationSession.count({ where: { status: 'LIVE' } }),
      this.prisma.doctor.count({ where: { isVerified: true } }),
      this.prisma.user.count({ where: { role: 'PATIENT' } }),
    ]);

    return {
      pendingDoctorsCount,
      stuckPaymentsCount,
      totalPlatformRevenuePaise: capturedPayments._sum.amountPaise || 0,
      activeConsultations,
      totalDoctors,
      totalPatients,
    };
  }

  async findLedgerEntries(page = 1, limit = 50) {
    const skip = (page - 1) * limit;
    const [total, entries] = await Promise.all([
      this.prisma.ledgerEntry.count(),
      this.prisma.ledgerEntry.findMany({
        include: {
          payment: {
            select: {
              id: true,
              status: true,
              appointment: { select: { id: true, bookingRef: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return { total, entries };
  }

  async findAuditLogs(params: {
    page?: number;
    limit?: number;
    action?: string;
    resource?: string;
  }) {
    const page = params.page ?? 1;
    const limit = params.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (params.action) {
      where.action = { contains: params.action, mode: 'insensitive' };
    }
    if (params.resource) {
      where.resource = { equals: params.resource, mode: 'insensitive' };
    }

    const [total, logs] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return { total, logs };
  }

  async findPendingDoctors() {
    return this.prisma.doctor.findMany({
      where: { verificationStatus: 'PENDING' },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            phone: true,
            createdAt: true,
          },
        },
      },
      orderBy: { user: { createdAt: 'desc' } },
    });
  }

  async findDoctorWithUser(doctorId: string) {
    return this.prisma.doctor.findUnique({
      where: { id: doctorId },
      include: { user: true },
    });
  }

  async updateDoctorVerification(doctorId: string, status: DoctorVerificationStatus, isVerified: boolean) {
    return this.prisma.doctor.update({
      where: { id: doctorId },
      data: {
        verificationStatus: status,
        isVerified,
      },
    });
  }

  async findUserByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async findUserById(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId } });
  }

  async createPrivilegedUser(params: {
    email: string;
    passwordHash: string;
    name: string;
    phone?: string;
    role: UserRole;
    vehicleNumber?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: params.email,
          passwordHash: params.passwordHash,
          name: params.name,
          phone: params.phone,
          role: params.role,
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
        },
      });

      if (params.role === 'DRIVER') {
        await tx.ambulanceDriverProfile.create({
          data: {
            userId: user.id,
            vehicleNumber: params.vehicleNumber || `WB-02-EMS-${Date.now().toString().slice(-4)}`,
            isOnline: false,
          },
        });
      }

      return user;
    });
  }

  async deactivateUserAndRevokeTokens(params: {
    userId: string;
    adminId: string;
    targetEmail: string;
    targetRole: UserRole;
    ipAddress?: string;
    userAgent?: string;
  }) {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: params.userId },
        data: { isActive: false },
      });
      await tx.refreshToken.updateMany({
        where: { userId: params.userId, isRevoked: false },
        data: { isRevoked: true, revokedReason: 'ACCOUNT_REVOKED' },
      });
      await this.audit.log(
        {
          userId: params.adminId,
          action: 'ADMIN_DEACTIVATED_USER',
          resource: 'USER',
          resourceId: params.userId,
          details: { targetEmail: params.targetEmail, targetRole: params.targetRole },
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        },
        tx,
      );
    });
  }
}
