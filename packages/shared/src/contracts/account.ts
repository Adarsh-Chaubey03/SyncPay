import type { CurrencyCode, IsoDateTime, ResourceId } from './common.js';

export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';

export type Account = {
  accountId: ResourceId;
  ownerUserId: ResourceId;
  currency: CurrencyCode;
  balanceMinor: number;
  status: AccountStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};
