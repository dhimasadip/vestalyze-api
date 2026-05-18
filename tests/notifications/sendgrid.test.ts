import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SendGridEmailAdapter } from '../../src/services/email/sendgrid';

describe('SendGridEmailAdapter', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 202 })) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('POSTs to the SendGrid endpoint with bearer auth + JSON body', async () => {
    const adapter = new SendGridEmailAdapter('sg-key', 'noreply@vestalyze.id', 'Vestalyze');
    await adapter.send({ to: 'u@example.com', subject: 'hi', text: 'hello' });

    expect(globalThis.fetch).toHaveBeenCalledOnce();
    const args = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(args?.[0]).toBe('https://api.sendgrid.com/v3/mail/send');
    const init = args?.[1] as RequestInit & { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe('Bearer sg-key');
    expect(init.headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(init.body as string) as {
      from: { email: string; name: string };
      subject: string;
      content: Array<{ type: string }>;
    };
    expect(body.from.email).toBe('noreply@vestalyze.id');
    expect(body.subject).toBe('hi');
    expect(body.content[0]?.type).toBe('text/plain');
  });

  it('includes text/html content when html provided', async () => {
    const adapter = new SendGridEmailAdapter('sg-key');
    await adapter.send({ to: 'u@example.com', subject: 's', text: 't', html: '<p>t</p>' });
    const args = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const init = args?.[1] as RequestInit & { body: string };
    const body = JSON.parse(init.body) as { content: Array<{ type: string }> };
    expect(body.content.map((c) => c.type)).toEqual(['text/plain', 'text/html']);
  });

  it('throws on non-2xx response', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response('rate limited', { status: 429 }),
    ) as typeof fetch;
    const adapter = new SendGridEmailAdapter('sg-key');
    await expect(
      adapter.send({ to: 'u@example.com', subject: 's', text: 't' }),
    ).rejects.toThrow(/SendGrid send failed.*429/);
  });
});
