/**
 * Every `error.code` a client can meet, with the HTTP status that carries it. Codes are stable: clients key their messages on the
 * code and never show `error.message` (English, for developers) to users. Documented in docs/ERROR_CODES.md.
 */
export const API_ERROR_CODES = {
  /** the request body or query failed validation (details lists the fields) */
  VALIDATION_ERROR: 400,
  /** any other malformed request */
  BAD_REQUEST: 400,
  /** missing, expired or invalid bearer token */
  UNAUTHORIZED: 401,
  /** login with a wrong email or password */
  INVALID_CREDENTIALS: 401,
  /** unknown route, basket or other resource */
  NOT_FOUND: 404,
  /** register with an email that already has an account */
  EMAIL_TAKEN: 409,
  /** this client sent too many requests to the API */
  RATE_LIMITED: 429,
  /** a reserved feature (e.g. Google login) */
  NOT_IMPLEMENTED: 501,
  /** the price source failed or did not answer */
  PROVIDER_UNAVAILABLE: 502,
  /** the address lookup service failed */
  GEOCODER_UNAVAILABLE: 502,
  /** the price source's request quota is used up for now */
  PROVIDER_RATE_LIMIT: 503,
  /** unexpected server error */
  INTERNAL: 500,
} as const;
export type ApiErrorCode = keyof typeof API_ERROR_CODES;

/** Codes produced by the client itself (no HTTP response, or an unusable one). */
export const CLIENT_ERROR_CODES = {
  /** the server could not be reached */
  NETWORK: 0,
  /** no answer within the client's timeout */
  TIMEOUT: 0,
  /** the answer did not match the expected schema (client and server versions differ) */
  BAD_RESPONSE: 0,
} as const;
export type ClientErrorCode = keyof typeof CLIENT_ERROR_CODES;
export type ErrorCode = ApiErrorCode | ClientErrorCode;
