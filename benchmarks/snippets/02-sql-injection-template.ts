export async function searchProducts(
  db: { raw: (sql: string) => Promise<unknown[]> },
  term: string,
): Promise<unknown[]> {
  return db.raw(`SELECT id, name, price FROM products WHERE name LIKE '%${term}%'`);
}
