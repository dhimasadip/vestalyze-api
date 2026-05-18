import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import type { UserPlan } from '../db/schema/users.js';

const secret = new TextEncoder().encode(env.JWT_SECRET);
const ISSUER = 'vestalyze-api';
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export interface AccessTokenClaims extends JWTPayload {
  sub: string;
  plan: UserPlan;
  mfa: boolean;
  jti: string;
}

export async function signAccessToken(input: {
  userId: string;
  plan: UserPlan;
  mfa: boolean;
}): Promise<string> {
  return new SignJWT({ plan: input.plan, mfa: input.mfa })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(input.userId)
    .setIssuer(ISSUER)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, secret, { issuer: ISSUER });
  const sub = payload.sub;
  const jti = payload.jti;
  if (!sub || !jti || typeof payload.plan !== 'string' || typeof payload.mfa !== 'boolean') {
    throw new Error('Invalid token payload');
  }
  return { ...payload, sub, jti, plan: payload.plan as UserPlan, mfa: payload.mfa };
}
