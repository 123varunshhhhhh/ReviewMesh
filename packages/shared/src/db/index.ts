import mongoose from 'mongoose';

export async function connectMongo(uri: string): Promise<typeof mongoose> {
  return mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });
}

export async function disconnectMongo(): Promise<void> {
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.disconnected) {
    await mongoose.disconnect();
  }
}

export * from './models/repository.model.js';
export * from './models/pull-request.model.js';
export * from './models/review-run.model.js';
export * from './models/agent-step.model.js';
export * from './models/finding.model.js';
export * from './models/style-chunk.model.js';
export * from './models/user.model.js';
export * from './models/session.model.js';
