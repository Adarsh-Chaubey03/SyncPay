import type { CurrencyCode, IsoDateTime, ResourceId } from './common.js';

export type PaymentInstructionStatus = 'CREATED' | 'SIGNED' | 'ENCRYPTED' | 'QUEUED' | 'DISCARDED';

export type PaymentInstruction = {
  instructionId: ResourceId;
  senderAccountId: ResourceId;
  recipientAccountId: ResourceId;
  amountMinor: number;
  currency: CurrencyCode;
  nonce: string;
  status: PaymentInstructionStatus;
  expiresAt: IsoDateTime;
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
