import { describe, expect, it } from 'vitest';
import { DoctorPresenter } from '../src/modules/scheduling/presenters/doctor.presenter';

describe('P1-12: DoctorPresenter IST earnings bucketing', () => {
  const presenter = new DoctorPresenter();

  const baseDoctor = {
    id: 'doc-1',
    userId: 'user-1',
    specialty: 'Cardiology',
    qualifications: 'MD',
    experienceYears: 10,
    clinicName: 'CuraBridge Clinic',
    clinicAddress: 'Kolkata',
    consultationFeePaise: 50000,
    licenseNumber: 'WBMC-1234',
    isVerified: true,
    verificationStatus: 'APPROVED',
    photoUrl: null,
    ratingAvg: 4.8,
    ratingCount: 12,
    user: { id: 'user-1', name: 'Dr. Test', email: 'doc@test', phone: null },
    availability: [],
    leaves: [],
  };

  it('buckets 18:30 IST and 00:15 IST (previous UTC day) by Asia/Kolkata weekday', () => {
    // now = Monday 2026-12-14 23:00 IST (17:30 UTC)
    const now = new Date('2026-12-14T23:00:00+05:30');

    // Entry A: Sunday 2026-12-13 18:30 IST (13:00 UTC Sunday) -> Sun
    const entrySunEveningIst = {
      amountPaise: 50000, // ₹500
      createdAt: new Date('2026-12-13T18:30:00+05:30'),
    };
    // Entry B: Monday 2026-12-14 00:15 IST (18:45 UTC Sunday) -> Mon in IST, Sun in UTC!
    const entryMonEarlyIst = {
      amountPaise: 75000, // ₹750
      createdAt: new Date('2026-12-14T00:15:00+05:30'),
    };

    const result = presenter.presentDashboard({
      doctor: baseDoctor,
      doctorLedgers: [entrySunEveningIst, entryMonEarlyIst],
      todayAppts: [],
      upcomingCount: 0,
      completedCount: 2,
      cancelledCount: 0,
      recentReviews: [],
      now,
    });

    const byDay = Object.fromEntries(
      result.earningsChart.map((point) => [point.day, point.earnings]),
    );

    expect(result.earningsChart).toHaveLength(7);
    expect(result.earningsChart[6].day).toBe('Mon');
    expect(byDay.Sun).toBe(500);
    expect(byDay.Mon).toBe(750);
  });
});
