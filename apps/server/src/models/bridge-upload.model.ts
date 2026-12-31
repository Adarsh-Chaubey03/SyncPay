import { model, Schema, type InferSchemaType } from 'mongoose';
import type { BridgeUploadStatus } from '@syncpay/shared';

const bridgeUploadSchema = new Schema(
  {
    uploadId: { type: String, required: true, trim: true, minlength: 1 },
    bridgeDeviceId: { type: Schema.Types.ObjectId, ref: 'Device', required: true },
    packetIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'MeshPacket' }],
      required: true,
      validate: {
        validator(packetIds: Schema.Types.ObjectId[]) {
          return packetIds.length > 0 && packetIds.length <= 100;
        },
        message: 'packetIds must contain between 1 and 100 packet references',
      },
    },
    status: {
      type: String,
      enum: ['RECEIVED', 'PROCESSING', 'COMPLETED', 'FAILED'] satisfies BridgeUploadStatus[],
      required: true,
      default: 'RECEIVED',
    },
    completedAt: { type: Date, required: false },
    failureCode: { type: String, trim: true, minlength: 1, maxlength: 100 },
    packetResults: {
      type: [
        new Schema(
          {
            packetId: { type: String, required: true, trim: true, minlength: 1 },
            instructionId: { type: String, required: true, trim: true, minlength: 1 },
            status: {
              type: String,
              enum: ['PENDING', 'ACCEPTED', 'REJECTED', 'DUPLICATE', 'RETRYABLE'],
              required: true,
            },
            failureCode: { type: String, trim: true, minlength: 1, maxlength: 100 },
            transactionId: { type: Schema.Types.ObjectId, ref: 'Transaction', required: false },
          },
          { _id: false },
        ),
      ],
      required: true,
      default: [],
    },
  },
  { timestamps: true, versionKey: false },
);

bridgeUploadSchema.index({ uploadId: 1 }, { unique: true, name: 'bridge_upload_id_unique' });
bridgeUploadSchema.index(
  { bridgeDeviceId: 1, createdAt: -1 },
  { name: 'bridge_upload_device_history' },
);
bridgeUploadSchema.index({ packetIds: 1 }, { name: 'bridge_upload_packet_lookup' });
bridgeUploadSchema.index({ status: 1, createdAt: 1 }, { name: 'bridge_upload_processing_queue' });

export type BridgeUploadDocument = InferSchemaType<typeof bridgeUploadSchema>;
export const BridgeUploadModel = model('BridgeUpload', bridgeUploadSchema);
