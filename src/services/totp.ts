import { authenticator } from 'otplib';

authenticator.options = { window: 1, step: 30, digits: 6 };

export function generateTotpSecret(): string {
  return authenticator.generateSecret();
}

export function buildOtpAuthUri(input: {
  secret: string;
  account: string;
  issuer: string;
}): string {
  return authenticator.keyuri(input.account, input.issuer, input.secret);
}

export function verifyTotp(token: string, secret: string): boolean {
  try {
    return authenticator.check(token, secret);
  } catch {
    return false;
  }
}
