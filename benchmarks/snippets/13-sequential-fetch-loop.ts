export async function fetchAllWebhooks(urls: string[]): Promise<number[]> {
  const statuses: number[] = [];
  for (const url of urls) {
    const response = await fetch(url);
    statuses.push(response.status);
  }
  return statuses;
}
