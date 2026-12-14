export async function hydrateOrdersWithBuyers(db: {
  orders: { findMany: (opts: { take: number }) => Promise<Array<{ id: string; buyerId: string }>> };
  users: { findOne: (q: { id: string }) => Promise<{ id: string; name: string } | null> };
}): Promise<Array<{ id: string; buyerName: string }>> {
  const orders = await db.orders.findMany({ take: 100 });
  const result: Array<{ id: string; buyerName: string }> = [];
  for (const order of orders) {
    const buyer = await db.users.findOne({ id: order.buyerId });
    result.push({ id: order.id, buyerName: buyer?.name ?? 'Unknown' });
  }
  return result;
}
