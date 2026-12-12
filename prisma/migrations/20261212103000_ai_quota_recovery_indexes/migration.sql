-- Additive recovery access paths; no ledger rewrites or state changes.
CREATE INDEX "AiMonthlyConsumption_state_createdAt_idx" ON "AiMonthlyConsumption"("state","createdAt");
CREATE INDEX "AiMonthlyConsumption_group_state_finishedAt_idx" ON "AiMonthlyConsumption"("group","state","finishedAt");
