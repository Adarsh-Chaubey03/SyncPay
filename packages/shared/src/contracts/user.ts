import type { IsoDateTime, ResourceId } from './common.js';

export type UserStatus = 'ACTIVE' | 'SUSPENDED';

export type User = {
  userId: ResourceId;
  displayName: string;
  email?: string;
  status: UserStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type RegisterUserRequest = {
  displayName: string;
  email?: string;
};
