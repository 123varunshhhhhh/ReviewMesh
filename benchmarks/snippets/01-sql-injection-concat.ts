export async function loginWithEmail(
  db: { query: (sql: string) => Promise<unknown[]> },
  email: string,
  password: string,
): Promise<unknown> {
  const query =
    "SELECT id, email, role FROM users WHERE email = '" +
    email +
    "' AND password = '" +
    password +
    "'";
  const rows = await db.query(query);
  return rows[0] ?? null;
}
