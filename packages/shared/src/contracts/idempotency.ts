import type { IsoDateTime, ResourceId } from './common.js';

export type IdempotencyStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type IdempotencyReceipt = {
  key: string;
  instructionId?: ResourceId;
  transactionId?: ResourceId;
  status: IdempotencyStatus;
  expiresAt: IsoDateTime;
  retryAfter?: IsoDateTime;
};
