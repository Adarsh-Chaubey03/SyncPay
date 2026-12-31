import { createHash, randomBytes, sign, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { isAccountId, MAX_INSTRUCTION_TTL_SECONDS } from '@syncpay/shared';
import type { CanonicalPaymentInstruction, SignedPaymentInstruction } from '@syncpay/shared';

export const CANONICALIZATION_VERSION = 1 as const;
export const MAX_TEXT_FIELD_LENGTH = 512;

function u32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value, 0);
  return out;
}

function encodeField(value: string): Buffer {
  if (value.length === 0 || value.length > MAX_TEXT_FIELD_LENGTH) {
    throw new Error('INVALID_CANONICAL_FIELD');
  }
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > MAX_TEXT_FIELD_LENGTH) throw new Error('INVALID_CANONICAL_FIELD');
  return Buffer.concat([u32(bytes.length), bytes]);
}

export function validateCanonicalInstruction(
  value: CanonicalPaymentInstruction,
): CanonicalPaymentInstruction {
  if (value.canonicalizationVersion !== CANONICALIZATION_VERSION) {
    throw new Error('UNSUPPORTED_CANONICALIZATION_VERSION');
  }
  if (
    !value.instructionId ||
    !isAccountId(value.senderAccountId) ||
    !isAccountId(value.recipientAccountId) ||
    value.senderAccountId === value.recipientAccountId ||
    !Number.isSafeInteger(value.amountMinor) ||
    value.amountMinor <= 0 ||
    !/^[A-Z]{3}$/.test(value.currency) ||
    value.nonce.length < 16 ||
    value.nonce.length > 128
  ) {
    throw new Error('INVALID_CANONICAL_INSTRUCTION');
  }
  const expiresAt = new Date(value.expiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.toISOString() !== value.expiresAt) {
    throw new Error('INVALID_CANONICAL_EXPIRY');
  }
  return value;
}

export function canonicalizePaymentInstruction(value: CanonicalPaymentInstruction): Buffer {
  validateCanonicalInstruction(value);
  const fields = [
    value.instructionId,
    value.senderAccountId,
    value.recipientAccountId,
    String(value.amountMinor),
    value.currency,
    value.nonce,
    value.expiresAt,
    String(value.canonicalizationVersion),
  ];
  return Buffer.concat(fields.map(encodeField));
}

export function ed25519Fingerprint(publicKeyPem: string): string {
  return createHash('sha256').update(publicKeyPem, 'utf8').digest('hex');
}

export function signCanonicalInstruction(
  instruction: CanonicalPaymentInstruction,
  privateKey: KeyObject,
): Buffer {
  return sign(null, canonicalizePaymentInstruction(instruction), privateKey);
}

export function verifyCanonicalInstruction(
  instruction: CanonicalPaymentInstruction,
  signature: Buffer,
  publicKey: KeyObject,
): boolean {
  try {
    return verify(null, canonicalizePaymentInstruction(instruction), publicKey, signature);
  } catch {
    return false;
  }
}

export function generateNonce(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function decodeSignedInstructionPayload(payload: Buffer): SignedPaymentInstruction {
  const value = JSON.parse(payload.toString('utf8')) as SignedPaymentInstruction;
  validateCanonicalInstruction(value);
  if (
    !value.signingDeviceId ||
    !value.signingKeyId ||
    !value.signatureBase64 ||
    !value.signedAt ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value.signatureBase64)
  ) {
    throw new Error('INVALID_SIGNED_INSTRUCTION');
  }
  if (Number.isNaN(new Date(value.signedAt).getTime()))
    throw new Error('INVALID_SIGNING_TIMESTAMP');
  const signedAt = new Date(value.signedAt).getTime();
  const expiresAt = new Date(value.expiresAt).getTime();
  const ttlSeconds = (expiresAt - signedAt) / 1000;
  if (ttlSeconds <= 0 || ttlSeconds > MAX_INSTRUCTION_TTL_SECONDS) {
    throw new Error('INVALID_INSTRUCTION_TTL');
  }
  return value;
}
