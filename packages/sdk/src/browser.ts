// Browser APIs that can be missing (Node, plain-HTTP pages) or that throw when
// storage is blocked. Tracking must never break the host page.

export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // randomUUID only exists on HTTPS and localhost.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export class SafeStorage {
  private memory = new Map<string, string>();

  constructor(private getStorage: () => Storage) {}

  get(key: string): string | null {
    try {
      const value = this.getStorage().getItem(key);
      if (value !== null) return value;
    } catch {
      // fall through to memory
    }
    return this.memory.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.memory.set(key, value);
    try {
      this.getStorage().setItem(key, value);
    } catch {
      // kept in memory for this page
    }
  }
}

export const getDeviceProperties = (): Record<string, unknown> => {
  if (typeof window === 'undefined') return {};
  return {
    browser: navigator.userAgent,
    screen: `${screen.width}x${screen.height}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
};

export const currentPage = (): string | null =>
  typeof location === 'undefined' ? null : location.pathname.slice(0, 2048);
