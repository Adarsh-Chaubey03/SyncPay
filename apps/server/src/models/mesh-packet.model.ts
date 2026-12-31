import { model, Schema, type InferSchemaType } from 'mongoose';
import type { MeshPacketStatus } from '@syncpay/shared';

const encryptedEnvelopeSchema = new Schema(
  {
    envelopeVersion: { type: Number, enum: [1], required: true },
    asymAlgorithm: { type: String, enum: ['RSA-OAEP-256'], required: true },
    symAlgorithm: { type: String, enum: ['AES-256-GCM'], required: true },
    rsaKeyId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    encryptedAesKeyBase64: { type: String, required: true },
    ivBase64: { type: String, required: true },
    ciphertextBase64: { type: String, required: true, maxlength: 87380 },
    authTagBase64: { type: String, required: true },
    canonicalizationVersion: { type: Number, enum: [1], required: true },
  },
  { _id: false },
);

const envelopeFingerprintSchema = new Schema(
  {
    algorithm: { type: String, enum: ['SHA-256'], required: true },
    value: { type: String, required: true, match: /^[a-fA-F0-9]{64}$/ },
  },
  { _id: false },
);

const forwardingEventSchema = new Schema(
  {
    eventId: { type: String, required: true, trim: true, minlength: 1, maxlength: 512 },
    fromDeviceId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    toDeviceId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    hopCount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    ttlRemaining: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    occurredAt: { type: Date, required: true },
  },
  { _id: false },
);

const simulationSchema = new Schema(
  {
    sourceDeviceId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    holderDeviceIds: {
      type: [{ type: String, trim: true, minlength: 1, maxlength: 128 }],
      required: true,
      default: [],
    },
    forwardingHistory: { type: [forwardingEventSchema], required: true, default: [] },
    collectedByBridgeIds: {
      type: [{ type: String, trim: true, minlength: 1, maxlength: 128 }],
      required: true,
      default: [],
    },
  },
  { _id: false },
);

const meshPacketSchema = new Schema(
  {
    packetId: { type: String, required: true, trim: true, minlength: 1 },
    instructionId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentInstruction',
      required: true,
    },
    ciphertextHash: { type: String, required: true, match: /^[a-fA-F0-9]{64}$/ },
    encryptedEnvelope: { type: encryptedEnvelopeSchema, required: true },
    envelopeFingerprint: { type: envelopeFingerprintSchema, required: true },
    hopCount: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'hopCount must be a safe integer',
      },
    },
    ttlRemaining: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'ttlRemaining must be a safe integer',
      },
    },
    status: {
      type: String,
      enum: [
        'INJECTED',
        'FORWARDING',
        'RELAYED',
        'HELD_BY_BRIDGE',
        'UPLOAD_PENDING',
        'UPLOAD_ACKNOWLEDGED',
        'UPLOAD_FAILED',
        'TTL_EXPIRED',
      ] satisfies MeshPacketStatus[],
      required: true,
      default: 'INJECTED',
    },
    simulation: { type: simulationSchema, required: false },
  },
  { timestamps: true, versionKey: false },
);

meshPacketSchema.index({ packetId: 1 }, { unique: true, name: 'mesh_packet_id_unique' });
meshPacketSchema.index(
  { instructionId: 1, createdAt: -1 },
  { name: 'mesh_packet_instruction_history' },
);
meshPacketSchema.index({ ciphertextHash: 1 }, { name: 'mesh_packet_ciphertext_lookup' });
meshPacketSchema.index({ status: 1, updatedAt: 1 }, { name: 'mesh_packet_transport_queue' });

export type MeshPacketDocument = InferSchemaType<typeof meshPacketSchema>;
export const MeshPacketModel = model('MeshPacket', meshPacketSchema);
