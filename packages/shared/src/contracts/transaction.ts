import type { CurrencyCode, IsoDateTime, ResourceId } from './common.js';

export type TransactionStatus = 'PENDING' | 'SETTLED' | 'REJECTED';

export type Transaction = {
  transactionId: ResourceId;
  instructionId: ResourceId;
  senderAccountId: ResourceId;
  recipientAccountId: ResourceId;
  bridgeUploadId: ResourceId;
  amountMinor: number;
  currency: CurrencyCode;
  ciphertextHash: string;
  status: TransactionStatus;
  failureCode?: string;
  createdAt: IsoDateTime;
  settledAt?: IsoDateTime;
  rejectedAt?: IsoDateTime;
};
