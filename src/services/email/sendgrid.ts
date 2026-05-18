// SendGrid v3 transactional email adapter using `fetch` directly — keeps the
// node_modules footprint slim (no @sendgrid/mail) and exposes the same
// `EmailAdapter` interface as the console fallback.

import { env } from '../../config/env.js';
import type { EmailAdapter, EmailMessage } from './index.js';

const SENDGRID_ENDPOINT = 'https://api.sendgrid.com/v3/mail/send';

export class SendGridEmailAdapter implements EmailAdapter {
  constructor(
    private readonly apiKey: string,
    private readonly fromEmail: string = env.SENDGRID_FROM_EMAIL,
    private readonly fromName: string = env.SENDGRID_FROM_NAME,
  ) {}

  async send(msg: EmailMessage): Promise<void> {
    const body = {
      personalizations: [{ to: [{ email: msg.to }] }],
      from: { email: this.fromEmail, name: this.fromName },
      subject: msg.subject,
      content: [
        { type: 'text/plain', value: msg.text },
        ...(msg.html ? [{ type: 'text/html', value: msg.html }] : []),
      ],
    };

    const res = await fetch(SENDGRID_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`SendGrid send failed (${res.status}): ${text.slice(0, 300)}`);
    }
  }
}
