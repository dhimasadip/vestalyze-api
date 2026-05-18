import { env } from '../../config/env.js';
import { SendGridEmailAdapter } from './sendgrid.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailAdapter {
  send(msg: EmailMessage): Promise<void>;
}

class ConsoleEmailAdapter implements EmailAdapter {
  async send(msg: EmailMessage): Promise<void> {
    console.log('[email]', JSON.stringify({ to: msg.to, subject: msg.subject, text: msg.text }));
  }
}

function pickEmailAdapter(): EmailAdapter {
  if (env.SENDGRID_API_KEY) {
    return new SendGridEmailAdapter(env.SENDGRID_API_KEY);
  }
  return new ConsoleEmailAdapter();
}

export const email: EmailAdapter = pickEmailAdapter();
