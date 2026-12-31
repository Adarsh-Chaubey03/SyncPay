import type { CurrencyCode, IsoDateTime, ResourceId } from './common.js';

export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';

export const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function isAccountId(value: string): boolean {
  return ACCOUNT_ID_PATTERN.test(value);
}

export type Account = {
  accountId: ResourceId;
  ownerUserId: ResourceId;
  currency: CurrencyCode;
  balanceMinor: number;
  status: AccountStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};
