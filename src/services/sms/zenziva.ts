// Zenziva SMS adapter — Indonesian provider used for Enterprise-only alerts
// (plan §3.3, PRD F-22 tier limits).
//
// Phone format: E.164 with +62 country code (Indonesia). The adapter strips
// the leading +, since the Zenziva v3 API expects bare digits (e.g., 6281...).
// Anything that doesn't normalize to a +62 number is rejected loudly — better
// to fail than to silently send to the wrong country.

import { env } from '../../config/env.js';

export interface SmsMessage {
  to: string; // E.164, must start with +62
  text: string;
}

export interface SmsAdapter {
  send(msg: SmsMessage): Promise<void>;
}

class ConsoleSmsAdapter implements SmsAdapter {
  async send(msg: SmsMessage): Promise<void> {
    console.log('[sms]', JSON.stringify({ to: msg.to, text: msg.text }));
  }
}

const ZENZIVA_ENDPOINT = 'https://console.zenziva.net/reguler/api/sendsms/';

export class ZenzivaSmsAdapter implements SmsAdapter {
  constructor(
    private readonly userkey: string,
    private readonly passkey: string,
    private readonly senderId: string = env.ZENZIVA_SENDER_ID,
  ) {}

  async send(msg: SmsMessage): Promise<void> {
    const to = normalizeIndonesianMsisdn(msg.to);

    const body = new URLSearchParams({
      userkey: this.userkey,
      passkey: this.passkey,
      to,
      message: msg.text,
      from: this.senderId,
    });

    const res = await fetch(ZENZIVA_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Zenziva send failed (${res.status}): ${text.slice(0, 300)}`);
    }
    // Zenziva returns JSON with `status` and `text`. 1 = success.
    const json = (await res.json().catch(() => ({}))) as { status?: number; text?: string };
    if (json && json.status !== undefined && json.status !== 1) {
      throw new Error(`Zenziva send rejected: status=${json.status} text=${json.text ?? ''}`);
    }
  }
}

// Accepts +62..., 62..., or local 08... and returns "62..." form. Throws on
// anything that isn't a recognizable Indonesian mobile number.
export function normalizeIndonesianMsisdn(input: string): string {
  const digits = input.replace(/[^\d+]/g, '');
  let stripped: string;
  if (digits.startsWith('+62')) stripped = digits.slice(1);
  else if (digits.startsWith('62')) stripped = digits;
  else if (digits.startsWith('0')) stripped = `62${digits.slice(1)}`;
  else throw new Error(`Phone number does not appear Indonesian: ${input}`);
  // Mobile numbers start with 628 after country code. Reject obvious garbage.
  if (!/^628\d{7,12}$/.test(stripped)) {
    throw new Error(`Invalid Indonesian mobile number: ${input}`);
  }
  return stripped;
}

function pickSmsAdapter(): SmsAdapter {
  if (env.ZENZIVA_USERKEY && env.ZENZIVA_PASSKEY) {
    return new ZenzivaSmsAdapter(env.ZENZIVA_USERKEY, env.ZENZIVA_PASSKEY);
  }
  return new ConsoleSmsAdapter();
}

export const sms: SmsAdapter = pickSmsAdapter();
