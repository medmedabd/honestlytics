import { expect, it } from 'vitest';
import { parseCounterKey } from '../../consumer/src/aggregation/keyParser';

const SITE = '09c0fbf1-9b11-4820-9152-95fc9f122c37';

it.each(['signup', 'cart:add', 'a:b:c', '_', 'with space', 'été', 'x:2026050614'])('keeps the event name intact: %s', (name) => {
  expect(parseCounterKey(`hnly:${SITE}:event:${name}:2026050614`)).toEqual({
    siteId: SITE,
    metric: 'event',
    dimension: name,
    bucketHour: new Date('2026-05-06T14:00:00Z'),
  });
});

it.each([`hnly:${SITE}:uu:20260506`, 'hnly:lock:counters', `hnly:${SITE}:seen_sessions:2026-05-06`, 'hnly:dedup:x'])(
  'ignores keys that are not counters: %s',
  (key) => expect(parseCounterKey(key)).toBeNull(),
);
