import { model, Schema, Types, type InferSchemaType } from 'mongoose';
import type { PaymentInstructionStatus } from '@syncpay/shared';

const signingMetadataSchema = new Schema(
  {
    signingDeviceId: { type: String, required: true, trim: true, minlength: 1 },
    signature: { type: String, required: true, minlength: 64, maxlength: 256 },
    signedAt: { type: Date, required: true },
    signingKeyId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    canonicalizationVersion: { type: Number, enum: [1], required: true, default: 1 },
  },
  { _id: false },
);

const paymentInstructionSchema = new Schema(
  {
    instructionId: { type: String, required: true, trim: true, minlength: 1 },
    senderAccountId: {
      type: Schema.Types.ObjectId,
      ref: 'Account',
      required: true,
    },
    recipientAccountId: {
      type: Schema.Types.ObjectId,
      ref: 'Account',
      required: true,
      validate: {
        validator(this: { senderAccountId?: Types.ObjectId }, value: Types.ObjectId) {
          return !this.senderAccountId || !this.senderAccountId.equals(value);
        },
        message: 'sender and recipient accounts must differ',
      },
    },
    amountMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: 'amountMinor must be a safe integer',
      },
    },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    nonce: { type: String, required: true, trim: true, minlength: 16, maxlength: 128 },
    status: {
      type: String,
      enum: [
        'CREATED',
        'SIGNED',
        'ENCRYPTED',
        'QUEUED',
        'DISCARDED',
      ] satisfies PaymentInstructionStatus[],
      required: true,
      default: 'CREATED',
    },
    expiresAt: { type: Date, required: true },
    signing: { type: signingMetadataSchema, required: false },
  },
  { timestamps: true, versionKey: false },
);

paymentInstructionSchema.index(
  { instructionId: 1 },
  { unique: true, name: 'payment_instruction_id_unique' },
);
paymentInstructionSchema.index(
  { 'signing.signingDeviceId': 1, nonce: 1 },
  {
    unique: true,
    partialFilterExpression: { 'signing.signingDeviceId': { $type: 'string' } },
    name: 'payment_instruction_device_nonce_unique',
  },
);
paymentInstructionSchema.index(
  { senderAccountId: 1, createdAt: -1 },
  { name: 'payment_instruction_sender_history' },
);
paymentInstructionSchema.index(
  { status: 1, expiresAt: 1 },
  { name: 'payment_instruction_expiry_scan' },
);

export type PaymentInstructionDocument = InferSchemaType<typeof paymentInstructionSchema>;
export const PaymentInstructionModel = model('PaymentInstruction', paymentInstructionSchema);
