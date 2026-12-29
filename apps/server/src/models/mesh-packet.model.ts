import { model, Schema, type InferSchemaType } from 'mongoose';
import type { MeshPacketStatus } from '@syncpay/shared';

const meshPacketSchema = new Schema(
  {
    packetId: { type: String, required: true, trim: true, minlength: 1 },
    instructionId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentInstruction',
      required: true,
    },
    ciphertextHash: { type: String, required: true, match: /^[a-fA-F0-9]{64}$/ },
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
