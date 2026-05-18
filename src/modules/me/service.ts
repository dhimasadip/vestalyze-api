import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { pushTokens, type PushToken } from '../../db/schema/push-tokens.js';
import { HttpError } from '../../utils/http-error.js';

export interface PushTokenView {
  id: string;
  deviceId: string | null;
  platform: string | null;
  lastSeenAt: string;
  createdAt: string;
}

function view(t: PushToken): PushTokenView {
  return {
    id: t.id,
    deviceId: t.deviceId,
    platform: t.platform,
    lastSeenAt: t.lastSeenAt.toISOString(),
    createdAt: t.createdAt.toISOString(),
  };
}

export async function listPushTokens(userId: string): Promise<PushTokenView[]> {
  const rows = await db
    .select()
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId))
    .orderBy(desc(pushTokens.lastSeenAt));
  return rows.map(view);
}

export interface RegisterPushTokenInput {
  fcmToken: string;
  deviceId?: string;
  platform?: 'web' | 'ios' | 'android';
}

export async function registerPushToken(
  userId: string,
  input: RegisterPushTokenInput,
): Promise<PushTokenView> {
  const fcmToken = input.fcmToken.trim();
  if (!fcmToken) {
    throw HttpError.badRequest('INVALID_FCM_TOKEN', 'fcmToken tidak boleh kosong');
  }

  // Idempotent: UNIQUE(userId, fcmToken) — on conflict we just touch lastSeenAt.
  const inserted = await db
    .insert(pushTokens)
    .values({
      userId,
      fcmToken,
      deviceId: input.deviceId ?? null,
      platform: input.platform ?? null,
    })
    .onConflictDoUpdate({
      target: [pushTokens.userId, pushTokens.fcmToken],
      set: {
        deviceId: input.deviceId ?? null,
        platform: input.platform ?? null,
        lastSeenAt: new Date(),
      },
    })
    .returning();

  const row = inserted[0];
  if (!row) throw new Error('Failed to upsert push token');
  return view(row);
}

export async function deletePushToken(userId: string, tokenId: string): Promise<void> {
  const rows = await db
    .delete(pushTokens)
    .where(and(eq(pushTokens.id, tokenId), eq(pushTokens.userId, userId)))
    .returning({ id: pushTokens.id });
  if (rows.length === 0) throw HttpError.notFound('Push token');
}
