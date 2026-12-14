import { createServiceLogger } from '../utils/logger.js';

export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
}

const logger = createServiceLogger('user-service');

export async function getUserProfile(
  repository: UserRepository,
  email: string,
): Promise<UserRecord | null> {
  const normalizedEmail = email.trim().toLowerCase();
  try {
    const user = await repository.findByEmail(normalizedEmail);
    logger.info({ found: Boolean(user) }, 'Fetched user profile');
    return user;
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      'Failed to load user profile',
    );
    throw err;
  }
}
