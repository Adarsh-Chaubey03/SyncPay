export * from './contracts/account.js';
export * from './contracts/api.js';
export * from './contracts/bridge-upload.js';
export * from './contracts/common.js';
export * from './contracts/crypto.js';
export * from './contracts/device.js';
export * from './contracts/idempotency.js';
export * from './contracts/mesh-packet.js';
export * from './contracts/payment-instruction.js';
export * from './contracts/transaction.js';
export * from './contracts/user.js';
export * from './state-machines.js';

export type WorkspacePackageVersion = {
  name: '@syncpay/shared';
  version: '0.0.0';
};

export const SHARED_PACKAGE: WorkspacePackageVersion = {
  name: '@syncpay/shared',
  version: '0.0.0',
};
