/** Splits a backend error code (`port43:whois.example.net`) into its parts. */
export function parseWhoisError(code: string): { kind: string; server: string } {
  const at = code.indexOf(':');
  return at < 0 ? { kind: code, server: '' } : { kind: code.slice(0, at), server: code.slice(at + 1) };
}

/**
 * The day of a year-first date (`2028-09-14T04:00:00Z`, `2026/03/01 01:05:03 (JST)`)
 * as YYYY-MM-DD. Any other format stays as the registry wrote it.
 */
export function dayOf(date: string | null): string | null {
  const day = date && /^(\d{4})([-/])(\d{2})\2(\d{2})(?=$|[T ])/.exec(date);
  return day ? `${day[1]}-${day[3]}-${day[4]}` : date;
}
