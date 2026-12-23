import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceRequestRejection } from '../lib/access.js';

test('DSH 0.3 requires an owner peer for workspace access', () => {
  const owner = { principal: { kind: 'owner' } };
  assert.equal(workspaceRequestRejection({}, {}, owner), undefined);
  for (const peer of [undefined, null, {}, { principal: { kind: 'guest' } }]) {
    assert.equal(workspaceRequestRejection({}, {}, peer), 403);
  }
});

test('DSH 0.2 delegates each request to Connection and preserves its rejection status', () => {
  const accepted = {};
  const connection = { requestRejection: req => req === accepted ? undefined : 401 };
  assert.equal(workspaceRequestRejection(connection, accepted), undefined);
  assert.equal(workspaceRequestRejection(connection, {}), 401);
  assert.equal(workspaceRequestRejection(connection, accepted, { principal: { kind: 'guest' } }), 403);
});
