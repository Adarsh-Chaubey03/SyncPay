import { model, Schema, type InferSchemaType } from 'mongoose';
import type { IdempotencyStatus } from '@syncpay/shared';

const idempotencyRecordSchema = new Schema(
  {
    key: { type: String, required: true, match: /^[a-fA-F0-9]{64}$/ },
    instructionId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentInstruction',
      required: false,
    },
    status: {
      type: String,
      enum: ['PROCESSING', 'COMPLETED', 'FAILED'] satisfies IdempotencyStatus[],
      required: true,
      default: 'PROCESSING',
    },
    transactionId: { type: Schema.Types.ObjectId, ref: 'Transaction', required: false },
    expiresAt: { type: Date, required: true },
    retryAfterAt: { type: Date, required: false },
    lastErrorCode: { type: String, trim: true, minlength: 1, maxlength: 100 },
  },
  { timestamps: true, versionKey: false },
);

idempotencyRecordSchema.index({ key: 1 }, { unique: true, name: 'idempotency_key_unique' });
idempotencyRecordSchema.index(
  { instructionId: 1 },
  {
    unique: true,
    partialFilterExpression: { instructionId: { $type: 'objectId' } },
    name: 'idempotency_instruction_unique_when_present',
  },
);
idempotencyRecordSchema.index({ expiresAt: 1 }, { name: 'idempotency_expiry_scan' });

export type IdempotencyRecordDocument = InferSchemaType<typeof idempotencyRecordSchema>;
export const IdempotencyRecordModel = model('IdempotencyRecord', idempotencyRecordSchema);
