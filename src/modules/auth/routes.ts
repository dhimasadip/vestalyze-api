import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { COOKIE_SESSION_NAME } from '../../config/constants.js';
import { ACCESS_TOKEN_TTL_SECONDS } from '../../services/jwt.js';
import {
  disableMfa,
  getMe,
  login,
  logout,
  refresh,
  register,
  requestPasswordReset,
  resetPassword,
  setupMfa,
  verifyEmail,
  verifyMfa,
  type SessionContext,
  type SessionTokens,
} from './service.js';
import { AuthError } from './errors.js';

const REFRESH_COOKIE = 'vestalyze_refresh';

function ctxFrom(request: FastifyRequest): SessionContext {
  return {
    ip: request.ip,
    userAgent:
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null,
  };
}

function setSessionCookies(reply: FastifyReply, tokens: SessionTokens) {
  const baseOpts = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/',
    domain: env.COOKIE_DOMAIN,
  };
  reply.setCookie(COOKIE_SESSION_NAME, tokens.accessToken, {
    ...baseOpts,
    maxAge: ACCESS_TOKEN_TTL_SECONDS,
  });
  reply.setCookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...baseOpts,
    expires: tokens.refreshExpiresAt,
  });
}

function clearSessionCookies(reply: FastifyReply) {
  const baseOpts = { path: '/', domain: env.COOKIE_DOMAIN };
  reply.clearCookie(COOKIE_SESSION_NAME, baseOpts);
  reply.clearCookie(REFRESH_COOKIE, baseOpts);
}

const TokensSchema = Type.Object({
  accessToken: Type.String(),
  expiresIn: Type.Integer(),
});

const PublicUserSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  email: Type.String(),
  fullName: Type.String(),
  plan: Type.Union([Type.Literal('free'), Type.Literal('pro'), Type.Literal('enterprise')]),
  preferredTicker: Type.Union([Type.String(), Type.Null()]),
  emailVerified: Type.Boolean(),
  mfaEnabled: Type.Boolean(),
  createdAt: Type.String({ format: 'date-time' }),
});

function tokenView(tokens: SessionTokens) {
  return { accessToken: tokens.accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

export const authRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post(
    '/auth/register',
    {
      schema: {
        tags: ['auth'],
        body: Type.Object({
          email: Type.String({ format: 'email' }),
          password: Type.String({ minLength: 8, maxLength: 128 }),
          fullName: Type.String({ minLength: 1, maxLength: 120 }),
        }),
        response: {
          201: Type.Object({
            data: Type.Object({ user: PublicUserSchema, tokens: TokensSchema }),
          }),
        },
      },
    },
    async (request, reply) => {
      const { user, tokens } = await register(request.body, ctxFrom(request));
      setSessionCookies(reply, tokens);
      return reply.code(201).send({ data: { user, tokens: tokenView(tokens) } });
    },
  );

  app.post(
    '/auth/login',
    {
      schema: {
        tags: ['auth'],
        body: Type.Object({
          email: Type.String({ format: 'email' }),
          password: Type.String({ minLength: 1 }),
          totp: Type.Optional(Type.String({ minLength: 6, maxLength: 8 })),
        }),
      },
    },
    async (request, reply) => {
      const { user, tokens } = await login(request.body, ctxFrom(request));
      setSessionCookies(reply, tokens);
      return reply.send({ data: { user, tokens: tokenView(tokens) } });
    },
  );

  app.post(
    '/auth/refresh',
    {
      schema: {
        tags: ['auth'],
        body: Type.Optional(Type.Object({ refreshToken: Type.Optional(Type.String()) })),
      },
    },
    async (request, reply) => {
      const body = (request.body ?? {}) as { refreshToken?: string };
      const refreshToken = body.refreshToken ?? request.cookies?.[REFRESH_COOKIE];
      if (!refreshToken) {
        throw new AuthError('REFRESH_INVALID', 'Refresh token tidak ditemukan', 401);
      }
      const tokens = await refresh(refreshToken, ctxFrom(request));
      setSessionCookies(reply, tokens);
      return reply.send({ data: { tokens: tokenView(tokens) } });
    },
  );

  app.post(
    '/auth/logout',
    {
      schema: { tags: ['auth'] },
    },
    async (request, reply) => {
      const body = (request.body ?? {}) as { refreshToken?: string };
      const refreshToken = body.refreshToken ?? request.cookies?.[REFRESH_COOKIE];
      if (refreshToken) await logout(refreshToken, ctxFrom(request));
      clearSessionCookies(reply);
      return reply.code(204).send();
    },
  );

  app.get(
    '/auth/me',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['auth'],
        response: {
          200: Type.Object({ data: PublicUserSchema }),
        },
      },
    },
    async (request) => {
      const claims = request.user!;
      const user = await getMe(claims.sub);
      return { data: user };
    },
  );

  app.post(
    '/auth/email/verify',
    {
      schema: {
        tags: ['auth'],
        body: Type.Object({ token: Type.String({ minLength: 10 }) }),
      },
    },
    async (request, reply) => {
      await verifyEmail(request.body.token, ctxFrom(request));
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/password/forgot',
    {
      schema: {
        tags: ['auth'],
        body: Type.Object({ email: Type.String({ format: 'email' }) }),
      },
    },
    async (request, reply) => {
      await requestPasswordReset(request.body.email, ctxFrom(request));
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/password/reset',
    {
      schema: {
        tags: ['auth'],
        body: Type.Object({
          token: Type.String({ minLength: 10 }),
          newPassword: Type.String({ minLength: 8, maxLength: 128 }),
        }),
      },
    },
    async (request, reply) => {
      await resetPassword(request.body, ctxFrom(request));
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/mfa/setup',
    {
      onRequest: [app.authenticate],
      schema: { tags: ['auth'] },
    },
    async (request) => {
      const claims = request.user!;
      const result = await setupMfa(claims.sub);
      return { data: result };
    },
  );

  app.post(
    '/auth/mfa/verify',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['auth'],
        body: Type.Object({ totp: Type.String({ minLength: 6, maxLength: 8 }) }),
      },
    },
    async (request, reply) => {
      const claims = request.user!;
      await verifyMfa(claims.sub, request.body.totp, ctxFrom(request));
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/mfa/disable',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['auth'],
        body: Type.Object({ totp: Type.String({ minLength: 6, maxLength: 8 }) }),
      },
    },
    async (request, reply) => {
      const claims = request.user!;
      await disableMfa(claims.sub, request.body.totp, ctxFrom(request));
      return reply.code(204).send();
    },
  );

  for (const provider of ['google', 'apple'] as const) {
    app.post(`/auth/oauth/${provider}`, { schema: { tags: ['auth'] } }, async () => {
      throw new AuthError(
        'OAUTH_NOT_IMPLEMENTED',
        `OAuth ${provider} belum diimplementasikan (TODO: Phase 1 follow-up)`,
        501,
      );
    });
  }
};
