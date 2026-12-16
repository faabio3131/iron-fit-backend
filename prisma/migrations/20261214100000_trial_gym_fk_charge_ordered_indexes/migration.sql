-- B04-01/02. No deletion or reassignment of historical records.
BEGIN;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "CommercialTrialProvisioning" t
    LEFT JOIN "Gym" g ON g."id"=t."gymId" WHERE g."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Commercial trial gym references require governed historical reconciliation before migration';
  END IF;
END $$;
ALTER TABLE "CommercialTrialProvisioning"
  ADD CONSTRAINT "CommercialTrialProvisioning_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CommercialTrialProvisioning"
  VALIDATE CONSTRAINT "CommercialTrialProvisioning_gymId_fkey";
CREATE INDEX "Charge_gymId_dueDate_ordered_idx"
  ON "Charge" ("gymId", "dueDate" DESC NULLS LAST, "id" DESC);
CREATE INDEX "Charge_gymId_studentId_dueDate_ordered_idx"
  ON "Charge" ("gymId", "studentId", "dueDate" DESC NULLS LAST, "id" DESC);
DROP INDEX "Charge_gymId_dueDate_id_idx";
DROP INDEX "Charge_gymId_studentId_dueDate_id_idx";
-- A student belongs to a gym; independent selectivity estimates otherwise
-- underestimate the correlated equality filter and can choose a bitmap+sort.
CREATE STATISTICS "Charge_gymId_studentId_dep_stats" (dependencies)
  ON "gymId", "studentId" FROM "Charge";
COMMIT;
