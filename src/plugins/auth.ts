import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { verifyAccessToken, type AccessTokenClaims } from '../services/jwt.js';
import { COOKIE_SESSION_NAME } from '../config/constants.js';
import { errors } from '../modules/auth/errors.js';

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
    try {
      const claims = await verifyAccessToken(token);
      request.user = claims;
    } catch {
      throw errors.notAuthenticated();
    }
  });
});
