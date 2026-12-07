import { test } from 'node:test';
import assert from 'node:assert/strict';
import runtimeEnvironment from '../dist/src/config/runtime-environment.js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { AuthSecurityService } = require('../dist/src/modules/auth/auth-security.service.js');

const {
  DEFAULT_BCRYPT_COST,
  resolveBcryptCost,
  assertRuntimeCryptoKeys,
} = runtimeEnvironment;

const HEX_KEY = '00'.repeat(32);
const BASE64_KEY = Buffer.alloc(32, 7).toString('base64');

const cryptoEnv = {
  MFA_ENCRYPTION_KEY: HEX_KEY,
  AUTH_ACTION_TOKEN_ENCRYPTION_KEY: BASE64_KEY,
};

test('resolveBcryptCost aplica o padrão 12 quando ausente', () => {
  assert.equal(DEFAULT_BCRYPT_COST, 12);
  assert.equal(resolveBcryptCost({}), DEFAULT_BCRYPT_COST);
});

test('resolveBcryptCost aceita inteiros entre 10 e 15', () => {
  assert.equal(resolveBcryptCost({ BCRYPT_COST: '10' }), 10);
  assert.equal(resolveBcryptCost({ BCRYPT_COST: ' 14 ' }), 14);
  assert.equal(resolveBcryptCost({ BCRYPT_COST: '15' }), 15);
});

test('resolveBcryptCost rejeita valores fora da faixa ou não inteiros', () => {
  for (const value of ['9', '16', '12.5', 'abc', '0']) {
    assert.throws(
      () => resolveBcryptCost({ BCRYPT_COST: value }),
      /BCRYPT_COST deve ser inteiro entre 10 e 15/,
    );
  }
});

test('assertRuntimeCryptoKeys aceita chaves hex64 e base64 de 32 bytes', () => {
  assert.doesNotThrow(() => assertRuntimeCryptoKeys(cryptoEnv));
});

test('assertRuntimeCryptoKeys exige ambas as chaves', () => {
  assert.throws(
    () => assertRuntimeCryptoKeys({ MFA_ENCRYPTION_KEY: HEX_KEY }),
    /AUTH_ACTION_TOKEN_ENCRYPTION_KEY obrigatório no runtime/,
  );
  assert.throws(
    () => assertRuntimeCryptoKeys({ AUTH_ACTION_TOKEN_ENCRYPTION_KEY: HEX_KEY }),
    /MFA_ENCRYPTION_KEY obrigatório no runtime/,
  );
});

test('assertRuntimeCryptoKeys rejeita chave que não representa 32 bytes', () => {
  assert.throws(
    () =>
      assertRuntimeCryptoKeys({
        MFA_ENCRYPTION_KEY: 'ab12',
        AUTH_ACTION_TOKEN_ENCRYPTION_KEY: HEX_KEY,
      }),
    /MFA_ENCRYPTION_KEY deve representar exatamente 32 bytes/,
  );
});

function makePersistedBuckets() {
  const committed = new Map();
  const keyOf = ({ scope, keyHash }) => scope + ':' + keyHash;
  const prisma = {
    $transaction: async (operation) => {
      const staged = new Map(committed);
      const client = {
        authRateLimitBucket: {
          findUnique: async ({ where }) => staged.get(keyOf(where.scope_keyHash)) ?? null,
          upsert: async ({ where, create, update }) => {
            const key = keyOf(where.scope_keyHash);
            const previous = staged.get(key);
            const next = previous ? { ...previous, ...update } : { ...create };
            staged.set(key, next);
            return next;
          },
        },
      };
      const result = await operation(client);
      for (const [key, value] of staged) committed.set(key, value);
      return result;
    },
  };
  return { committed, security: new AuthSecurityService(prisma, { get: () => undefined }, {}) };
}

for (const scenario of [
  { method: 'assertRefreshAllowed', scope: 'AUTH_REFRESH_IP', limit: 900, first: '203.0.113.10', second: '203.0.113.11' },
  { method: 'assertStepUpAllowed', scope: 'AUTH_STEPUP_USER', limit: 30, first: 'user-one', second: 'user-two' },
]) {
  test(scenario.scope + ' commits the lockout and isolates independent identities', async () => {
    const { committed, security } = makePersistedBuckets();
    for (let i = 0; i < scenario.limit; i += 1) {
      await security[scenario.method](scenario.first);
    }
    await assert.rejects(
      () => security[scenario.method](scenario.first),
      (error) => error?.getStatus?.() === 429,
    );
    const blocked = [...committed.values()].find((row) => row.scope === scenario.scope);
    assert.equal(blocked.count, scenario.limit + 1);
    assert.ok(blocked.blockedUntil.getTime() > Date.now());
    assert.notEqual(blocked.keyHash, scenario.first);
    await assert.rejects(
      () => security[scenario.method](scenario.first),
      (error) => error?.getStatus?.() === 429,
    );
    assert.equal([...committed.values()][0].count, scenario.limit + 1);
    await security[scenario.method](scenario.second);
    const rows = [...committed.values()];
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.count === 1).blockedUntil, null);
    assert.notEqual(rows[0].keyHash, rows[1].keyHash);
  });
}
