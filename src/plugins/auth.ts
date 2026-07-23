import fp from 'fastify-plugin';
import { eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { verifyAccessToken, type AccessTokenClaims } from '../services/jwt.js';
import { COOKIE_SESSION_NAME } from '../config/constants.js';
import { errors } from '../modules/auth/errors.js';
import { db } from '../db/client.js';
import { users } from '../db/schema/users.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AccessTokenClaims;
  }
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

function extractToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  const cookieToken = request.cookies?.[COOKIE_SESSION_NAME];
  return cookieToken ?? null;
}

export default fp(async (app) => {
  app.decorateRequest('user', undefined);
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    const token = extractToken(request);
    if (!token) throw errors.notAuthenticated();
    let claims: AccessTokenClaims;
    try {
      claims = await verifyAccessToken(token);
    } catch {
      throw errors.notAuthenticated();
    }
    // UU PDP / plan §12: a soft-deleted account must not be usable even with
    // a still-valid access token. The DB lookup is one indexed PK hit;
    // refresh is the slow path that issues new tokens, so this cost is
    // acceptable. Fails open if the lookup throws (DB down) — the 15-min
    // access token TTL bounds the resulting blast radius and refresh tokens
    // for soft-deleted users are revoked at erasure time.
    try {
      const rows = await db
        .select({ deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, claims.sub))
        .limit(1);
      const row = rows[0];
      if (row && row.deletedAt) {
        throw errors.notAuthenticated();
      }
    } catch (err) {
      // Re-throw an intentional NOT_AUTHENTICATED. Otherwise treat the DB
      // failure as transient and let the request proceed.
      const known = err as { code?: string };
      if (known.code === 'NOT_AUTHENTICATED') throw err;
      request.log.warn({ err }, 'auth: deletedAt lookup failed; allowing request');
    }
    request.user = claims;
  });
});
