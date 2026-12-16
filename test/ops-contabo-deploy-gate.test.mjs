import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(resolve(root, 'ops/contabo/deploy.sh'), 'utf8');
const bash = (code) => spawnSync('bash', ['-c', code], { encoding: 'utf8', timeout: 4000 });

test('deploy script passes Bash parser, fails closed via pipefail and validates images plus SHA', () => {
  const lint = spawnSync('bash', ['-n', resolve(root, 'ops/contabo/deploy.sh')], { encoding: 'utf8' });
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(script, /^set -o pipefail$/m);
  assert.match(script, /\|\| rollback "docker compose up falhou"/);
  assert.match(script, /docker inspect "ironfit-\$\{service\}-1"/);
  assert.match(script, /docker image inspect "ironfit-\$\{service\}:ensaio"/);
  assert.match(script, /buildSha/);
  assert.ok(script.indexOf('imagem ativa $service divergiu') < script.lastIndexOf('mv -f "$STATE_TMP" "$STATE"'));
  assert.ok(script.indexOf('buildSha nao corresponde') < script.lastIndexOf('mv -f "$STATE_TMP" "$STATE"'));
});

test('Docker Compose failure cannot be masked by a successful tail or pre-existing HTTP 200 service', () => {
  const up = script.split('\n').find(line => line.includes('log "subindo"; docker compose up -d api web'));
  assert.ok(up);
  const run = bash(`set -o pipefail; log(){ :; }; rollback(){ exit 73; }; docker(){ echo Docker conflict; return 49; }; ${up}; echo INVALID_DEPLOY_OK`);
  assert.equal(run.status, 73, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /INVALID_DEPLOY_OK/);
});

test('API and Web build failures trigger rollback even while tail succeeds', () => {
  for (const service of ['api', 'web']) {
    const cmd = script.split('\n').find(line => line.includes('docker compose build ' + service));
    assert.ok(cmd);
    const run = bash(`set -o pipefail; CHB=1; CHA=1; log(){ :; }; rollback(){ exit 74; }; docker(){ echo Build error; return 42; }; ${cmd}; echo INVALID_DEPLOY_OK`);
    assert.equal(run.status, 74, run.stdout + run.stderr);
  }
});

test('stale running image versus built image prevents success despite all health endpoints returning 200', () => {
  const start = script.indexOf('for service in api web; do');
  const end = script.indexOf('\ndone', start);
  assert.ok(start > 0 && end > start);
  const imageGate = script.slice(start, end + 5);
  const run = bash(`rollback(){ exit 75; }; docker(){ if [ "$1" = inspect ]; then echo running-old-image; else echo built-new-image; fi; }; ${imageGate}; echo INVALID_DEPLOY_OK`);
  assert.equal(run.status, 75, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /INVALID_DEPLOY_OK/);
});

test('production Docker image includes ONLY the governed canonical plan publisher and its reviewed manifest', () => {
  const dockerfile = readFileSync(resolve(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /COPY --chown=node:node scripts\/stage-ai-monthly-plan-versions\.mjs \.\/scripts\/stage-ai-monthly-plan-versions\.mjs/);
  assert.match(dockerfile, /COPY --chown=node:node config\/commercial\/iron-four-tiers-2026\.candidate\.json \.\/config\/commercial\/iron-four-tiers-2026\.candidate\.json/);
  assert.doesNotMatch(dockerfile, /COPY (?:\.\/)?scripts(?:\s|\/\s)/);
  assert.doesNotMatch(dockerfile, /COPY (?:\.\/)?\.env(?:\s|$)/m);
  const stage = readFileSync(resolve(root, 'scripts/stage-ai-monthly-plan-versions.mjs'), 'utf8');
  assert.match(stage, /IRON_AI_QUOTA_ROLLOUT_APPROVED/);
  assert.match(stage, /AI_QUOTA_SUPER_ADMIN_REQUIRED/);
  assert.match(stage, /historicalPlanVersionsChanged:0/);
});

test('Contabo four-tier operator is read-only by default, checks deployed SHA, and backs up before apply', () => {
  const path = resolve(root, 'ops/contabo/publish-four-tiers.sh');
  const script = readFileSync(path, 'utf8');
  const lint = spawnSync('bash', ['-n', path], {encoding: 'utf8'});
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(script, /MODE=\$\{1:---check\}/);
  assert.match(script, /IRON_AI_QUOTA_ROLLOUT_APPROVED/);
  assert.match(script, /IRON_AI_QUOTA_ACTOR_USER_ID/);
  assert.match(script, /sha256sum -c/);
  assert.match(script, /CURRENT_ALREADY_COMPLIANT/);
  assert.match(script, /\/api\/v1\/health\/ready/);
  assert.match(script, /buildSha/);
  assert.ok(script.indexOf('sha256sum -c') < script.indexOf('node scripts/stage-ai-monthly-plan-versions.mjs --apply'));
});


test('four-tier readback uses the container Node runtime rather than requiring host Node', () => {
  const publisher = readFileSync(resolve(root, 'ops/contabo/publish-four-tiers.sh'), 'utf8');
  assert.match(publisher, /printf '%s' "\$AFTER" \| docker compose exec -T api node -e/);
  assert.doesNotMatch(publisher, /\| node -e/);
});

for (const migrated of [0, 1]) {
  test('rollback preserves the live database after the migration boundary ' + migrated, () => {
    const functions = script.slice(script.indexOf('recovery_failed(){'), script.indexOf('if [ $CHB = 1 ]; then log "build api"'));
    const run = bash(`
      dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir" || exit 90
      OLDENV=old; touch old; BKFILE=backup; FAILED=failed; NB=new; NA=new; MIGRATED=${migrated}; CHB=0; CHA=0; BACKEND_SHA=old
      log(){ echo "$*"; }
      docker(){ if [ "$1" = compose ]; then echo "$*" >> calls; else echo image; fi; }
      db_restore(){ echo FORBIDDEN_RESTORE >> calls; return 0; }
      curl(){ echo '{"buildSha":"old"}'; }
      ${functions}
      (rollback test); rc=$?; cat calls; test ! -f .recovery-required || echo BLOCKED; exit "$rc"
    `);
    assert.equal(run.status, migrated ? 6 : 1,run.stdout+run.stderr);
    assert.doesNotMatch(run.stdout, /FORBIDDEN_RESTORE/);
    if (migrated) {
      assert.match(run.stdout, /BLOCKED/);
      assert.doesNotMatch(run.stdout, /compose up|ROLLBACK concluido/);
    } else {
      assert.match(run.stdout, /compose up -d api web/);
      assert.match(run.stdout, /ROLLBACK concluido/);
      assert.doesNotMatch(run.stdout, /BLOCKED/);
    }
  });
}

test('migration window requires stopped API, fresh verified backup and durable recovery marker', () => {
  const stage=script.slice(script.indexOf('  # Build first'),script.indexOf('  log "migrations"'));
  for (const fault of ['none','stop','running','backup','checksum']) {
    const run=bash(`
      set -u; dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir" || exit 90
      fault=${fault}; OLDENV=old; BKFILE=preflight; MIGRATED=0
      touch fresh; sha256sum fresh > fresh.sha256
      [ "$fault" != checksum ] || echo corrupt >> fresh
      docker(){ if [ "$1" = compose ]; then [ "$fault" != stop ]; else if [ "$fault" = running ]; then echo true; else echo false; fi; fi; }
      log(){ :; }; rollback(){ exit 73; }; recovery_failed(){ exit 74; }
      ci_backup(){ [ "$fault" != backup ] || return 1; echo 'OK fresh itens'; }
      ${stage.replace('/opt/fm/ironfit/iron-backup.sh','ci_backup')}
      test "$MIGRATED" = 1 && grep -q 'backup=fresh' .recovery-required && grep -q 'phase=migrations' .recovery-required && echo MIGRATION_ALLOWED
    `);
    assert.equal(run.status,fault==='none'?0:73,run.stdout+run.stderr);
    assert.equal(run.stdout.includes('MIGRATION_ALLOWED'),fault==='none');
  }
});

test('checkout with unexpected HEAD stops before build', () => {
  const stage = script.slice(script.indexOf('for pair in "backend:$NB"'), script.indexOf('OLDENV=$(mktemp)'));
  const run = bash(`NB=new; NA=new; git(){ if [[ "$*" == *rev-parse* ]]; then echo old; fi; }; ${stage}\necho BUILD_STARTED`);
  assert.equal(run.status, 2);
  assert.doesNotMatch(run.stdout, /BUILD_STARTED/);
});

for (const fault of ['fetch-backend','fetch-app','backup','checksum','image-api','image-web','checkout','dirty','configuration']) {
  test('pre-migration fault blocks release: '+fault, () => {
    const from=script.indexOf('git -C src/backend fetch');
    const to=script.indexOf('recovery_failed(){');
    assert.ok(from>0 && to>from);
    // Inject only the external commands. Run the actual preflight in the disposable directory.
    const preflight=script.slice(from,to).replace('/opt/fm/ironfit/iron-backup.sh','ci_backup');
    const cmd=`
      set -uo pipefail
      dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir" || exit 90
      export TMPDIR="$dir"
      CHB=1; CHA=1; BACKEND_SHA=oldb; APP_SHA=olda; NB=newb; NA=newa; BR_FETCH=main; AR_FETCH=main; FAILED=failed
      touch backup .env; sha256sum backup > backup.sha256
      fault=${fault}
      log(){ :; }; scan_destructive(){ :; }
      ci_backup(){ [ "$fault" != backup ] || return 1; echo 'OK backup itens'; }
      git(){
        case "$3" in
          fetch) if [ "$2" = src/backend ]; then [ "$fault" != fetch-backend ]; else [ "$fault" != fetch-app ]; fi ;;
          checkout) [ "$fault" != checkout ] ;;
          rev-parse) if [ "$2" = src/backend ]; then echo newb; else echo newa; fi ;;
          status) if [ "$fault" = dirty ]; then echo '?? local-fixture'; fi ;;
          *) return 0 ;;
        esac
      }
      docker(){ case "$2" in
        ironfit-api:ensaio) [ "$fault" != image-api ];;
        ironfit-web:ensaio) [ "$fault" != image-web ];;
        *) return 0;;
      esac; }
      cp(){ [ "$fault" != configuration ] && command cp "$@"; }
      if [ "$fault" = checksum ]; then echo damage >> backup; fi
      ${preflight}
      echo MIGRATION_ALLOWED
    `;
    const run=bash(cmd);
    assert.equal(run.status,['backup','checksum'].includes(fault)?3:2,run.stdout+run.stderr);
    assert.doesNotMatch(run.stdout,/MIGRATION_ALLOWED/);
  });
}

// Execute the actual marker parser in an isolated directory, including hostile
// shell content. The parser cannot certify missing/ambiguous/forged markers.
test('deployment marker is strict data and status cannot bootstrap it from a checkout', () => {
  const start = script.indexOf('read_deployed_state(){');
  const stop = script.indexOf('# Serialize scheduled and operator deployments',start);
  assert.ok(start>=0 && stop>start);
  const parser=script.slice(start,stop);
  const sha='a'.repeat(40), app='b'.repeat(40);
  for(const [name,contents,expected] of [
    ['valid','BACKEND_SHA='+sha+'\nAPP_SHA='+app+'\n',0],
    ['absent',null,2],
    ['bad-sha','BACKEND_SHA=unknown\nAPP_SHA='+app+'\n',2],
    ['duplicate','BACKEND_SHA='+sha+'\nBACKEND_SHA='+app+'\n',2],
    ['shell','BACKEND_SHA=$(touch SHOULD_NOT_EXIST)\nAPP_SHA='+app+'\n',2],
    ['extra','BACKEND_SHA='+sha+'\nAPP_SHA='+app+'\nTOUCH=bad\n',2],
  ]) {
    const command=`
      dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir" || exit 90
      STATE=.deployed; MODE=status
      log(){ echo "$*"; }
      ${contents===null?'':"printf '%s' '"+contents+"' > .deployed"}
      (${parser}); rc=$?
      test ! -e SHOULD_NOT_EXIST || exit 91
      ${contents===null?'test ! -e .deployed || exit 92':''}
      exit "$rc"
    `;
    const result=bash(command);
    assert.equal(result.status,expected,name+': '+result.stdout+result.stderr);
    if(name==='valid')assert.match(result.stdout,new RegExp('backend='+sha));
  }
});

test('governed plan apply uses the deployment lock before any check or write', () => {
  const publisher=readFileSync(resolve(root,'ops/contabo/publish-four-tiers.sh'),'utf8');
  const start=publisher.indexOf('if [[ "$MODE" == --apply ]]; then');
  const end=publisher.indexOf('[[ ! -f .recovery-required ]]',start);
  assert.ok(start>=0&&end>start);
  const guard=publisher.slice(start,end);
  const denied=bash(`
    dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir" || exit 90
    exec 8>.deploy.lock; flock -n 8 || exit 91
    MODE=--apply
    ${guard}
    echo UNAUTHORIZED_APPLY
  `);
  assert.equal(denied.status,3,denied.stdout+denied.stderr);
  assert.doesNotMatch(denied.stdout,/UNAUTHORIZED_APPLY/);
  assert.ok(end<publisher.indexOf('node scripts/stage-ai-monthly-plan-versions.mjs --apply'));
});

test('N-04 interrupted deploy retains the durable recovery marker and exits fail-closed on HUP',()=>{
  const handler=script.split('\n').find(line=>line.startsWith("trap 'log \"deploy interrompido;"));
  assert.ok(handler);
  for(const signal of ['HUP','TERM']){
    const run=bash(`
      dir=$(mktemp -d); cd "$dir" || exit 90
      trap 'test -f .recovery-required && echo MARKER_RETAINED; cd /; rm -rf "$dir"' EXIT
      touch .recovery-required
      log(){ echo "$*"; }
      ${handler}
      kill -s ${signal} "$$"
      echo UNREACHABLE
    `);
    assert.equal(run.status,6,run.stdout+run.stderr);
    assert.match(run.stdout,/MARKER_RETAINED/);
    assert.match(run.stdout,/recuperacao manual pendente/);
    assert.doesNotMatch(run.stdout,/UNREACHABLE/);
  }
});
