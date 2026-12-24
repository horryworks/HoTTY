/** Splits a backend error code (`port43:whois.example.net`) into its parts. */
export function parseWhoisError(code: string): { kind: string; server: string } {
  const at = code.indexOf(':');
  return at < 0 ? { kind: code, server: '' } : { kind: code.slice(0, at), server: code.slice(at + 1) };
}

/** The day of an ISO timestamp; registries' own date formats stay as they are. */
export function dayOf(date: string | null): string | null {
  return date && /^\d{4}-\d{2}-\d{2}T/.test(date) ? date.slice(0, 10) : date;
}
