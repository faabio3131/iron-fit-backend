-- No historical migration edits; no row deletion or automatic fiscal reassignment.
BEGIN;
ALTER TABLE "CreatorContentUsageSession"
  DROP CONSTRAINT "CN7_usage_policy_mode_check",
  ADD CONSTRAINT "CN7_usage_policy_mode_check"
  CHECK ("policyMode" IN ('IRON_ONLY','IRON_FIRST','TENANT_PRIVATE_FIRST','YOUTUBE_EXTERNAL','YOUTUBE_ONLY'));

-- Reject ambiguous legacy bindings; only the authorized owner can reconcile them.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "FiscalScopeBinding" WHERE "active"
    GROUP BY "environment","externalTenantId","externalUnitId" HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'Fiscal scope bindings require reconciliation before uniqueness migration'; END IF;
END $$;
CREATE UNIQUE INDEX "FiscalScopeBinding_active_external_scope_uq"
  ON "FiscalScopeBinding"("environment","externalTenantId","externalUnitId")
  WHERE "active" = true;

-- The existing mapping-side trigger is retained. Serialize publication with
-- content/approved-version mutations through the parent content row.
CREATE OR REPLACE FUNCTION "cn6_enforce_mapping_certification"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" = 'PUBLISHED' THEN
    PERFORM 1 FROM "CreatorContent" WHERE "id" = NEW."contentId" FOR UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM "CreatorContent" c JOIN "CreatorContentVersion" v ON v."contentId"=c."id"
      WHERE c."id"=NEW."contentId" AND c."lifecycleStatus"='ACTIVE'
        AND v."status"='APPROVED' AND v."mediaAssetId"=NEW."mediaAssetId"
    ) THEN
      RAISE EXCEPTION 'CN6 certification required for published Exercise Content mapping' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "cn6_lock_version_content"() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM 1 FROM "CreatorContent" WHERE "id"=OLD."contentId" FOR UPDATE;
    RETURN OLD;
  ELSIF TG_OP='INSERT' THEN
    PERFORM 1 FROM "CreatorContent" WHERE "id"=NEW."contentId" FOR UPDATE;
  ELSE
    PERFORM 1 FROM "CreatorContent" WHERE "id" IN (OLD."contentId",NEW."contentId") ORDER BY "id" FOR UPDATE;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CN6_version_content_lock" BEFORE INSERT OR UPDATE OR DELETE ON "CreatorContentVersion"
FOR EACH ROW EXECUTE FUNCTION "cn6_lock_version_content"();

CREATE FUNCTION "cn6_assert_published_content_certified"(p_content_id text) RETURNS void AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "CreatorExerciseContentMapping" m
    WHERE m."contentId"=p_content_id AND m."status"='PUBLISHED'
      AND NOT EXISTS (
        SELECT 1 FROM "CreatorContent" c JOIN "CreatorContentVersion" v ON v."contentId"=c."id"
        WHERE c."id"=m."contentId" AND c."lifecycleStatus"='ACTIVE'
          AND v."status"='APPROVED' AND v."mediaAssetId"=m."mediaAssetId"
      )
  ) THEN RAISE EXCEPTION 'CN6 published mapping requires certified active content at commit' USING ERRCODE='23514'; END IF;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "cn6_check_content_after_change"() RETURNS TRIGGER AS $$
BEGIN
  PERFORM "cn6_assert_published_content_certified"(NEW."id");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "cn6_check_version_after_change"() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM "cn6_assert_published_content_certified"(OLD."contentId");
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM "cn6_assert_published_content_certified"(NEW."contentId");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Deferred validation preserves the existing audited service's atomic
-- supersede/approve/unpublish sequence, including same-media replacement.
CREATE CONSTRAINT TRIGGER "CN6_content_certification_at_commit"
AFTER UPDATE ON "CreatorContent" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD."lifecycleStatus" IS DISTINCT FROM NEW."lifecycleStatus")
EXECUTE FUNCTION "cn6_check_content_after_change"();
CREATE CONSTRAINT TRIGGER "CN6_version_certification_at_commit"
AFTER INSERT OR UPDATE OR DELETE ON "CreatorContentVersion" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "cn6_check_version_after_change"();

DO $$
DECLARE content_id text;
BEGIN
  FOR content_id IN SELECT DISTINCT "contentId" FROM "CreatorExerciseContentMapping" WHERE "status"='PUBLISHED' LOOP
    PERFORM "cn6_assert_published_content_certified"(content_id);
  END LOOP;
END $$;
COMMIT;
