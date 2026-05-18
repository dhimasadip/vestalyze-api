export class AuthError extends Error {
  statusCode: number;
  code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.name = 'AuthError';
  }
}

export const errors = {
  emailTaken: () => new AuthError('EMAIL_TAKEN', 'Email sudah terdaftar', 409),
  invalidCredentials: () => new AuthError('INVALID_CREDENTIALS', 'Email atau password salah', 401),
  mfaRequired: () => new AuthError('MFA_REQUIRED', 'Kode MFA dibutuhkan', 401),
  mfaInvalid: () => new AuthError('MFA_INVALID', 'Kode MFA tidak valid', 401),
  mfaAlreadyEnabled: () => new AuthError('MFA_ALREADY_ENABLED', 'MFA sudah aktif', 409),
  mfaNotEnabled: () => new AuthError('MFA_NOT_ENABLED', 'MFA belum aktif', 409),
  mfaSetupMissing: () =>
    new AuthError('MFA_SETUP_MISSING', 'Belum ada setup MFA — jalankan /auth/mfa/setup', 409),
  refreshInvalid: () => new AuthError('REFRESH_INVALID', 'Refresh token tidak valid', 401),
  refreshReused: () =>
    new AuthError('REFRESH_REUSED', 'Refresh token sudah digunakan — sesi direvoke', 401),
  refreshExpired: () => new AuthError('REFRESH_EXPIRED', 'Refresh token kedaluwarsa', 401),
  tokenInvalid: () => new AuthError('TOKEN_INVALID', 'Token tidak valid', 400),
  tokenExpired: () => new AuthError('TOKEN_EXPIRED', 'Token kedaluwarsa', 400),
  emailAlreadyVerified: () =>
    new AuthError('EMAIL_ALREADY_VERIFIED', 'Email sudah terverifikasi', 409),
  userNotFound: () => new AuthError('USER_NOT_FOUND', 'User tidak ditemukan', 404),
  notAuthenticated: () => new AuthError('NOT_AUTHENTICATED', 'Belum login', 401),
};
