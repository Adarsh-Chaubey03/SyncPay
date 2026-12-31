import type { CurrencyCode, IsoDateTime, ResourceId } from './common.js';

export const DEFAULT_INSTRUCTION_TTL_SECONDS = 15 * 60;
export const MAX_INSTRUCTION_TTL_SECONDS = 15 * 60;

export type PaymentInstructionStatus = 'CREATED' | 'SIGNED' | 'ENCRYPTED' | 'QUEUED' | 'DISCARDED';

export type InstructionSigningMetadata = {
  signingDeviceId: ResourceId;
  signatureBase64: string;
  signedAt: IsoDateTime;
  signingKeyId: string;
  canonicalizationVersion: 1;
};

export type PaymentInstruction = {
  instructionId: ResourceId;
  senderAccountId: ResourceId;
  recipientAccountId: ResourceId;
  amountMinor: number;
  currency: CurrencyCode;
  nonce: string;
  status: PaymentInstructionStatus;
  expiresAt: IsoDateTime;
  signing?: InstructionSigningMetadata;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreatePaymentInstructionRequest = {
  instructionId: ResourceId;
  senderAccountId: ResourceId;
  recipientAccountId: ResourceId;
  amountMinor: number;
  currency: CurrencyCode;
  nonce: string;
  expiresAt: IsoDateTime;
};
