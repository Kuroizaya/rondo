/** 34950 -> "349.50 DH". Whole amounts drop the decimals. */
export function formatMoney(centimes: number): string {
  const digits = centimes % 100 === 0 ? 0 : 2;
  return `${(centimes / 100).toLocaleString("en", { minimumFractionDigits: digits, maximumFractionDigits: digits })} DH`;
}

/** Reads "349", "349.5" or "1 249,50" digit by digit, so no amount passes through a float. Null if it is not one. */
export function parseMoney(input: string): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(input.replace(/\s/g, ""));
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}
