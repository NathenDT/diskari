export const kalshiPublicBase = "https://external-api.kalshi.com/trade-api/v2";

export class KalshiHttpError extends Error {
  constructor(readonly status: number, readonly retryAfterMs = 0) {
    super(`Kalshi market data is unavailable (${status}).`);
  }
}

export async function fetchPublicKalshi(path: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(kalshiPublicBase + path, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) {
      const retryAfter = response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After");
      const seconds = Number(retryAfter);
      const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? "") - Date.now();
      throw new KalshiHttpError(response.status, Math.max(0, delay || 0));
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export function kalshiFields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}
