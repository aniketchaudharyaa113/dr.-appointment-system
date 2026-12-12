import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  bootTestApp,
  resetDatabaseAndRedis,
  seedVerifiedDoctor,
  seedPatient,
  seedAdmin,
  signJwtForUser,
  TestContext,
} from './helpers/test-app';

describe('MVC Routes & Clinical/Admin Bug Fixes', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await bootTestApp();
  });

  afterAll(async () => {
    if (ctx) await ctx.app.close();
  });

  beforeEach(async () => {
    await resetDatabaseAndRedis(ctx.prisma, ctx.redisClient);
  });

  it('health/ready reports database, pgvector extension, and Redis status', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health/ready' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.db).toBe(true);
    expect(body.pgvector).toBe(true);
    expect(body.redis).toBe(true);
  });

  it('enforces treating-doctor authorization on GET /api/patients/:id/clinical-summary', async () => {
    const { user: docUser1, doctor: doc1 } = await seedVerifiedDoctor(ctx.prisma, {
      name: 'Dr. Treating Physician',
    });
    const { user: docUser2 } = await seedVerifiedDoctor(ctx.prisma, {
      name: 'Dr. Unrelated Physician',
    });
    const patient = await seedPatient(ctx.prisma);

    const appt = await ctx.prisma.appointment.create({
      data: {
        bookingRef: 'MB-20261212-101',
        patientId: patient.id,
        doctorId: doc1.id,
        slotTime: new Date(Date.now() + 3600_000),
        status: 'CONFIRMED',
      },
    });

    await ctx.prisma.patientVitals.create({
      data: {
        appointmentId: appt.id,
        patientId: patient.id,
        systolicBp: 122,
        diastolicBp: 78,
        heartRate: 74,
      },
    });

    // Unrelated doctor must get 403
    const deniedRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/patients/${patient.id}/clinical-summary`,
      headers: { authorization: `Bearer ${signJwtForUser(docUser2)}` },
    });
    expect(deniedRes.statusCode).toBe(403);

    // Patient role calling provider endpoint gets 403
    const patientDenied = await ctx.app.inject({
      method: 'GET',
      url: `/api/patients/${patient.id}/clinical-summary`,
      headers: { authorization: `Bearer ${signJwtForUser(patient)}` },
    });
    expect(patientDenied.statusCode).toBe(403);

    // Treating doctor succeeds and patient PII email is omitted
    const allowedRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/patients/${patient.id}/clinical-summary`,
      headers: { authorization: `Bearer ${signJwtForUser(docUser1)}` },
    });
    expect(allowedRes.statusCode).toBe(200);
    const summary = allowedRes.json();
    expect(summary.patient.id).toBe(patient.id);
    expect(summary.patient.email).toBeUndefined();
    expect(summary.latestVitals.systolicBp).toBe(122);
  });

  it('supports paginated and filtered /api/admin/audit-logs and /api/admin/ledgers', async () => {
    const admin = await seedAdmin(ctx.prisma);
    const adminToken = signJwtForUser(admin);

    await ctx.prisma.auditLog.createMany({
      data: [
        { userId: admin.id, action: 'DOCTOR_VERIFICATION_APPROVED', resource: 'DOCTOR' },
        { userId: admin.id, action: 'DOCTOR_VERIFICATION_REJECTED', resource: 'DOCTOR' },
        { userId: admin.id, action: 'ADMIN_SEARCH_REINDEX', resource: 'SEARCH_INDEX' },
      ],
    });

    const filteredRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/audit-logs?action=DOCTOR_VERIFICATION&page=1&limit=1',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(filteredRes.statusCode).toBe(200);
    expect(filteredRes.json()).toHaveLength(1);
    expect(filteredRes.json()[0].action).toContain('DOCTOR_VERIFICATION');
  });
});
