// All aggregation buckets are UTC. Never use server-local time here.
const HOUR_MS = 3_600_000;

export function utcDay(daysAgo = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10); // yyyy-MM-dd
}

export const currentHour = (): Date => new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS);

export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 24 * HOUR_MS) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}
