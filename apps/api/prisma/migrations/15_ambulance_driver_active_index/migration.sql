-- Enforce at most one active ambulance offer/trip per driver
CREATE UNIQUE INDEX IF NOT EXISTS "idx_ambulance_driver_active"
  ON "ambulance_requests" ("driver_id")
  WHERE "driver_id" IS NOT NULL
    AND "status" IN ('OFFERED', 'ACCEPTED', 'EN_ROUTE', 'ARRIVED');
