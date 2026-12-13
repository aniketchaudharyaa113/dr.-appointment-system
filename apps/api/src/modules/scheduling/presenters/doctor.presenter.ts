import { Injectable } from '@nestjs/common';
import {
  CLINIC_TIMEZONE,
  getIstDateString,
  getIstDayOfWeek,
} from '@medibook/shared';

/**
 * ViewModel Presenter (MVC Presentation Layer) for Scheduling Doctors.
 */
@Injectable()
export class DoctorPresenter {
  presentPublicDoctor(doctor: any) {
    return {
      id: doctor.id,
      userId: doctor.userId,
      specialty: doctor.specialty,
      qualifications: doctor.qualifications,
      experienceYears: doctor.experienceYears,
      clinicName: doctor.clinicName,
      clinicAddress: doctor.clinicAddress,
      clinicLat: doctor.clinicLat,
      clinicLng: doctor.clinicLng,
      consultationFeePaise: doctor.consultationFeePaise,
      photoUrl: doctor.photoUrl,
      isVerified: doctor.isVerified,
      user: {
        id: doctor.user.id,
        name: doctor.user.name,
      },
      availability: doctor.availability,
      reviews: (doctor.reviews || []).map((r: any) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        patientName: r.patient.name,
        createdAt: r.createdAt.toISOString(),
      })),
      averageRating: Math.round(Number(doctor.ratingAvg) * 10) / 10,
      reviewCount: doctor.ratingCount,
    };
  }

  presentPrivateProfile(doctor: any) {
    return {
      id: doctor.id,
      userId: doctor.userId,
      name: doctor.user.name,
      email: doctor.user.email,
      phone: doctor.user.phone,
      specialty: doctor.specialty,
      qualifications: doctor.qualifications,
      experienceYears: doctor.experienceYears,
      clinicName: doctor.clinicName,
      clinicAddress: doctor.clinicAddress,
      consultationFeePaise: doctor.consultationFeePaise,
      licenseNumber: doctor.licenseNumber,
      isVerified: doctor.isVerified,
      verificationStatus: doctor.verificationStatus,
      photoUrl: doctor.photoUrl,
      availability: doctor.availability,
    };
  }

  presentDashboard(params: {
    doctor: any;
    doctorLedgers: any[];
    todayAppts: any[];
    upcomingCount: number;
    completedCount: number;
    cancelledCount: number;
    recentReviews: any[];
    now: Date;
  }) {
    const {
      doctor,
      doctorLedgers,
      todayAppts,
      upcomingCount,
      completedCount,
      cancelledCount,
      recentReviews,
      now,
    } = params;

    const totalEarningsPaise = doctorLedgers.reduce((sum, e) => sum + e.amountPaise, 0);
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dailyEarningsByDate = new Map<string, { day: string; earnings: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      const istDate = getIstDateString(d, CLINIC_TIMEZONE);
      dailyEarningsByDate.set(istDate, {
        day: dayNames[getIstDayOfWeek(istDate)],
        earnings: 0,
      });
    }
    for (const entry of doctorLedgers) {
      const entryIstDate = getIstDateString(entry.createdAt, CLINIC_TIMEZONE);
      const bucket = dailyEarningsByDate.get(entryIstDate);
      if (bucket) {
        bucket.earnings += Math.round(entry.amountPaise / 100);
      }
    }

    const earningsChart = Array.from(dailyEarningsByDate.values());

    return {
      doctorId: doctor.id,
      doctorName: doctor.user.name,
      specialty: doctor.specialty,
      isVerified: doctor.isVerified,
      verificationStatus: doctor.verificationStatus,
      licenseNumber: doctor.licenseNumber,
      photoUrl: doctor.photoUrl,
      stats: {
        totalEarningsPaise,
        totalConsultations: completedCount,
        todayQueueCount: todayAppts.length,
        upcomingCount,
        cancelledCount,
      },
      earningsChart,
      todayQueue: todayAppts.map((a) => ({
        id: a.id,
        bookingRef: a.bookingRef,
        patientName: a.patient.name,
        patientPhone: a.patient.phone,
        slotTime: a.slotTime.toISOString(),
        consultationMode: a.consultationMode,
        status: a.status,
        chiefComplaint: a.notes || 'General medical follow-up',
        sessionStatus: a.consultation?.status || 'SCHEDULED',
      })),
      leaves: doctor.leaves.map((l: any) => ({
        id: l.id,
        startDate: l.startDate.toISOString().slice(0, 10),
        endDate: l.endDate.toISOString().slice(0, 10),
        reason: l.reason,
      })),
      reviews: recentReviews.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        patientName: r.appointment?.patient?.name || 'Verified Patient',
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }
}
