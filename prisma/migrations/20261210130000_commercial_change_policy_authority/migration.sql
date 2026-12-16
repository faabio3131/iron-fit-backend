-- Additive policy vocabulary. Existing immutable snapshots and their hashes remain unchanged.
ALTER TYPE "CommercialUpgradePolicy" ADD VALUE IF NOT EXISTS 'FM_COMMAND_CAKTO_FULL_UPGRADE_AT_RENEWAL';
ALTER TYPE "CommercialDowngradePolicy" ADD VALUE IF NOT EXISTS 'NOT_AVAILABLE_V1';
