/** Commission rates travel as basis points: 1500 is 15%. */
export function formatRate(basisPoints: number | null): string {
  return basisPoints === null ? 'Not set' : `${Number((basisPoints / 100).toFixed(2))}%`;
}

/** Reads "15" or "12.5" as basis points; null unless it is 0 to 100 with up to 2 decimals. */
export function parseRate(input: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return basisPoints <= 10_000 ? basisPoints : null;
}
