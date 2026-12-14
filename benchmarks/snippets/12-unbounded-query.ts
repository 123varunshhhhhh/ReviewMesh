export async function listAllAuditEvents(db: {
  events: { find: (filter: Record<string, unknown>) => Promise<unknown[]> };
}): Promise<unknown[]> {
  return db.events.find({});
}
