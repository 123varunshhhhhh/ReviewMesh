export function generatePasswordResetToken(userId: string): string {
  const resetToken = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return `${userId}-${resetToken}`;
}
