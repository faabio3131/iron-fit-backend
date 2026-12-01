import { test } from 'node:test';
import assert from 'node:assert/strict';
import runtimeEnvironment from '../dist/src/config/runtime-environment.js';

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
