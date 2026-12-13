-- Add bounded tenant read indexes; no data rewrite or deletion.
CREATE INDEX "Student_gymId_enrollmentDate_id_idx" ON "Student" ("gymId", "enrollmentDate", "id");
CREATE INDEX "Subscription_gymId_startedAt_id_idx" ON "Subscription" ("gymId", "startedAt", "id");
CREATE INDEX "Subscription_gymId_studentId_startedAt_id_idx" ON "Subscription" ("gymId", "studentId", "startedAt", "id");
CREATE INDEX "Charge_gymId_dueDate_id_idx" ON "Charge" ("gymId", "dueDate", "id");
CREATE INDEX "Charge_gymId_studentId_dueDate_id_idx" ON "Charge" ("gymId", "studentId", "dueDate", "id");
