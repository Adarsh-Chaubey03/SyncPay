import type {
  CanonicalPaymentInstruction,
  EncryptedEnvelope,
  EnvelopeFingerprint,
  SignedPaymentInstruction,
  ValidationIssue,
} from '@syncpay/shared';
import { generateNonce } from './device-crypto.js';

export type PaymentInput = {
  recipientAccountId: string;
  amountMinorText: string;
  senderAccountId: string;
  currency: string;
  ttlSeconds?: number;
};

export type OfflinePaymentConfig = {
  senderAccountId: string;
  deviceId: string;
  signingKeyId: string;
  currency: 'INR';
  rsaKeyId?: string;
  rsaPublicKeyPem?: string;
};

export function validatePaymentInput(input: PaymentInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!input.senderAccountId.trim()) {
    issues.push({ field: 'senderAccountId', message: 'Sender account is required.' });
  }
  if (!input.recipientAccountId.trim()) {
    issues.push({ field: 'recipientAccountId', message: 'Recipient account or VPA is required.' });
  } else if (input.recipientAccountId.trim().length > 512) {
    issues.push({ field: 'recipientAccountId', message: 'Recipient is too long.' });
  }
  if (input.senderAccountId.trim() === input.recipientAccountId.trim()) {
    issues.push({ field: 'recipientAccountId', message: 'Sender and recipient must differ.' });
  }
  if (!/^\d+$/.test(input.amountMinorText.trim())) {
    issues.push({ field: 'amountMinorText', message: 'Amount must be a positive whole number.' });
  } else {
    const amountMinor = Number(input.amountMinorText);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      issues.push({ field: 'amountMinorText', message: 'Amount is outside the supported range.' });
    }
  }
  if (!/^[A-Z]{3}$/.test(input.currency)) {
    issues.push({ field: 'currency', message: 'Currency must be a three-letter code.' });
  }
  if (
    input.ttlSeconds !== undefined &&
    (!Number.isSafeInteger(input.ttlSeconds) || input.ttlSeconds <= 0)
  ) {
    issues.push({ field: 'ttlSeconds', message: 'TTL must be a positive whole number.' });
  }
  return issues;
}

export function generateInstructionId(): string {
  return `pay-${crypto.randomUUID()}`;
}

export function createCanonicalInstruction(
  input: PaymentInput,
  ttlSeconds = 15 * 60,
): CanonicalPaymentInstruction {
  const issues = validatePaymentInput({ ...input, ttlSeconds });
  if (issues.length > 0) throw new Error(issues.map((issue) => issue.message).join(' '));
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  return {
    instructionId: generateInstructionId(),
    senderAccountId: input.senderAccountId.trim(),
    recipientAccountId: input.recipientAccountId.trim(),
    amountMinor: Number(input.amountMinorText),
    currency: input.currency,
    nonce: generateNonce(),
    expiresAt,
    canonicalizationVersion: 1,
  };
}

function canonicalEnvelopeJson(envelope: EncryptedEnvelope): string {
  return JSON.stringify({
    envelopeVersion: envelope.envelopeVersion,
    asymAlgorithm: envelope.asymAlgorithm,
    symAlgorithm: envelope.symAlgorithm,
    rsaKeyId: envelope.rsaKeyId,
    encryptedAesKeyBase64: envelope.encryptedAesKeyBase64,
    ivBase64: envelope.ivBase64,
    ciphertextBase64: envelope.ciphertextBase64,
    authTagBase64: envelope.authTagBase64,
    canonicalizationVersion: envelope.canonicalizationVersion,
  });
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function computeEnvelopeFingerprint(
  envelope: EncryptedEnvelope,
): Promise<EnvelopeFingerprint> {
  return { algorithm: 'SHA-256', value: await sha256Hex(canonicalEnvelopeJson(envelope)) };
}

export async function computeCiphertextHash(envelope: EncryptedEnvelope): Promise<string> {
  return sha256Hex(canonicalEnvelopeJson(envelope));
}

export function validateSignedInstruction(
  instruction: SignedPaymentInstruction,
  now = Date.now(),
): void {
  if (instruction.canonicalizationVersion !== 1)
    throw new Error('UNSUPPORTED_CANONICALIZATION_VERSION');
  if (
    !instruction.instructionId ||
    !instruction.senderAccountId ||
    !instruction.recipientAccountId ||
    instruction.senderAccountId === instruction.recipientAccountId ||
    !Number.isSafeInteger(instruction.amountMinor) ||
    instruction.amountMinor <= 0 ||
    !/^[A-Z]{3}$/.test(instruction.currency) ||
    instruction.nonce.length < 16 ||
    instruction.nonce.length > 128
  ) {
    throw new Error('INVALID_CANONICAL_INSTRUCTION');
  }
  const expiresAt = new Date(instruction.expiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.toISOString() !== instruction.expiresAt) {
    throw new Error('INVALID_CANONICAL_EXPIRY');
  }
  if (expiresAt.getTime() <= now) throw new Error('INSTRUCTION_EXPIRED');
  if (!instruction.signingDeviceId || !instruction.signingKeyId || !instruction.signatureBase64) {
    throw new Error('INVALID_SIGNED_INSTRUCTION');
  }
}
