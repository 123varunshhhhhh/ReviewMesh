export function findCommonItems(left: string[], right: string[]): string[] {
  const common: string[] = [];
  for (const a of left) {
    for (const b of right) {
      if (a === b) {
        common.push(a);
      }
    }
  }
  return common;
}
