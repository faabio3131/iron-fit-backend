import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { assertDisposableCertificationDatabase } = require('../dist/src/config/disposable-sandbox.js');

test('certification fixtures require explicit authorization on isolated CI DB', () => {
  for (const flag of ['IRON_B6_DB_CERTIFY', 'IRON_C11_DB_CERTIFY', 'IRON_AI_MP_DB_CERTIFY']) {
    const valid = { NODE_ENV: 'test', IRON_RUNTIME_ENV: 'HOMOLOG', DATABASE_URL: 'postgresql://localhost/iron_ci?schema=public', [flag]: 'true' };
    assert.doesNotThrow(() => assertDisposableCertificationDatabase(flag, valid));
    for (const invalid of [
      { NODE_ENV: 'production' }, { NODE_ENV: 'development' }, { IRON_RUNTIME_ENV: 'PROD' },
      { [flag]: undefined }, { DATABASE_URL: 'postgresql://example.invalid/iron_ci' },
      { DATABASE_URL: 'postgresql://localhost/iron_demo' },
      { DATABASE_URL: 'postgresql://localhost/iron' },
      { DATABASE_URL: 'postgresql://localhost/iron_ci?host=example.invalid' },
      { DATABASE_URL: 'invalid' },
    ]) assert.throws(() => assertDisposableCertificationDatabase(flag, { ...valid, ...invalid }));
  }
});

test('weekly audit rejects missing or malformed evidence and status inconsistencies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iron-audit-'));
  const input = join(dir, 'audit.json'), output = join(dir, 'summary.md'), code = join(dir, 'exit-code');
  const report = { auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } } };
  const run = (body, status = '0') => {
    if (body === undefined) rmSync(input, { force: true });
    else writeFileSync(input, typeof body === 'string' ? body : JSON.stringify(body));
    writeFileSync(code, status);
    return spawnSync(process.execPath, ['scripts/ci-audit-summary.mjs', input, output, code], { encoding: 'utf8' });
  };
  try {
    assert.equal(run(report).status, 0);
    assert.equal(existsSync(output), false);
    const high = structuredClone(report);
    high.vulnerabilities['@scope/fixture'] = { name: '@scope/fixture', severity: 'high' };
    high.metadata.vulnerabilities.high = 1;
    high.metadata.vulnerabilities.total = 1;
    assert.equal(run(high, '1').status, 0);
    assert.equal(existsSync(output), true);
    for (const [body, status] of [[undefined, '0'], ['{broken', '0'], [{ error: 'registry' }, '1'], [{}, '0'], [report, '1'], [high, '0'], [high, '2'], [{ ...report, vulnerabilities: [] }, '0'], [{ ...high, metadata: report.metadata }, '1']]) {
      assert.equal(run(body, status).status, 2);
      assert.equal(existsSync(output), false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
