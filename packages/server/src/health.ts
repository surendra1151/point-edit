// Scoped to the caller's configuration lifetime. No credentials, prompts or responses in snapshots.
type Health = { successes: number; failures: number; streak: number; until: number; lastStatus: number; jsonOnlyUntil: number; noReasoningOff?: boolean; noTemperature?: boolean };
const pools = new WeakMap<object, Map<string, Health>>();

export function healthFor(owner: object, baseUrl: string, model: string) {
  let pool = pools.get(owner);
  if (!pool) pools.set(owner, pool = new Map());
  const key = JSON.stringify([baseUrl, model]);
  let state = pool.get(key);
  if (!state) {
    state = { successes: 0, failures: 0, streak: 0, until: 0, lastStatus: 0, jsonOnlyUntil: 0 };
    pool.set(key, state);
  }
  return state;
}

export function providerHealth(owner: object) {
  return Array.from(pools.get(owner) ?? [], ([key, state]) => ({
    model: JSON.parse(key)[1] as string, successes: state.successes, failures: state.failures,
    lastStatus: state.lastStatus, consecutiveFailures: state.streak, cooldownMs: Math.max(0, state.until - Date.now()),
  }));
}

export function retryDelay(header: string | null) {
  if (!header) return 0;
  const ms = /^\d+(\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

export function recordFailure(h: Health, status: number, minimum: number, base: number) {
  h.failures++;
  h.lastStatus = status;
  h.streak++;
  const delay = Math.min(8000, base * 2 ** Math.min(h.streak - 1, 4)) * (0.75 + Math.random() * 0.5);
  h.until = Math.max(h.until, Date.now() + Math.max(minimum, Math.round(delay)));
}
