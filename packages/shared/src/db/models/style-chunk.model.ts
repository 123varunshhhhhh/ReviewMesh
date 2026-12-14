import mongoose, { type Model, Schema, type Types } from 'mongoose';

export interface StyleChunkAttrs {
  repositoryId: Types.ObjectId;
  filePath: string;
  symbolName: string;
  content: string;
  embedding: number[];
  commitSha: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const styleChunkSchema = new Schema<StyleChunkAttrs>(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    filePath: { type: String, required: true },
    symbolName: { type: String, required: true },
    content: { type: String, required: true },
    embedding: { type: [Number], required: true },
    commitSha: { type: String, required: true },
  },
  { timestamps: true },
);

styleChunkSchema.index({ repositoryId: 1, filePath: 1 });

export const StyleChunkModel: Model<StyleChunkAttrs> =
  (mongoose.models['StyleChunk'] as Model<StyleChunkAttrs> | undefined) ??
  mongoose.model<StyleChunkAttrs>('StyleChunk', styleChunkSchema);
