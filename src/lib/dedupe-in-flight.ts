export function dedupeInFlight<Key, Value>(
  pending: Map<Key, Promise<unknown>>,
  key: Key,
  load: () => Promise<Value>,
): Promise<Value> {
  const existing = pending.get(key);
  if (existing) return existing as Promise<Value>;

  const request = load().finally(() => {
    if (pending.get(key) === request) pending.delete(key);
  });
  pending.set(key, request);
  return request;
}
