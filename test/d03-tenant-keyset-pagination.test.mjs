import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { tenantPage, pageResult, boundedLegacyRows } = require('../dist/src/common/pagination/tenant-keyset.js');
const { FinancialService } = require('../dist/src/modules/financial/financial.service.js');

test('tenant pagination rejects malformed and cross-scope cursors; stable date/id payload', () => {
  const scope = ['students', 'gym-A', false];
  const page = tenantPage({ limit: '1' }, scope);
  const date = new Date('2026-12-01T00:00:00.000Z');
  const rows = [{ id: 'second', date }, { id: 'first', date }];
  const result = pageResult(rows, page, row => row.date);
  assert.deepEqual(result.items, [rows[0]]);
  assert.deepEqual(tenantPage({ cursor: result.nextCursor }, scope).after, { id: 'second', date });
  assert.throws(() => tenantPage({ cursor: result.nextCursor }, ['students', 'gym-B', false]), /Cursor/);
  assert.throws(() => tenantPage({ cursor: result.nextCursor }, ['students', 'gym-A', true]), /Cursor/);
  for (const limit of ['0','201','1.5','-1','01',' 1','1e2','']) assert.throws(() => tenantPage({ limit }, scope), /Limite/);
  for (const cursor of ['', 'invalid!', 'a'.repeat(513)]) assert.throws(() => tenantPage({ cursor }, scope), /Cursor/);
  assert.equal(pageResult([rows[0]], page, row => row.date).nextCursor, null);
  assert.throws(() => boundedLegacyRows(Array(201).fill({})), e => e.getResponse().code === 'PAGINATION_REQUIRED');
});

test('financial keyset reads remain scoped and do not silently truncate the legacy array', async () => {
  const calls = [];
  const rows = [{ id: 'c2', dueDate: new Date('2026-12-01T00:00:00.000Z') }, { id: 'c1', dueDate: null }];
  const service = new FinancialService({ charge: { findMany: async args => { calls.push(args); return rows; } } });
  const first = await service.findChargesPage('gym-A', { studentId: 'student-A' }, { limit: '1' });
  assert.equal(calls[0].take, 2);
  assert.equal(calls[0].where.gymId, 'gym-A');
  assert.equal(calls[0].where.studentId, 'student-A');
  assert.deepEqual(first.items, [rows[0]]);
  await service.findChargesPage('gym-A', { studentId: 'student-A' }, { limit: '1', cursor: first.nextCursor });
  assert.equal(calls[1].where.gymId, 'gym-A');
  assert.deepEqual(calls[1].where.AND[0].OR[2], { dueDate: null });
  await assert.rejects(service.findChargesPage('gym-B', { studentId: 'student-A' }, { cursor: first.nextCursor }), /Cursor/);
  assert.equal(calls.length, 2);
  assert.deepEqual(await service.findAllCharges('gym-A'), rows);
  assert.equal(calls[2].take, 201);
});
