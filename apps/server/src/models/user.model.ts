import { model, Schema, type InferSchemaType } from 'mongoose';
import type { UserStatus } from '@syncpay/shared';

const userSchema = new Schema(
  {
    userId: { type: String, required: true, trim: true, minlength: 1 },
    displayName: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'SUSPENDED'] satisfies UserStatus[],
      required: true,
      default: 'ACTIVE',
    },
  },
  { timestamps: true, versionKey: false },
);

userSchema.index({ userId: 1 }, { unique: true, name: 'user_id_unique' });
userSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: 'string' } },
    name: 'user_email_unique_when_present',
  },
);

export type UserDocument = InferSchemaType<typeof userSchema>;
export const UserModel = model('User', userSchema);
