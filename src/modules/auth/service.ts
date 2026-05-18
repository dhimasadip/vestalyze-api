import argon2 from 'argon2';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../../db/client.js';
import { users, type User } from '../../db/schema/users.js';
import { refreshTokens } from '../../db/schema/refresh-tokens.js';
import { emailVerifications } from '../../db/schema/email-verifications.js';
import { passwordResets } from '../../db/schema/password-resets.js';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  sha256,
} from '../../services/crypto.js';
import { signAccessToken } from '../../services/jwt.js';
import { buildOtpAuthUri, generateTotpSecret, verifyTotp } from '../../services/totp.js';
import { email as emailService } from '../../services/email/index.js';
import { recordAudit } from '../../services/audit.js';
import { env } from '../../config/env.js';
import { errors } from './errors.js';

const ARGON2_OPTS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 64 * 1024,
  timeCost: 3,
  parallelism: 1,
};

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export interface SessionContext {
  ip?: string | null;
  userAgent?: string | null;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function publicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    plan: user.plan,
    preferredTicker: user.preferredTicker,
    emailVerified: user.emailVerifiedAt !== null,
    mfaEnabled: user.mfaEnabled,
    createdAt: user.createdAt.toISOString(),
  };
}

export type PublicUser = ReturnType<typeof publicUser>;

async function issueSession(
  user: User,
  familyId: string,
  ctx: SessionContext,
): Promise<SessionTokens> {
  const accessToken = await signAccessToken({
    userId: user.id,
    plan: user.plan,
    mfa: user.mfaEnabled,
  });
  const refreshToken = generateOpaqueToken(32);
  const refreshExpiresAt = new Date(Date.now() + REFRESH_TTL_MS);

  await db.insert(refreshTokens).values({
    userId: user.id,
    tokenHash: sha256(refreshToken),
    familyId,
    expiresAt: refreshExpiresAt,
    userAgent: ctx.userAgent ?? null,
    ip: ctx.ip ?? null,
  });

  return { accessToken, refreshToken, refreshExpiresAt };
}

async function sendEmailVerification(user: User): Promise<void> {
  const token = generateOpaqueToken(32);
  await db.insert(emailVerifications).values({
    userId: user.id,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
  });
  await emailService.send({
    to: user.email,
    subject: 'Verifikasi email Vestalyze kamu',
    text: `Halo ${user.fullName},\n\nKlik tautan berikut untuk verifikasi email:\n${env.FRONTEND_BASE_URL}/verify-email?token=${token}\n\nTautan berlaku 24 jam.`,
  });
}

export async function register(
  input: { email: string; password: string; fullName: string },
  ctx: SessionContext,
): Promise<{ user: PublicUser; tokens: SessionTokens }> {
  const email = normalizeEmail(input.email);
  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) throw errors.emailTaken();

  const passwordHash = await argon2.hash(input.password, ARGON2_OPTS);
  const inserted = await db
    .insert(users)
    .values({ email, passwordHash, fullName: input.fullName })
    .returning();
  const user = inserted[0];
  if (!user) throw new Error('Failed to create user');

  const tokens = await issueSession(user, randomUUID(), ctx);
  await sendEmailVerification(user);
  await recordAudit({
    userId: user.id,
    actorIp: ctx.ip,
    action: 'auth.register',
    resourceType: 'user',
    resourceId: user.id,
  });

  return { user: publicUser(user), tokens };
}

export async function login(
  input: { email: string; password: string; totp?: string },
  ctx: SessionContext,
): Promise<{ user: PublicUser; tokens: SessionTokens }> {
  const email = normalizeEmail(input.email);
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user || !user.passwordHash || user.deletedAt) {
    await recordAudit({ actorIp: ctx.ip, action: 'auth.login.failed', resourceType: 'user' });
    throw errors.invalidCredentials();
  }

  const ok = await argon2.verify(user.passwordHash, input.password);
  if (!ok) {
    await recordAudit({
      userId: user.id,
      actorIp: ctx.ip,
      action: 'auth.login.failed',
      resourceType: 'user',
      resourceId: user.id,
    });
    throw errors.invalidCredentials();
  }

  if (user.mfaEnabled) {
    if (!input.totp) throw errors.mfaRequired();
    if (!user.mfaSecretEncrypted) throw errors.mfaSetupMissing();
    const secret = decryptSecret(user.mfaSecretEncrypted);
    if (!verifyTotp(input.totp, secret)) throw errors.mfaInvalid();
  }

  const tokens = await issueSession(user, randomUUID(), ctx);
  await recordAudit({
    userId: user.id,
    actorIp: ctx.ip,
    action: 'auth.login',
    resourceType: 'user',
    resourceId: user.id,
  });
  return { user: publicUser(user), tokens };
}

export async function refresh(
  refreshTokenValue: string,
  ctx: SessionContext,
): Promise<SessionTokens> {
  const tokenHash = sha256(refreshTokenValue);
  const rows = await db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, tokenHash))
    .limit(1);
  const record = rows[0];
  if (!record) throw errors.refreshInvalid();

  if (record.revokedAt) {
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, record.familyId), isNull(refreshTokens.revokedAt)));
    await recordAudit({
      userId: record.userId,
      actorIp: ctx.ip,
      action: 'auth.refresh.reused',
      resourceType: 'refresh_token_family',
      resourceId: record.familyId,
    });
    throw errors.refreshReused();
  }

  if (record.expiresAt.getTime() < Date.now()) throw errors.refreshExpired();

  const userRows = await db.select().from(users).where(eq(users.id, record.userId)).limit(1);
  const user = userRows[0];
  if (!user || user.deletedAt) throw errors.refreshInvalid();

  const newRefreshToken = generateOpaqueToken(32);
  const newHash = sha256(newRefreshToken);
  const newExpiresAt = new Date(Date.now() + REFRESH_TTL_MS);

  const insertedRows = await db
    .insert(refreshTokens)
    .values({
      userId: user.id,
      tokenHash: newHash,
      familyId: record.familyId,
      expiresAt: newExpiresAt,
      userAgent: ctx.userAgent ?? null,
      ip: ctx.ip ?? null,
    })
    .returning({ id: refreshTokens.id });
  const insertedId = insertedRows[0]?.id;

  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date(), replacedBy: insertedId ?? null })
    .where(eq(refreshTokens.id, record.id));

  const accessToken = await signAccessToken({
    userId: user.id,
    plan: user.plan,
    mfa: user.mfaEnabled,
  });

  return { accessToken, refreshToken: newRefreshToken, refreshExpiresAt: newExpiresAt };
}

export async function logout(refreshTokenValue: string, ctx: SessionContext): Promise<void> {
  const tokenHash = sha256(refreshTokenValue);
  const rows = await db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, tokenHash))
    .limit(1);
  const record = rows[0];
  if (!record) return;
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.familyId, record.familyId), isNull(refreshTokens.revokedAt)));
  await recordAudit({
    userId: record.userId,
    actorIp: ctx.ip,
    action: 'auth.logout',
    resourceType: 'refresh_token_family',
    resourceId: record.familyId,
  });
}

export async function getMe(userId: string): Promise<PublicUser> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = rows[0];
  if (!user || user.deletedAt) throw errors.userNotFound();
  return publicUser(user);
}

export async function requestPasswordReset(emailInput: string, ctx: SessionContext): Promise<void> {
  const email = normalizeEmail(emailInput);
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user || user.deletedAt) {
    return;
  }
  const token = generateOpaqueToken(32);
  await db.insert(passwordResets).values({
    userId: user.id,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
  });
  await emailService.send({
    to: user.email,
    subject: 'Reset password Vestalyze',
    text: `Klik tautan berikut untuk reset password (berlaku 1 jam):\n${env.FRONTEND_BASE_URL}/reset-password?token=${token}`,
  });
  await recordAudit({
    userId: user.id,
    actorIp: ctx.ip,
    action: 'auth.password.reset.requested',
    resourceType: 'user',
    resourceId: user.id,
  });
}

export async function resetPassword(
  input: { token: string; newPassword: string },
  ctx: SessionContext,
): Promise<void> {
  const tokenHash = sha256(input.token);
  const rows = await db
    .select()
    .from(passwordResets)
    .where(eq(passwordResets.tokenHash, tokenHash))
    .limit(1);
  const record = rows[0];
  if (!record) throw errors.tokenInvalid();
  if (record.consumedAt) throw errors.tokenInvalid();
  if (record.expiresAt.getTime() < Date.now()) throw errors.tokenExpired();

  const passwordHash = await argon2.hash(input.newPassword, ARGON2_OPTS);
  await db
    .update(users)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(users.id, record.userId));
  await db
    .update(passwordResets)
    .set({ consumedAt: new Date() })
    .where(eq(passwordResets.id, record.id));

  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.userId, record.userId), isNull(refreshTokens.revokedAt)));

  await recordAudit({
    userId: record.userId,
    actorIp: ctx.ip,
    action: 'auth.password.reset',
    resourceType: 'user',
    resourceId: record.userId,
  });
}

export async function verifyEmail(token: string, ctx: SessionContext): Promise<void> {
  const tokenHash = sha256(token);
  const rows = await db
    .select()
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, tokenHash))
    .limit(1);
  const record = rows[0];
  if (!record) throw errors.tokenInvalid();
  if (record.consumedAt) throw errors.emailAlreadyVerified();
  if (record.expiresAt.getTime() < Date.now()) throw errors.tokenExpired();

  await db
    .update(users)
    .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, record.userId));
  await db
    .update(emailVerifications)
    .set({ consumedAt: new Date() })
    .where(eq(emailVerifications.id, record.id));

  await recordAudit({
    userId: record.userId,
    actorIp: ctx.ip,
    action: 'auth.email.verified',
    resourceType: 'user',
    resourceId: record.userId,
  });
}

export async function setupMfa(userId: string): Promise<{ secret: string; otpauthUri: string }> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = rows[0];
  if (!user || user.deletedAt) throw errors.userNotFound();
  if (user.mfaEnabled) throw errors.mfaAlreadyEnabled();

  const secret = generateTotpSecret();
  const encrypted = encryptSecret(secret);
  await db
    .update(users)
    .set({ mfaSecretEncrypted: encrypted, updatedAt: new Date() })
    .where(eq(users.id, user.id));

  const otpauthUri = buildOtpAuthUri({
    secret,
    account: user.email,
    issuer: 'Vestalyze',
  });

  return { secret, otpauthUri };
}

export async function verifyMfa(userId: string, totp: string, ctx: SessionContext): Promise<void> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = rows[0];
  if (!user || user.deletedAt) throw errors.userNotFound();
  if (!user.mfaSecretEncrypted) throw errors.mfaSetupMissing();

  const secret = decryptSecret(user.mfaSecretEncrypted);
  if (!verifyTotp(totp, secret)) throw errors.mfaInvalid();

  if (!user.mfaEnabled) {
    await db
      .update(users)
      .set({ mfaEnabled: true, updatedAt: new Date() })
      .where(eq(users.id, user.id));
    await recordAudit({
      userId: user.id,
      actorIp: ctx.ip,
      action: 'auth.mfa.enabled',
      resourceType: 'user',
      resourceId: user.id,
    });
  }
}

export async function disableMfa(userId: string, totp: string, ctx: SessionContext): Promise<void> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = rows[0];
  if (!user || user.deletedAt) throw errors.userNotFound();
  if (!user.mfaEnabled || !user.mfaSecretEncrypted) throw errors.mfaNotEnabled();

  const secret = decryptSecret(user.mfaSecretEncrypted);
  if (!verifyTotp(totp, secret)) throw errors.mfaInvalid();

  await db
    .update(users)
    .set({ mfaEnabled: false, mfaSecretEncrypted: null, updatedAt: new Date() })
    .where(eq(users.id, user.id));

  await recordAudit({
    userId: user.id,
    actorIp: ctx.ip,
    action: 'auth.mfa.disabled',
    resourceType: 'user',
    resourceId: user.id,
  });
}
