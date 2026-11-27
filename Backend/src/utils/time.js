export function nowUtcIso() {
  return new Date().toISOString();
}

export function snapshotAgeSeconds(timestamp, now = new Date()) {
  if (!timestamp) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(timestamp).getTime()) / 1000));
}
