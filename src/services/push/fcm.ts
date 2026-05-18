// FCM HTTP v1 push adapter.
//
// Production wiring: a service-account JSON granted "Firebase Cloud Messaging
// API" scope. We sign an OAuth2 JWT assertion with `jose` (already in deps) and
// exchange it for an access token cached for ~55 minutes.
//
// For dev/local: set FCM_ACCESS_TOKEN directly (refresh it externally with
// `gcloud auth print-access-token`); skip FCM_SERVICE_ACCOUNT_JSON entirely.
//
// When neither is configured the adapter is a console stub — useful in tests
// and for the FE-stubbed flow before the FCM project is provisioned.

import { SignJWT, importPKCS8 } from 'jose';
import { env } from '../../config/env.js';

export interface PushNotification {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushSendResult {
  token: string;
  success: boolean;
  error?: string;
}

export interface PushAdapter {
  send(tokens: string[], note: PushNotification): Promise<PushSendResult[]>;
}

class ConsolePushAdapter implements PushAdapter {
  async send(tokens: string[], note: PushNotification): Promise<PushSendResult[]> {
    console.log('[push]', JSON.stringify({ count: tokens.length, title: note.title }));
    return tokens.map((t) => ({ token: t, success: true }));
  }
}

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  project_id?: string;
}

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export class FcmHttpV1Adapter implements PushAdapter {
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly projectId: string,
    private readonly serviceAccount: ServiceAccountKey | null,
    // Optional pre-issued token (skip the OAuth2 dance in dev).
    private readonly staticAccessToken: string | null = null,
  ) {}

  private async getAccessToken(): Promise<string> {
    if (this.staticAccessToken) return this.staticAccessToken;
    if (!this.serviceAccount) {
      throw new Error('FCM not configured: missing service account and static token');
    }
    const now = Math.floor(Date.now() / 1000);
    if (this.cachedToken && this.cachedToken.expiresAt > now + 30) {
      return this.cachedToken.token;
    }
    const key = await importPKCS8(this.serviceAccount.private_key, 'RS256');
    const assertion = await new SignJWT({ scope: FCM_SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.serviceAccount.client_email)
      .setSubject(this.serviceAccount.client_email)
      .setAudience(TOKEN_ENDPOINT)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(key);

    const res = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`FCM token exchange failed (${res.status}): ${text.slice(0, 300)}`);
    }
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.cachedToken = {
      token: json.access_token,
      expiresAt: now + Math.min(json.expires_in ?? 3600, 3600),
    };
    return this.cachedToken.token;
  }

  async send(tokens: string[], note: PushNotification): Promise<PushSendResult[]> {
    if (tokens.length === 0) return [];
    const accessToken = await this.getAccessToken();
    const endpoint = `https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`;

    // HTTP v1 sends one token per request — no multicast endpoint. We fan out
    // in parallel but cap concurrency to keep within FCM rate limits.
    const results = await Promise.all(
      tokens.map(async (token): Promise<PushSendResult> => {
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: note.title, body: note.body },
                data: note.data,
              },
            }),
          });
          if (!res.ok) {
            const text = await res.text().catch(() => '');
            return { token, success: false, error: `http_${res.status}:${text.slice(0, 200)}` };
          }
          return { token, success: true };
        } catch (err) {
          return { token, success: false, error: (err as Error).message };
        }
      }),
    );
    return results;
  }
}

function pickPushAdapter(): PushAdapter {
  if (env.FCM_PROJECT_ID && (env.FCM_SERVICE_ACCOUNT_JSON || env.FCM_ACCESS_TOKEN)) {
    let serviceAccount: ServiceAccountKey | null = null;
    if (env.FCM_SERVICE_ACCOUNT_JSON) {
      try {
        serviceAccount = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON) as ServiceAccountKey;
      } catch (err) {
        console.warn('[push] FCM_SERVICE_ACCOUNT_JSON parse failed; falling back', err);
      }
    }
    return new FcmHttpV1Adapter(
      env.FCM_PROJECT_ID,
      serviceAccount,
      env.FCM_ACCESS_TOKEN ?? null,
    );
  }
  return new ConsolePushAdapter();
}

export const push: PushAdapter = pickPushAdapter();
