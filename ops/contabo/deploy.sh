#!/bin/bash
# Deploy do Iron por "puxada" do GitHub: so implanta o que estiver na branch `production` de cada repositorio.
# Uso: deploy.sh            -> implanta se houver mudanca
#      deploy.sh --check    -> so mostra o que seria feito
#      deploy.sh status     -> mostra o que esta implantado
cd /opt/fm/ironfit || exit 1
set -u
set -o pipefail
umask 077
BACK_REF=${BACKEND_REF:-production}
APP_REF=${APP_REF:-production}
STATE=/opt/fm/ironfit/.deployed
MODE=${1:-run}
log(){ echo "$(date -u +%FT%TZ) $*"; }
. /opt/fm/ironfit/deploy-lib.sh || exit 2
FAILED=/opt/fm/ironfit/.failed-sha

case "$MODE" in run|--check|status) ;; *) log "modo invalido"; exit 2;; esac
# A checkout is not evidence of what is deployed. Never bootstrap the marker
# from git HEAD or execute shell text from a state file.
read_deployed_state(){
  [ -f "$STATE" ] && [ ! -L "$STATE" ] || return 1
  [ "$(wc -l < "$STATE")" -eq 2 ] || return 1
  BACKEND_SHA=$(sed -n 's/^BACKEND_SHA=\([0-9a-f]\{40\}\)$/\1/p' "$STATE")
  APP_SHA=$(sed -n 's/^APP_SHA=\([0-9a-f]\{40\}\)$/\1/p' "$STATE")
  [[ "$BACKEND_SHA" =~ ^[0-9a-f]{40}$ && "$APP_SHA" =~ ^[0-9a-f]{40}$ ]]
}
if [ "$MODE" = status ]; then
  read_deployed_state || { log "marcador certificado ausente ou invalido"; exit 2; }
  echo "backend=$BACKEND_SHA"; echo "app=$APP_SHA"; exit 0
fi
# Serialize scheduled and operator deployments, including governed plan apply.
exec 9>.deploy.lock || exit 2
flock -n 9 || { log "deploy concorrente; nada alterado"; exit 2; }
read_deployed_state || { log "marcador certificado ausente ou invalido"; exit 2; }

resolve(){ # $1=dir $2=ref -> imprime SHA da ref remota ou vazio
  git -C "$1" ls-remote origin "refs/heads/$2" "$2" 2>/dev/null | head -1 | cut -f1
}
case "$BACK_REF" in refs/*) BR_FETCH=$BACK_REF;; *) BR_FETCH=refs/heads/$BACK_REF;; esac
case "$APP_REF"  in refs/*) AR_FETCH=$APP_REF;;  *) AR_FETCH=refs/heads/$APP_REF;;  esac
NB=$(git -C src/backend ls-remote origin "$BR_FETCH" | head -1 | cut -f1)
NA=$(git -C src/app ls-remote origin "$AR_FETCH" | head -1 | cut -f1)
[[ "$NB" =~ ^[0-9a-f]{40}$ && "$NA" =~ ^[0-9a-f]{40}$ ]] || { log "origem indisponivel ou SHA invalido"; exit 2; }
[ ! -f .recovery-required ] || { log "recuperacao manual pendente"; exit 6; }
[ "$(cat "$FAILED" 2>/dev/null)" != "$NB:$NA" ] || { log "release bloqueada"; exit 4; }
CHB=0; CHA=0
[ "$NB" != "$BACKEND_SHA" ] && CHB=1
[ "$NA" != "$APP_SHA" ] && CHA=1
if [ $CHB = 0 ] && [ $CHA = 0 ]; then [ "$MODE" = "--check" ] && echo "sem mudancas (backend=${BACKEND_SHA:0:7} app=${APP_SHA:0:7})"; exit 0; fi
if [ "$MODE" = "--check" ]; then echo "MUDARIA: backend ${BACKEND_SHA:0:7} -> ${NB:0:7} ; app ${APP_SHA:0:7} -> ${NA:0:7}"; exit 0; fi
# Nao repete um deploy que ja falhou para este mesmo par de commits.


log "== DEPLOY inicio backend:${BACKEND_SHA:0:7}->${NB:0:7} app:${APP_SHA:0:7}->${NA:0:7}"
git -C src/backend fetch -q origin "$BR_FETCH" 2>/dev/null || exit 2
git -C src/app fetch -q origin "$AR_FETCH" 2>/dev/null || exit 2
# Somente avancos (fast-forward): recusa historia reescrita ou divergente
for pair in "backend:$BACKEND_SHA:$NB" "app:$APP_SHA:$NA"; do
  IFS=: read -r d old new <<< "$pair"; dir=src/$d
  if [ "$old" != "$new" ] && ! git -C "$dir" merge-base --is-ancestor "$old" "$new" 2>/dev/null; then
    log "RECUSADO: $d $new nao descende do implantado $old (historia reescrita). Nada foi alterado."; exit 2
  fi
done
if [ $CHB = 1 ]; then
  if ! SCAN=$(scan_destructive src/backend "$BACKEND_SHA" "$NB"); then
    log "RECUSADO: $SCAN. Exige aprovacao manual; nada foi alterado."; echo "$NB:$NA" > "$FAILED"; exit 4
  fi
fi
MIGRATED=0
log "backup do banco"; BKOUT=$(/opt/fm/ironfit/iron-backup.sh) || { log "FALHA no backup, abortando"; exit 3; }
BKFILE=$(echo "$BKOUT" | sed -n 's/^OK \([^ ]*\) itens.*/\1/p')
[ -f "$BKFILE" ] && sha256sum -c "$BKFILE.sha256" >/dev/null 2>&1 || { log "backup nao verificado, abortando"; exit 3; }
log "backup verificado: $BKFILE"
if [ "$CHB" = 1 ]; then docker tag ironfit-api:ensaio ironfit-api:prev || exit 2; fi
if [ "$CHA" = 1 ]; then docker tag ironfit-web:ensaio ironfit-web:prev || exit 2; fi
for pair in "backend:$NB" "app:$NA"; do
  dir="src/${pair%%:*}"; target="${pair#*:}"
  git -C "$dir" checkout -q --detach "$target" || exit 2
  [ "$(git -C "$dir" rev-parse HEAD)" = "$target" ] || exit 2
  DIRTY=$(git -C "$dir" status --porcelain --untracked-files=all) || exit 2
  [ -z "$DIRTY" ] || { log "checkout $dir possui arquivos locais; build recusado"; exit 2; }
done
OLDENV=$(mktemp) || exit 2
cp -p .env "$OLDENV" || exit 2
# A durable marker survives TERM, crashes and host restarts before any candidate starts.
printf 'backup=%s\noldenv=%s\nphase=prepared\n' "$BKFILE" "$OLDENV" > .recovery-required || exit 6
trap 'log "deploy interrompido; recuperacao manual pendente"; exit 6' HUP INT TERM QUIT
sed -i "s#^IRON_BUILD_SHA=.*#IRON_BUILD_SHA=$NB#; s#^IRON_RELEASE_VERSION=.*#IRON_RELEASE_VERSION=prod-${NB:0:7}-${NA:0:7}#" .env || exit 2
recovery_failed(){
  docker compose stop api >/dev/null 2>&1 || log "ALERTA: verificar isolamento de escritas imediatamente"
  log "RECUPERACAO INCOMPLETA: $1; backup $BKFILE; configuracao anterior $OLDENV"
  exit 6
}
rollback(){
  log "ROLLBACK: $1"
  echo "$NB:$NA" > "$FAILED"
  printf 'backup=%s\noldenv=%s\nphase=rollback\n' "$BKFILE" "$OLDENV" > .recovery-required || recovery_failed "registro de recuperacao"
  if [ "$MIGRATED" = 1 ]; then
    # A failed migration/startup may have committed writes, including other
    # writers not observable here. Never overwrite the database automatically.
    recovery_failed "migrations iniciadas: preservar banco atual; restauracao exige prova fisica e autorizacao"
  fi
  if [ "$CHB" = 1 ]; then
    docker tag ironfit-api:prev ironfit-api:ensaio && git -C src/backend checkout -q --detach "$BACKEND_SHA" || recovery_failed "backend anterior"
  fi
  if [ "$CHA" = 1 ]; then
    docker tag ironfit-web:prev ironfit-web:ensaio && git -C src/app checkout -q --detach "$APP_SHA" || recovery_failed "app anterior"
  fi
  cp -p "$OLDENV" .env && docker compose up -d api web || recovery_failed "subida da versao anterior"
  for service in web api; do
    actual=$(docker inspect "ironfit-${service}-1" --format '{{.Image}}') || recovery_failed "container $service"
    expected=$(docker image inspect "ironfit-${service}:ensaio" --format '{{.Id}}') || recovery_failed "imagem $service"
    [ -n "$expected" ] && [ "$actual" = "$expected" ] || recovery_failed "versao $service"
  done
  for i in $(seq 1 30); do
    if curl -fsS --max-time 4 http://127.0.0.1:3333/api/v1/health/ready >/dev/null &&
       curl -fsS --max-time 4 http://127.0.0.1:3000/health >/dev/null &&
       curl -fsS --max-time 4 http://127.0.0.1:3333/api/v1/health | grep -Fq "\"buildSha\":\"$BACKEND_SHA\""; then
      rm -f .recovery-required "$OLDENV" || recovery_failed "estado de recuperacao"
      log "ROLLBACK concluido"
      exit 1
    fi
    sleep 4
  done
  recovery_failed "saude ou SHA anterior divergente"
}
if [ $CHB = 1 ]; then log "build api"; docker compose build api 2>&1 | tail -n 2 || rollback "build api"; fi
if [ $CHA = 1 ]; then log "build web"; docker compose build web 2>&1 | tail -n 2 || rollback "build web"; fi
if [ $CHB = 1 ]; then
  # Build first, then stop the existing API and refresh the verified backup.
  # The preflight copy is not a recovery point for the migration window.
  docker compose stop api || rollback "parada da API antes do backup"
  API_RUNNING=$(docker inspect ironfit-api-1 --format '{{.State.Running}}' 2>/dev/null) || rollback "estado da API antes do backup"
  [ "$API_RUNNING" = false ] || rollback "API ainda aceita escritas"
  log "backup final com API parada"
  FINAL_BACKUP=$(/opt/fm/ironfit/iron-backup.sh) || rollback "backup final falhou"
  FINAL_FILE=$(echo "$FINAL_BACKUP" | sed -n 's/^OK \([^ ]*\) itens.*/\1/p')
  [ -f "$FINAL_FILE" ] && sha256sum -c "$FINAL_FILE.sha256" >/dev/null 2>&1 || rollback "backup final nao verificado"
  BKFILE="$FINAL_FILE"
  printf 'backup=%s\noldenv=%s\nphase=migrations\n' "$BKFILE" "$OLDENV" > .recovery-required || recovery_failed "registro antes de migrations"
  # Mark the potentially destructive boundary BEFORE calling the migrator.
  MIGRATED=1
  log "migrations"
  MOUT=$(docker compose run --rm --no-deps -T api node_modules/.bin/prisma migrate deploy < /dev/null 2>&1); MRC=$?
  echo "$MOUT" | tail -n 4
  [ "$MRC" = 0 ] || rollback "migrations falharam"
fi
log "subindo"; docker compose up -d api web 2>&1 | tail -n 3 || rollback "docker compose up falhou"
ok=0
for i in $(seq 1 30); do
  A=$(curl -s --max-time 4 -o /dev/null -w '%{http_code}' http://127.0.0.1:3333/api/v1/health/ready); W=$(curl -s --max-time 4 -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/health)
  [ "$A" = 200 ] && [ "$W" = 200 ] && { ok=1; break; }; sleep 4
done
[ $ok = 1 ] || rollback "saude falhou (api=$A web=$W)"
# Healthy old containers must not satisfy a failed deployment.
for service in api web; do
  actual=$(docker inspect "ironfit-${service}-1" --format '{{.Image}}' 2>/dev/null) || rollback "container $service nao encontrado"
  expected=$(docker image inspect "ironfit-${service}:ensaio" --format '{{.Id}}' 2>/dev/null) || rollback "imagem $service nao encontrada"
  [ -n "$actual" ] && [ "$actual" = "$expected" ] || rollback "imagem ativa $service divergiu do build"
done
RUNTIME=$(curl -fsS --max-time 8 http://127.0.0.1:3333/api/v1/health) || rollback "API health indisponivel"
echo "$RUNTIME" | grep -Fq "\"buildSha\":\"$NB\"" || rollback "API buildSha nao corresponde ao release"
STATE_TMP=$(mktemp "${STATE}.XXXXXX") || recovery_failed "estado temporario"
printf 'BACKEND_SHA=%s\nAPP_SHA=%s\n' "$NB" "$NA" > "$STATE_TMP" && mv -f "$STATE_TMP" "$STATE" || recovery_failed "estado final"
rm -f "$FAILED" .recovery-required "$OLDENV" || recovery_failed "limpeza do estado final"
# Keep rollback/forensic images; image garbage collection is a separate operator action.
log "== DEPLOY OK backend=${NB:0:7} app=${NA:0:7}"
