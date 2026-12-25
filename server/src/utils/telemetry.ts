import { getEnv } from '../config/runtime-env.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function getMinLogPriority(): number {
  const raw = (getEnv('LOG_LEVEL') || 'info').trim().toLowerCase() as LogLevel;
  return LOG_PRIORITY[raw] ?? LOG_PRIORITY.info;
}

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceparent: string;
}

export interface LatencySummary {
  sampleCount: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Parses an incoming W3C `traceparent` header or starts a new trace context.
 */
export function parseOrCreateTraceContext(header?: string | null): TraceContext {
  const spanId = randomHex(8);
  if (header) {
    const match = header.trim().match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i);
    if (match && !/^0+$/.test(match[1]) && !/^0+$/.test(match[2])) {
      const traceId = match[1].toLowerCase();
      const parentSpanId = match[2].toLowerCase();
      return {
        traceId,
        spanId,
        parentSpanId,
        traceparent: `00-${traceId}-${spanId}-01`,
      };
    }
  }
  const traceId = randomHex(16);
  return {
    traceId,
    spanId,
    traceparent: `00-${traceId}-${spanId}-01`,
  };
}

/**
 * Emits single-line JSON structured logs (redacting nothing unredacted—caller passes safe metadata only).
 */
export function logStructured(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  if (LOG_PRIORITY[level] < getMinLogPriority()) return;
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    service: 'bankiq-api',
    env: getEnv('NODE_ENV') || 'development',
    event,
    ...fields,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

/**
 * Non-blocking OpenTelemetry OTLP/HTTP JSON span exporter when `OTEL_EXPORTER_OTLP_ENDPOINT` is configured.
 */
export async function exportOtlpSpan(params: {
  trace: TraceContext;
  name: string;
  startTimeMs: number;
  endTimeMs: number;
  statusCode: number;
  attributes?: Record<string, string | number | boolean>;
}): Promise<void> {
  const baseEndpoint = getEnv('OTEL_EXPORTER_OTLP_ENDPOINT')?.trim().replace(/\/+$/, '');
  if (!baseEndpoint) return;

  const url = baseEndpoint.endsWith('/v1/traces') ? baseEndpoint : `${baseEndpoint}/v1/traces`;
  const startNano = `${Math.floor(params.startTimeMs)}000000`;
  const endNano = `${Math.floor(params.endTimeMs)}000000`;
  const attrs = Object.entries(params.attributes || {}).map(([key, val]) => ({
    key,
    value:
      typeof val === 'number'
        ? Number.isInteger(val)
          ? { intValue: String(val) }
          : { doubleValue: val }
        : typeof val === 'boolean'
        ? { boolValue: val }
        : { stringValue: String(val) },
  }));

  const body = {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: 'service.name', value: { stringValue: 'bankiq-api' } }],
        },
        scopeSpans: [
          {
            scope: { name: 'bankiq-http-tracer', version: '1.0.0' },
            spans: [
              {
                traceId: params.trace.traceId,
                spanId: params.trace.spanId,
                parentSpanId: params.trace.parentSpanId || undefined,
                name: params.name,
                kind: 2, // SERVER
                startTimeUnixNano: startNano,
                endTimeUnixNano: endNano,
                attributes: attrs,
                status: {
                  code: params.statusCode >= 500 ? 2 : 1,
                },
              },
            ],
          },
        ],
      },
    ],
  };

  try {
    const authHeader = getEnv('OTEL_EXPORTER_OTLP_HEADERS')?.trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authHeader && authHeader.includes('=')) {
      const idx = authHeader.indexOf('=');
      headers[authHeader.slice(0, idx).trim()] = authHeader.slice(idx + 1).trim();
    }
    await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    // Tracing export must never disrupt request handling
  }
}

/**
 * Fixed-capacity rolling latency tracker for real-time P50/P95/P99 latency SLA visibility.
 */
export class LatencyTracker {
  private readonly capacity: number;
  private readonly samples: number[] = [];
  private cursor = 0;

  constructor(capacity = 1000) {
    this.capacity = Math.max(10, capacity);
  }

  record(durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const rounded = Math.round(durationMs * 100) / 100;
    if (this.samples.length < this.capacity) {
      this.samples.push(rounded);
    } else {
      this.samples[this.cursor] = rounded;
      this.cursor = (this.cursor + 1) % this.capacity;
    }
  }

  getSummary(): LatencySummary {
    const count = this.samples.length;
    if (count === 0) {
      return { sampleCount: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    const total = sorted.reduce((acc, v) => acc + v, 0);
    const pct = (p: number) => sorted[Math.min(count - 1, Math.max(0, Math.ceil(p * count) - 1))];
    return {
      sampleCount: count,
      avgMs: Math.round((total / count) * 100) / 100,
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      p99Ms: pct(0.99),
      maxMs: sorted[count - 1],
    };
  }

  reset(): void {
    this.samples.length = 0;
    this.cursor = 0;
  }
}

export const httpLatencyTracker = new LatencyTracker(1000);
