// DSH 0.3 authenticates before routing. Only an owner may manage local workspaces.
export function workspaceRequestRejection(connection, req, peer) {
  if (peer !== undefined) return peer?.principal?.kind === 'owner' ? undefined : 403;
  // DSH 0.2 passes no peer and requires an explicit check on every request.
  if (typeof connection.requestRejection === 'function') return connection.requestRejection(req);
  return 403;
}
