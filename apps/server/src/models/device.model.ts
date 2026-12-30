import { model, Schema, type InferSchemaType } from 'mongoose';
import type { DeviceStatus, PublicKeyAlgorithm } from '@syncpay/shared';

const publicKeyMetadataSchema = new Schema(
  {
    algorithm: {
      type: String,
      enum: ['Ed25519'] satisfies PublicKeyAlgorithm[],
      required: true,
    },
    keyId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    fingerprint: { type: String, required: true, match: /^[a-fA-F0-9]{64}$/ },
    publicKeyPem: { type: String, required: true, trim: true, minlength: 1 },
    registeredAt: { type: Date, required: true },
  },
  { _id: false },
);

const deviceSchema = new Schema(
  {
    deviceId: { type: String, required: true, trim: true, minlength: 1 },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'REVOKED'] satisfies DeviceStatus[],
      required: true,
      default: 'ACTIVE',
    },
    bridgeEnabled: { type: Boolean, required: true, default: false },
    publicKeyMetadata: { type: publicKeyMetadataSchema, required: false },
    lastSeenAt: { type: Date, required: false },
  },
  { timestamps: true, versionKey: false },
);

deviceSchema.index(
  { ownerId: 1, deviceId: 1 },
  { unique: true, name: 'device_owner_device_unique' },
);
deviceSchema.index({ status: 1, bridgeEnabled: 1 }, { name: 'device_bridge_availability' });

export type DeviceDocument = InferSchemaType<typeof deviceSchema>;
export const DeviceModel = model('Device', deviceSchema);
