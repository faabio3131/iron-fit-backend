#!/usr/bin/env bash
# IRON FIT CORE - inspection ONLY. No deploy, migration, backup creation, or state writes.
# Run on Contabo: bash ops/contabo/collect-evidence-readonly.sh
# Never paste private .env, provider responses, credentials or full DB connection strings.
set -u
set -o pipefail

ROOT=/opt/fm/ironfit
printf 'IRON_READONLY_EVIDENCE_UTC=%s\n' "$(date -u +%FT%TZ)"
printf 'HOST=%s\n' "$(hostname)"
if [ ! -d "$ROOT" ]; then
  printf 'BLOCKER: IRON root not mounted: %s\n' "$ROOT"
  exit 2
fi

printf '\n== DEPLOY MARKER (read-only equivalent of deploy.sh status) ==\n'
# Read the marker only. The governed deploy script no longer bootstraps a
# deployment identity from checkout HEAD, including in status mode.
if [ -f "$ROOT/.deployed" ]; then
  grep -E '^(BACKEND_SHA|APP_SHA)=[0-9a-f]{40}$' "$ROOT/.deployed" || true
else
  echo 'BLOCKER: .deployed is absent; deployment SHA cannot be certified read-only.'
fi
printf '\n== GIT LOCAL HEAD (never fetch/checkout/status) ==\n'
for path in backend app; do
  if [ -d "$ROOT/src/$path/.git" ]; then
    printf '%s_HEAD=' "$path"
    git -C "$ROOT/src/$path" rev-parse HEAD 2>/dev/null || true
  else
    printf '%s_HEAD=UNAVAILABLE\n' "$path"
  fi
done

printf '\n== LOOPBACK HEALTH / BUILD SHA (GET only) ==\n'
health="$(curl --silent --show-error --fail --max-time 8 http://127.0.0.1:3333/api/v1/health)" && rc=0 || rc=$?
if [ "$rc" -eq 0 ]; then
  printf '%s' "$health" | python3 -c 'import sys,json; v=json.load(sys.stdin); fields=("buildSha","runtimeEnvironment","releaseVersion","status"); print(" ".join("%s=%s" % (k,v.get(k,"NOT_REPORTED")) for k in fields))' || echo 'HEALTH_JSON_PARSE_FAILED'
else
  printf 'HEALTH_GET_FAILED exit=%s\n' "$rc"
fi

printf '\n== CONTAINER STATUS (inspect only) ==\n'
for c in ironfit-api-1 ironfit-web-1; do
  docker inspect "$c" --format 'container={{.Name}} state={{.State.Status}} running={{.State.Running}} image_id={{.Image}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}NO_HEALTHCHECK{{end}}' 2>/dev/null || echo "CONTAINER_NOT_FOUND=$c"
done
for item in api web; do
  docker image inspect "ironfit-$item:ensaio" --format 'tag={{index .RepoTags 0}} expected_image_id={{.Id}}' 2>/dev/null || echo "BUILD_TAG_NOT_FOUND=ironfit-$item:ensaio"
done

printf '\n== POSTGRESQL PRISMA MIGRATION STATUS (read-only subcommand) ==\n'
# Executes ONLY "prisma migrate status"; NEVER migrate deploy/dev/reset/resolve.
# --no-install prevents npx from downloading packages or writing npm cache.
if docker inspect ironfit-api-1 --format '{{.State.Running}}' 2>/dev/null | grep -qx true; then
  out="$(docker exec ironfit-api-1 sh -c 'test -x node_modules/.bin/prisma && node_modules/.bin/prisma migrate status' 2>&1)" && rc=0 || rc=$?
  # Strictly bounded/sanitized reporting. Never output database URLs.
  printf 'PRISMA_MIGRATE_STATUS_EXIT=%s\n' "$rc"
  printf '%s\n' "$out" | grep -Ei 'schema is up to date|following migration|migrations found|pending migration|drift detected|database schema|migration(s)? applied' | head -n 20 || true
  if [ "$rc" -ne 0 ]; then echo 'MIGRATION_STATUS_NOT_CERTIFIED (inspect locally without revealing sensitive errors)'; fi
else
  echo 'MIGRATION_STATUS_NOT_RUN: ironfit-api-1 is not running'
fi

printf '\n== EXISTING BACKUP SHA256 MANIFEST (verify only) ==\n'
# Select an existing manifest; never invoke iron-backup.sh or pg_dump.
BACKUP_ROOT="${BACKUP_ROOT:-$ROOT/backups}"
if [ -d "$BACKUP_ROOT" ]; then
  latest="$(find "$BACKUP_ROOT" -maxdepth 3 -type f -name '*.sha256' -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -n 1 | cut -d' ' -f2-)"
  if [ -n "$latest" ]; then
    if (cd "$(dirname "$latest")" && sha256sum --status --check "$(basename "$latest")"); then
      echo 'LATEST_EXISTING_BACKUP_SHA256=PASS'
    else
      echo 'LATEST_EXISTING_BACKUP_SHA256=FAIL'
    fi
  else
    echo 'BACKUP_SHA256_MANIFEST_NOT_FOUND'
  fi
else
  echo 'BACKUP_ROOT_NOT_FOUND (set BACKUP_ROOT to the verified backup directory)'
fi

printf '\n== END READ-ONLY INSPECTION; NO CHANGES OR DEPLOY INTENDED ==\n'
