-- Additive occurrence lookup index. No historical rows are changed.
CREATE INDEX IF NOT EXISTS "StudentSchedule_slotId_date_idx" ON "StudentSchedule"("slotId", "date");
