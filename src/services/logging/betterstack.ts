// Better Stack log drain — a minimal Pino-compatible writable that buffers
// log lines and flushes via HTTPS POST to the Better Stack ingest endpoint.
//
// Why hand-rolled (no `@logtail/pino` dep):
// - One less transport dep + worker-thread file resolution headache.
// - Pino's stream contract is just `{ write(s: string) }` (or `_write`); a
//   ~50-line buffered POST satisfies it.
// - We can fail open: a 5xx from Better Stack must not block app logging.
//
// Trade-offs:
// - Lines are batched with a 2s/100-line ceiling. A crash inside that window
//   loses the buffered tail. Acceptable for log shipping; the local stdout
//   sink keeps a parallel copy via Pino multistream.
// - Each Pino line arrives as a JSON-stringified object terminated by '\n'.
//   Better Stack accepts NDJSON at /; the bracket-wrap below sends an array
//   per batch so the ingest endpoint sees a single request.

import { env } from '../../config/env.js';

const FLUSH_INTERVAL_MS = 2_000;
const FLUSH_MAX_LINES = 100;
const FLUSH_MAX_BYTES = 256 * 1024;

interface BetterStackStream {
  write(chunk: string): boolean;
  flush(): Promise<void>;
}

function createBetterStackStream(token: string, ingestUrl: string): BetterStackStream {
  const buffer: string[] = [];
  let bufferBytes = 0;
  let flushTimer: NodeJS.Timeout | null = null;
  let inFlight: Promise<void> | null = null;

  async function send(batch: string[]): Promise<void> {
    if (batch.length === 0) return;
    // Each chunk is already a JSON object terminated by '\n'. Drop the
    // trailing newlines, wrap in `[]`, and join with commas to produce a
    // single JSON array body.
    const cleaned = batch.map((line) => line.replace(/\n+$/, '')).filter(Boolean);
    const body = `[${cleaned.join(',')}]`;
    try {
      const res = await fetch(ingestUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body,
      });
      if (!res.ok) {
        console.error(
          `[betterstack] ingest returned ${res.status}; dropping ${batch.length} lines`,
        );
      }
    } catch (err) {
      console.error('[betterstack] ingest failed; dropping batch', err);
    }
  }

  function scheduleFlush(): void {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushNow();
    }, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }

  async function flushNow(): Promise<void> {
    if (buffer.length === 0) return;
    if (inFlight) {
      await inFlight;
      return;
    }
    const batch = buffer.splice(0, buffer.length);
    bufferBytes = 0;
    inFlight = send(batch).finally(() => {
      inFlight = null;
    });
    await inFlight;
  }

  return {
    write(chunk: string): boolean {
      buffer.push(chunk);
      bufferBytes += chunk.length;
      if (buffer.length >= FLUSH_MAX_LINES || bufferBytes >= FLUSH_MAX_BYTES) {
        void flushNow();
      } else {
        scheduleFlush();
      }
      return true;
    },
    async flush(): Promise<void> {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      await flushNow();
    },
  };
}

// Singleton — Pino logger init grabs this once at boot. Null when not
// configured so logger setup short-circuits.
let cached: BetterStackStream | null = null;

export function getBetterStackStream(): BetterStackStream | null {
  if (!env.BETTERSTACK_SOURCE_TOKEN) return null;
  if (!cached) {
    cached = createBetterStackStream(env.BETTERSTACK_SOURCE_TOKEN, env.BETTERSTACK_INGEST_URL);
  }
  return cached;
}

export async function closeBetterStackStream(): Promise<void> {
  if (cached) {
    await cached.flush();
    cached = null;
  }
}
