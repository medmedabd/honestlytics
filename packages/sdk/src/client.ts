import { SafeStorage, currentPage, getDeviceProperties, uuid } from './browser';
import type { EventPayload, HonestlyticsConfig, TrackEvent } from './types';

const SDK_VERSION = '0.1.0';
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_API_BATCH = 100;
// Browsers cap the bytes in flight for beacons and keepalive requests at 64 KiB.
const MAX_BEACON_BYTES = 60_000;

const byteLength = (s: string) => new TextEncoder().encode(s).length;
const errorOf = (err: unknown) => (err instanceof Error ? err : new Error(String(err)));

// The API refused these events. Sending them again cannot help.
class RejectedError extends Error {
  constructor(readonly status: number) {
    super(`client error ${status}`);
  }
}

export class Honestlytics {
  private readonly url: string;
  private readonly config: HonestlyticsConfig;
  private readonly flushInterval: number;
  private readonly maxBatchSize: number;
  private readonly maxQueueSize: number;
  private readonly retry: number;
  private readonly fetchFn: typeof fetch;

  private readonly local = new SafeStorage(() => localStorage);
  private readonly session = new SafeStorage(() => sessionStorage);
  private readonly distinctId: string;

  private queue: EventPayload[] = [];
  private flushing: Promise<void> | null = null;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(config: HonestlyticsConfig) {
    if (!config.write_key || !config.site_id) throw new Error('write_key and site_id are required');
    const fetchFn = config.fetch ?? globalThis.fetch;
    if (!fetchFn) throw new Error('fetch is not available');

    this.config = config;
    this.url = config.url.replace(/\/$/, '');
    this.flushInterval = config.flushInterval ?? 5000;
    this.maxBatchSize = Math.min(Math.max(config.maxBatchSize ?? 20, 1), MAX_API_BATCH);
    this.maxQueueSize = config.maxQueueSize ?? 1000;
    this.retry = Math.max(config.retry ?? 3, 1);
    this.fetchFn = fetchFn.bind(globalThis);
    this.distinctId = this.loadDistinctId();

    this.timer = setInterval(() => void this.flush(), this.flushInterval);
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.flushWithBeacon);
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  // -------------------
  // Public API
  // -------------------

  track(event: TrackEvent): void {
    this.queue.push({
      ...event,
      event_id: event.event_id ?? uuid(),
      site_id: this.config.site_id,
      session_id: this.touchSession(),
      distinct_id: event.distinct_id ?? this.distinctId,
      sdk_version: SDK_VERSION,
      client_timestamp: event.client_timestamp ?? new Date().toISOString(),
      page: event.page === undefined ? currentPage() : event.page,
      html_element: event.html_element ?? null,
      device_properties: event.device_properties ?? getDeviceProperties(),
      properties: event.properties ?? {},
    });
    this.trimQueue();

    if (this.queue.length >= this.maxBatchSize) void this.flush();
  }

  // Sends everything queued. Never rejects: failures are reported to onFailed.
  flush(): Promise<void> {
    this.flushing ??= this.sendAll().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  async shutdown(): Promise<void> {
    clearInterval(this.timer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.flushWithBeacon);
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    await this.flush();
  }

  get queueSize(): number {
    return this.queue.length;
  }

  // -------------------
  // Sending
  // -------------------

  private async sendAll(): Promise<void> {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.maxBatchSize);
      try {
        await this.sendBatch(batch);
      } catch (err) {
        // The API is unreachable: keep the events and try again next interval.
        this.queue.unshift(...batch);
        this.trimQueue();
        this.fail(errorOf(err));
        return;
      }
    }
  }

  // Throws only when the API is unreachable. A rejected batch is halved until the
  // bad event is alone, so one bad event can't take others down or block the queue.
  private async sendBatch(batch: EventPayload[]): Promise<void> {
    try {
      await this.sendWithRetry(batch);
      this.config.onSuccess?.(batch.length);
    } catch (err) {
      if (!(err instanceof RejectedError)) throw err;
      const splittable = err.status === 400 || err.status === 413;
      if (batch.length === 1 || !splittable) {
        this.fail(err);
        return;
      }
      const middle = Math.ceil(batch.length / 2);
      await this.sendBatch(batch.slice(0, middle));
      await this.sendBatch(batch.slice(middle));
    }
  }

  private async sendWithRetry(batch: EventPayload[]): Promise<void> {
    const body = JSON.stringify(batch);
    for (let attempt = 1; ; attempt++) {
      let error: Error;
      try {
        const res = await this.fetchFn(`${this.url}/event/batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-write-key': this.config.write_key },
          body,
          // Lets the request finish if the page closes meanwhile.
          keepalive: byteLength(body) <= MAX_BEACON_BYTES,
        });
        if (res.ok) return;
        const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
        error = retryable ? new Error(`server error ${res.status}`) : new RejectedError(res.status);
      } catch (err) {
        error = errorOf(err);
      }
      if (error instanceof RejectedError || attempt >= this.retry) throw error;
      this.config.onRetry?.(attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** (attempt - 1), 10_000)));
    }
  }

  private fail(error: Error): void {
    if (this.config.debug) console.error('[Honestlytics]', error.message);
    this.config.onFailed?.(error);
  }

  private trimQueue(): void {
    const excess = this.queue.length - this.maxQueueSize;
    if (excess > 0) this.queue.splice(0, excess); // drop the oldest
  }

  // -------------------
  // Page close
  // -------------------

  private readonly onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') this.flushWithBeacon();
  };

  // A page being closed can't wait for a CORS preflight, so the beacon is sent as
  // text/plain, which doesn't need one. The API parses it as JSON.
  private readonly flushWithBeacon = () => {
    while (this.queue.length > 0) {
      let count = 0;
      let bytes = 2;
      while (count < Math.min(this.queue.length, MAX_API_BATCH)) {
        const size = byteLength(JSON.stringify(this.queue[count])) + 1;
        if (count > 0 && bytes + size > MAX_BEACON_BYTES) break;
        bytes += size;
        count++;
      }
      const body = new Blob([JSON.stringify(this.queue.slice(0, count))], { type: 'text/plain' });
      // false: the browser's budget is used up. Keep the rest, the page may live on.
      const key = encodeURIComponent(this.config.write_key); // beacons have no headers
      if (!navigator.sendBeacon(`${this.url}/event/batch?write_key=${key}`, body)) return;
      this.queue.splice(0, count);
    }
  };

  // -------------------
  // Identity
  // -------------------

  private loadDistinctId(): string {
    const existing = this.local.get('hnly_distinct_id');
    if (existing) return existing;
    const id = uuid();
    this.local.set('hnly_distinct_id', id);
    return id;
  }

  // Current session id; a new one after 30 minutes without activity.
  private touchSession(): string {
    const now = Date.now();
    const lastActivity = Number(this.session.get('hnly_last_activity') ?? 0);
    let id = this.session.get('hnly_session_id');
    if (!id || now - lastActivity > SESSION_TIMEOUT_MS) {
      id = uuid();
      this.session.set('hnly_session_id', id);
    }
    this.session.set('hnly_last_activity', String(now));
    return id;
  }
}
