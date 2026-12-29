import { HttpError } from "../errors.js";

const limited = (retryAfter) => new HttpError(429, "Too many attempts. Try again later.", { retryAfter });

// Per-process sliding windows for the single-instance service. Expired metadata
// is removed before admission. Active keys are never evicted to admit new keys.
export function createWindowAdmission({ now = Date.now, capacity = 10_000 } = {}) {
  const buckets = new Map();
  let lastTime = -Infinity;

  return (rules) => {
    const time = (lastTime = Math.max(lastTime, now()));
    for (const [key, bucket] of buckets) {
      if (bucket.expiresAt <= time) buckets.delete(key);
    }
    for (const { key, limit, windowMs } of rules) {
      const previous = buckets.get(key);
      const times = (previous?.times ?? []).filter((attempt) => attempt > time - windowMs);
      if (times.length >= limit) {
        throw limited(Math.max(1, Math.ceil((times[0] + windowMs - time) / 1000)));
      }
      if (!previous && buckets.size >= capacity) throw limited(60);
      buckets.set(key, { times: [...times, time], expiresAt: time + windowMs });
    }
  };
}
