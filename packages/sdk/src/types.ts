export interface TrackEvent {
  event_name: string;
  event_id?: string;
  distinct_id?: string;
  user_id?: string | null;
  page?: string | null; // defaults to the current path
  html_element?: string | null;
  properties?: Record<string, unknown>;
  device_properties?: Record<string, unknown>;
  client_timestamp?: string;
}

export interface EventPayload extends TrackEvent {
  event_id: string;
  site_id: string;
  session_id: string;
  sdk_version: string;
}

export interface HonestlyticsConfig {
  url: string;
  write_key: string;
  site_id: string;

  flushInterval?: number;
  maxBatchSize?: number; // the API accepts up to 100
  maxQueueSize?: number;
  retry?: number; // attempts per flush

  debug?: boolean;
  fetch?: typeof fetch;
  onRetry?: (attempt: number) => void;
  // Called when events are dropped (rejected by the API) or kept for later (API
  // unreachable).
  onFailed?: (error: Error) => void;
  onSuccess?: (count: number) => void;
}
