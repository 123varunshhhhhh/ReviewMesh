export async function parseAndStoreConfig(rawJson: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(rawJson) as Record<string, unknown>;
  } catch (err) {}
  return {};
}
