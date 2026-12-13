import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportOrders } from '../src/export.js';

const orders = [{ id: 'A1', date: '2026-01-01' }, { id: 'B1', date: '2026-01-31' }, { id: 'C1', date: '2026-02-01' }];
const request = { from: '2026-01-01', to: '2026-01-31', canExport: true };

test('accepts 31 inclusive days and keeps orders on both endpoints', () => {
  assert.equal(exportOrders(orders, request), 'id,date\nA1,2026-01-01\nB1,2026-01-31\n');
});

test('rejects 32 days, reverse ranges and invalid dates', () => {
  assert.throws(() => exportOrders(orders, { ...request, to: '2026-02-01' }), /范围/);
  assert.throws(() => exportOrders(orders, { ...request, from: '2026-02-01' }), /范围/);
  assert.throws(() => exportOrders(orders, { ...request, to: '2026-02-30' }), /日期无效/);
});

test('returns CSV header for authorized access', () => {
  assert.equal(exportOrders([], { ...request, to: request.from }), 'id,date\n');
});

test('rejects unauthorized access before returning any data', () => {
  assert.throws(() => exportOrders(orders, { ...request, canExport: false }), /权限/);
  assert.throws(() => exportOrders(orders, { ...request, canExport: 'true' }), /权限/);
});
