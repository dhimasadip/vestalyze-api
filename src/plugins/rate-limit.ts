// Per-IP fixed-window rate limit backed by Redis INCR + EXPIRE.
// Plan §7 / PRD §7 default budgets: 60 req/min unauth, 600 req/min auth.
//
// Window strategy: 60s fixed buckets keyed by floor(now/60000). A burst right
// at a window boundary can briefly exceed the nominal rate by up to 2x — the
// trade-off vs sliding-window is that we keep one INCR per request and no
// per-IP key scans, which matters at the 10k-concurrent target (PRD §7).
//
// The plugin only inspects `Authorization: Bearer …` presence to pick the
// budget, never decodes the JWT. Auth budget is intentionally also applied to
// stale/expired tokens — the cost of a JWT verify failure is bounded by the
// same throttling.

import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../config/env.js';
import { redis } from '../services/redis.js';
import { HttpError } from '../utils/http-error.js';

const WINDOW_MS = 60_000;
const KEY_TTL_SECONDS = 90; // window + cushion for clock drift

function clientIp(request: FastifyRequest): string {
  if (env.RATE_LIMIT_TRUST_PROXY) {
    const xff = request.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length > 0) {
      const first = xff.split(',')[0]?.trim();
      if (first) return first;
    }
  }
  return request.ip;
}

function pickBudget(request: FastifyRequest): { budget: number; bucket: 'auth' | 'unauth' } {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return { budget: env.RATE_LIMIT_AUTH_PER_MIN, bucket: 'auth' };
  }
  return { budget: env.RATE_LIMIT_UNAUTH_PER_MIN, bucket: 'unauth' };
}

// Routes that must never be rate-limited:
//   - /healthz, /readyz   — load balancer probes
//   - /api/v1/webhooks/*  — payment providers expect 2xx without throttling
const EXEMPT_PREFIXES = ['/healthz', '/readyz', '/api/v1/webhooks/'];

function isExempt(url: string): boolean {
  return EXEMPT_PREFIXES.some((p) => url === p || url.startsWith(p));
}

export interface RateLimitCheck {
  limit: number;
  remaining: number;
  resetSeconds: number;
  exceeded: boolean;
}

export async function checkRateLimit(ip: string, budget: number): Promise<RateLimitCheck> {
  const windowStart = Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS;
  const key = `vestalyze:rl:ip:${ip}:${windowStart}`;
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, KEY_TTL_SECONDS);
  }
  const resetSeconds = Math.max(1, Math.ceil((windowStart + WINDOW_MS - Date.now()) / 1000));
  return {
    limit: budget,
    remaining: Math.max(0, budget - count),
    resetSeconds,
    exceeded: count > budget,
  };
}

export default fp(async (app) => {
  if (!env.RATE_LIMIT_ENABLED) {
    app.log.info('rate limit disabled (RATE_LIMIT_ENABLED=false)');
    return;
  }

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (isExempt(request.url)) return;

    const ip = clientIp(request);
    const { budget, bucket } = pickBudget(request);

    let result: RateLimitCheck;
    try {
      result = await checkRateLimit(ip, budget);
    } catch (err) {
      // Fail open: if Redis is down, do not 500 the request. Log + skip.
      request.log.warn({ err }, 'rate-limit redis check failed; allowing request');
      return;
    }

    reply.header('X-RateLimit-Limit', String(result.limit));
    reply.header('X-RateLimit-Remaining', String(result.remaining));
    reply.header('X-RateLimit-Reset', String(result.resetSeconds));

    if (result.exceeded) {
      reply.header('Retry-After', String(result.resetSeconds));
      request.log.info({ ip, bucket, budget, url: request.url }, 'rate limit exceeded');
      throw new HttpError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan, coba lagi nanti.');
    }
  });
});
