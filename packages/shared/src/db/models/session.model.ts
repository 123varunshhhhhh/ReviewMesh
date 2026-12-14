import mongoose, { type Model, Schema, type Types } from 'mongoose';

export interface SessionAttrs {
  userId: Types.ObjectId;
  token: string;
  expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const sessionSchema = new Schema<SessionAttrs>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    token: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true },
);

sessionSchema.index({ token: 1 });
sessionSchema.index({ userId: 1 });

export const SessionModel: Model<SessionAttrs> =
  (mongoose.models['Session'] as Model<SessionAttrs> | undefined) ??
  mongoose.model<SessionAttrs>('Session', sessionSchema);
