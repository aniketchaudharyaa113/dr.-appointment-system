-- Include IN_PROGRESS in partial unique index preventing active slot double-booking
DROP INDEX IF EXISTS "idx_appointments_doctor_slot_active";

CREATE UNIQUE INDEX "idx_appointments_doctor_slot_active"
ON "appointments"("doctor_id", "slot_time")
WHERE "status" IN ('PENDING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS');
