import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { AdminService } from './admin.service';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import { Roles } from '../identity/decorators/roles.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  JwtPayload,
  VerifyDoctorSchema,
  UuidSchema,
  AdminCreateUserSchema,
  AdminCreateUserInput,
  AdminPaginationQuerySchema,
  AdminPaginationQuery,
} from '@medibook/shared';
import { DoctorVerificationStatus } from '@prisma/client';

@ApiTags('Admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class AdminController {
  constructor(@Inject(AdminService) private readonly adminService: AdminService) { }

  @Get('stats')
  @ApiOperation({ summary: 'Get overall platform administrative statistics' })
  async getAdminStats() {
    return this.adminService.getAdminStats();
  }

  @Get('ledgers')
  @ApiOperation({ summary: 'Get double-entry ledger transactions with optional pagination' })
  async getLedgerEntries(
    @Query(new ZodValidationPipe(AdminPaginationQuerySchema.partial()))
    query?: Partial<AdminPaginationQuery>,
  ) {
    return this.adminService.getLedgerEntries(query);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Get system audit trail logs with optional action/resource filters & pagination' })
  async getAuditLogs(
    @Query(new ZodValidationPipe(AdminPaginationQuerySchema.partial()))
    query?: Partial<AdminPaginationQuery>,
  ) {
    return this.adminService.getAuditLogs(query);
  }

  @Get('search/status')
  @ApiOperation({ summary: 'Inspect Elasticsearch / Lucene & pgvector HNSW index health and metrics' })
  async getSearchStatus() {
    return this.adminService.getSearchStatus();
  }

  @Post('search/reindex')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rebuild doctor pgvector HNSW + tsvector and Elasticsearch indexes' })
  async reindexSearch(
    @CurrentUser() admin: JwtPayload,
    @Req() req: FastifyRequest,
  ) {
    return this.adminService.reindexSearch(
      admin.sub,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Post('payments/reconcile')
  @ApiOperation({ summary: 'Trigger manual payment reconciliation for stuck transactions' })
  async reconcilePayments() {
    return this.adminService.reconcilePayments();
  }

  @Get('doctors/pending')
  @ApiOperation({ summary: 'List all doctors awaiting verification' })
  async getPendingDoctors() {
    return this.adminService.getPendingDoctors();
  }

  @Post('doctors/:id/verify')
  @ApiOperation({ summary: 'Approve or reject doctor license' })
  async verifyDoctor(
    @Param('id', new ZodValidationPipe(UuidSchema)) doctorId: string,
    @Body(new ZodValidationPipe(VerifyDoctorSchema))
    body: { status: DoctorVerificationStatus; rejectionReason?: string },
    @CurrentUser() admin: JwtPayload,
    @Req() req: FastifyRequest,
  ) {
    const ip = req.ip;
    const userAgent = req.headers['user-agent'];

    return this.adminService.verifyDoctor(
      doctorId,
      body.status,
      admin.sub,
      ip,
      userAgent,
      body.rejectionReason,
    );
  }

  @Post('users')
  @ApiOperation({ summary: 'Create ADMIN or DRIVER user (Admin only)' })
  async createPrivilegedUser(
    @Body(new ZodValidationPipe(AdminCreateUserSchema)) body: AdminCreateUserInput,
    @CurrentUser() admin: JwtPayload,
    @Req() req: FastifyRequest,
  ) {
    const ip = req.ip;
    const userAgent = req.headers['user-agent'];
    return this.adminService.createPrivilegedUser(body, admin.sub, ip, userAgent);
  }

  @Post('users/:id/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a user account and revoke all active refresh sessions' })
  async deactivateUser(
    @Param('id', new ZodValidationPipe(UuidSchema)) userId: string,
    @CurrentUser() admin: JwtPayload,
    @Req() req: FastifyRequest,
  ) {
    return this.adminService.deactivateUser(
      userId,
      admin.sub,
      req.ip,
      req.headers['user-agent'],
    );
  }
}
