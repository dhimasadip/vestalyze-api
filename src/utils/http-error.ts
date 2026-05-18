export class HttpError extends Error {
  statusCode: number;
  code: string;
  fields?: unknown;

  constructor(statusCode: number, code: string, message: string, fields?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
    this.name = 'HttpError';
  }

  static notFound(resource: string): HttpError {
    return new HttpError(404, 'NOT_FOUND', `${resource} tidak ditemukan`);
  }

  static badRequest(code: string, message: string, fields?: unknown): HttpError {
    return new HttpError(400, code, message, fields);
  }
}
