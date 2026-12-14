import mongoose, { type Model, Schema } from 'mongoose';

export interface UserAttrs {
  githubId: number;
  username: string;
  email?: string;
  avatarUrl?: string;
  accessToken: string;
  refreshToken?: string;
  lastLoginAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const userSchema = new Schema<UserAttrs>(
  {
    githubId: { type: Number, required: true, unique: true },
    username: { type: String, required: true },
    email: { type: String, required: false },
    avatarUrl: { type: String, required: false },
    accessToken: { type: String, required: true },
    refreshToken: { type: String, required: false },
    lastLoginAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

userSchema.index({ githubId: 1 });
userSchema.index({ username: 1 });

export const UserModel: Model<UserAttrs> =
  (mongoose.models['User'] as Model<UserAttrs> | undefined) ??
  mongoose.model<UserAttrs>('User', userSchema);
