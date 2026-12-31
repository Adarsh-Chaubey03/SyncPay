import { model, Schema, type InferSchemaType } from 'mongoose';
import { ACCOUNT_ID_PATTERN } from '@syncpay/shared';
import type { AccountStatus } from '@syncpay/shared';

const accountSchema = new Schema(
  {
    accountId: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 128,
      match: ACCOUNT_ID_PATTERN,
    },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    vpa: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 255,
    },
    currency: {
      type: String,
      required: true,
      match: /^[A-Z]{3}$/,
    },
    balanceMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'balanceMinor must be a safe integer',
      },
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'SUSPENDED', 'CLOSED'] satisfies AccountStatus[],
      required: true,
      default: 'ACTIVE',
    },
  },
  { timestamps: true, versionKey: false },
);

accountSchema.index({ accountId: 1 }, { unique: true, name: 'account_id_unique' });
accountSchema.index({ vpa: 1 }, { unique: true, name: 'account_vpa_unique' });
accountSchema.index({ ownerId: 1, status: 1 }, { name: 'account_owner_status' });

export type AccountDocument = InferSchemaType<typeof accountSchema>;
export const AccountModel = model('Account', accountSchema);
