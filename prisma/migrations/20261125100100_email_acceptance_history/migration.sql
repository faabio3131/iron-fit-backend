-- Existing confirmations record HTTP acceptance only. Preserve that time.
UPDATE "AuthActionToken" SET "acceptedAt" = "deliveredAt", "deliveredAt" = NULL, "deliveryStatus" = 'ACCEPTED' WHERE "deliveryStatus" = 'DELIVERED' AND "acceptedAt" IS NULL;
