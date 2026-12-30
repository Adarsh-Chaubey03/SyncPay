import type { IsoDateTime, ResourceId } from './common.js';

export type DeviceStatus = 'ACTIVE' | 'REVOKED';
export type PublicKeyAlgorithm = 'Ed25519';

export type PublicKeyMetadata = {
  algorithm: PublicKeyAlgorithm;
  keyId: string;
  fingerprint: string;
  publicKeyPem: string;
  registeredAt: IsoDateTime;
};

export type Device = {
  deviceId: ResourceId;
  ownerUserId: ResourceId;
  status: DeviceStatus;
  bridgeEnabled: boolean;
  publicKeyMetadata?: PublicKeyMetadata;
  lastSeenAt?: IsoDateTime;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type RegisterDeviceRequest = {
  deviceId: ResourceId;
  ownerUserId: ResourceId;
  bridgeEnabled: boolean;
  publicKeyMetadata?: Omit<PublicKeyMetadata, 'registeredAt'>;
};
