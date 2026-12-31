import type { IsoDateTime, ValidationIssue } from './common.js';
import type { EncryptedEnvelope, EnvelopeFingerprint } from './crypto.js';

export type ApiMetadata = {
  requestId: string;
};

export type ApiSuccess<T> = {
  ok: true;
  data: T;
  meta: ApiMetadata;
};

export type ApiErrorBody = {
  code: string;
  message: string;
  issues?: ValidationIssue[];
};

export type ApiFailure = {
  ok: false;
  error: ApiErrorBody;
  meta: ApiMetadata;
};

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export type Page<T> = {
  items: T[];
  nextCursor?: string;
};

export type HealthStatus = {
  status: 'ok';
  checkedAt: IsoDateTime;
};

export type CreateSessionRequest = {
  assertion: string;
};

export type Session = {
  accessToken: string;
  tokenType: 'Bearer';
  expiresAt: IsoDateTime;
};

export type ProcessPaymentRequest = {
  envelope: EncryptedEnvelope;
  fingerprint: EnvelopeFingerprint;
  ciphertextHash: string;
};
