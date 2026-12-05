import { readWorkspaceAccount } from "./session";

export function apiBearer(request: Request) {
  const authorization = request.headers.get("authorization");
  return authorization === null ? undefined : authorization.match(/^Bearer (\S+)$/i)?.[1] ?? null;
}

export function allowsApiOrigin(request: Request, bearer: string | null | undefined) {
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  const parsed = URL.parse(origin);
  if (!parsed || !["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) return false;
  return Boolean(bearer) || (parsed.host === (request.headers.get("host") ?? new URL(request.url).host)
    && parsed.protocol === new URL(request.url).protocol);
}

export function readApiAccount(bearer: string | null | undefined) {
  if (bearer === null) return null;
  return bearer === undefined ? readWorkspaceAccount() : readWorkspaceAccount(bearer);
}

export function bearerCors(methods: string, allowedHeaders = "Authorization, Content-Type") {
  return {
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": allowedHeaders,
    "Access-Control-Allow-Methods": methods,
  };
}
