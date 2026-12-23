export type CounterMetric = 'pageviews' | 'event' | 'sessions';

export interface CounterKey {
  siteId: string;
  metric: CounterMetric;
  dimension: string; // the event name for 'event', '_' for the others
  bucketHour: Date;
}

// hnly:{siteId}:{metric}:{dimension}:{YYYYMMDDHH}
// The event name may itself contain ':', so it is whatever stands between the
// fixed parts.
const COUNTER_KEY = /^hnly:([0-9a-f-]{36}):(pageviews|event|sessions):(.+):(\d{4})(\d{2})(\d{2})(\d{2})$/s;

export function parseCounterKey(key: string): CounterKey | null {
  const match = COUNTER_KEY.exec(key);
  if (!match) return null;
  const [, siteId, metric, dimension, year, month, day, hour] = match as unknown as string[];
  return {
    siteId: siteId!,
    metric: metric as CounterMetric,
    dimension: dimension!,
    bucketHour: new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour))),
  };
}
