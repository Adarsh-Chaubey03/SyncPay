import { model, Schema, Types, type InferSchemaType } from 'mongoose';
import type { TransactionStatus } from '@syncpay/shared';

const transactionSchema = new Schema(
  {
    transactionId: { type: String, required: true, trim: true, minlength: 1 },
    instructionId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentInstruction',
      required: true,
    },
    senderAccountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true },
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
    ciphertextHash: { type: String, required: true, match: /^[a-fA-F0-9]{64}$/ },
    status: {
      type: String,
      enum: ['PENDING', 'SETTLED', 'REJECTED'] satisfies TransactionStatus[],
      required: true,
      default: 'PENDING',
    },
    failureCode: { type: String, trim: true, minlength: 1, maxlength: 100 },
    bridgeUploadId: { type: Schema.Types.ObjectId, ref: 'BridgeUpload', required: true },
    settledAt: { type: Date, required: false },
    rejectedAt: { type: Date, required: false },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

transactionSchema.index({ transactionId: 1 }, { unique: true, name: 'transaction_id_unique' });
transactionSchema.index(
  { instructionId: 1 },
  { unique: true, name: 'transaction_instruction_unique' },
);
transactionSchema.index(
  { ciphertextHash: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'SETTLED' },
    name: 'transaction_settled_ciphertext_unique',
  },
);
transactionSchema.index(
  { senderAccountId: 1, createdAt: -1 },
  { name: 'transaction_sender_history' },
);
transactionSchema.index(
  { recipientAccountId: 1, createdAt: -1 },
  { name: 'transaction_recipient_history' },
);

export type TransactionDocument = InferSchemaType<typeof transactionSchema>;
export const TransactionModel = model('Transaction', transactionSchema);
