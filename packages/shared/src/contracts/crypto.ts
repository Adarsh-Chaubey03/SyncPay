import type { IsoDateTime, ResourceId } from './common.js';

export type CanonicalPaymentInstruction = {
  instructionId: ResourceId;
  senderAccountId: ResourceId;
  recipientAccountId: ResourceId;
  amountMinor: number;
  currency: string;
  nonce: string;
  expiresAt: IsoDateTime;
  canonicalizationVersion: 1;
};

export type SignedPaymentInstruction = CanonicalPaymentInstruction & {
  signingDeviceId: ResourceId;
  signatureBase64: string;
  signedAt: IsoDateTime;
  signingKeyId: string;
};

export type EncryptedEnvelope = {
  envelopeVersion: 1;
  asymAlgorithm: 'RSA-OAEP-256';
  symAlgorithm: 'AES-256-GCM';
  rsaKeyId: string;
  encryptedAesKeyBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
  authTagBase64: string;
  canonicalizationVersion: 1;
};

export type EnvelopeFingerprint = {
  algorithm: 'SHA-256';
  value: string;
};
