export async function queryUsersByEmail(
  db: { query: (sql: string, params: unknown[]) => Promise<unknown[]> },
  email: string,
): Promise<unknown[]> {
  return db.query('SELECT id, email, role FROM users WHERE email = ?', [
    email.trim().toLowerCase(),
  ]);
}
