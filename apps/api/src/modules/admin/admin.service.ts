import { Injectable, NotFoundException, ConflictException, Inject, Optional, forwardRef } from '@nestjs/common';
import * as argon2 from 'argon2';
import { RedisService } from '../platform/redis/redis.service';
import { AuditService } from '../platform/audit/audit.service';
import { PaymentService } from '../payments/services/payment.service';
import { AdminRepository } from './repositories/admin.repository';
import { AdminPresenter } from './presenters/admin.presenter';
import { SearchIndexService } from '../search/services/search-index.service';
import { SearchService } from '../search/services/search.service';
import { DoctorVerificationStatus } from '@prisma/client';
import { AdminCreateUserInput, AdminPaginationQuery } from '@medibook/shared';

@Injectable()
export class AdminService {
  constructor(
    @Inject(AdminRepository) private readonly adminRepo: AdminRepository,
    @Inject(AdminPresenter) private readonly presenter: AdminPresenter,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PaymentService) private readonly paymentService: PaymentService,
    @Optional() @Inject(forwardRef(() => SearchIndexService)) private readonly searchIndex?: SearchIndexService,
    @Optional() @Inject(forwardRef(() => SearchService)) private readonly searchService?: SearchService,
  ) {}

  async getAdminStats() {
    return this.adminRepo.getPlatformStats();
  }

  async getLedgerEntries(query?: Partial<AdminPaginationQuery>) {
    const page = query?.page ?? 1;
    const limit = query?.limit ?? 50;
    const { entries } = await this.adminRepo.findLedgerEntries(page, limit);
    return this.presenter.presentLedgerEntries(entries);
  }

  async getAuditLogs(query?: Partial<AdminPaginationQuery>) {
    const { logs } = await this.adminRepo.findAuditLogs({
      page: query?.page ?? 1,
      limit: query?.limit ?? 50,
      action: query?.action,
      resource: query?.resource,
    });
    return this.presenter.presentAuditLogs(logs);
  }

  async reconcilePayments() {
    const count = await this.paymentService.reconcileStuckPayments();
    return { reconciledCount: count };
  }

  async getPendingDoctors() {
    return this.adminRepo.findPendingDoctors();
  }

  async verifyDoctor(
    doctorId: string,
    status: DoctorVerificationStatus,
    adminId: string,
    ipAddress?: string,
    userAgent?: string,
    rejectionReason?: string,
  ) {
    const doctor = await this.adminRepo.findDoctorWithUser(doctorId);
    if (!doctor) {
      throw new NotFoundException('Doctor profile not found');
    }

    const isVerified = status === 'APPROVED';
    const updated = await this.adminRepo.updateDoctorVerification(doctorId, status, isVerified);

    await this.audit.log({
      userId: adminId,
      action: `DOCTOR_VERIFICATION_${status}`,
      resource: 'DOCTOR',
      resourceId: doctorId,
      details: {
        doctorEmail: doctor.user.email,
        licenseNumber: doctor.licenseNumber,
        newStatus: status,
        isVerified,
        ...(rejectionReason ? { rejectionReason } : {}),
      },
      ipAddress,
      userAgent,
    });

    await this.searchIndex?.syncDoctor(doctorId).catch(() => {});
    if (!isVerified) {
      const redisClient = this.redis.getClient();
      await redisClient?.del(`cache:next_slot:${doctorId}`).catch(() => {});
    }

    return updated;
  }

  async createPrivilegedUser(
    input: AdminCreateUserInput,
    adminId: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const email = input.email.toLowerCase();
    const existing = await this.adminRepo.findUserByEmail(email);
    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }

    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    const created = await this.adminRepo.createPrivilegedUser({
      email,
      passwordHash,
      name: input.name,
      phone: input.phone,
      role: input.role,
      vehicleNumber: input.vehicleNumber,
    });

    await this.audit.log({
      userId: adminId,
      action: `ADMIN_CREATE_${input.role}`,
      resource: 'USER',
      resourceId: created.id,
      details: { email: created.email, role: created.role },
      ipAddress,
      userAgent,
    });

    return created;
  }

  async deactivateUser(
    userId: string,
    adminId: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const user = await this.adminRepo.findUserById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.adminRepo.deactivateUserAndRevokeTokens({
      userId,
      adminId,
      targetEmail: user.email,
      targetRole: user.role,
      ipAddress,
      userAgent,
    });

    const redisClient = this.redis.getClient();
    if (redisClient) {
      await redisClient.set(`user:active:${userId}`, '0', 'EX', 30).catch(() => {});
    }

    await this.searchIndex?.syncDoctorByUserId(userId).catch(() => {});

    return { id: userId, isActive: false };
  }

  async getSearchStatus() {
    if (!this.searchService) {
      return { engine: 'unavailable' };
    }
    return this.searchService.getStatus();
  }

  async reindexSearch(adminId: string, ipAddress?: string, userAgent?: string) {
    if (!this.searchIndex) {
      return { indexedPostgresCount: 0, indexedElasticsearchCount: 0 };
    }
    const result = await this.searchIndex.reindexAll();
    await this.audit.log({
      userId: adminId,
      action: 'ADMIN_SEARCH_REINDEX',
      resource: 'SEARCH_INDEX',
      details: result,
      ipAddress,
      userAgent,
    });
    return result;
  }
}
