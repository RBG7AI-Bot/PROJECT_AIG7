import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// 카카오 로그인(OAuth) + 카카오톡 공유(JS SDK) 준비 코드.
// 키가 없으면 전부 비활성 상태로 조용히 동작한다 (기존 챗봇 영향 없음).
// - KAKAO_REST_API_KEY: 카카오 디벨로퍼스 앱의 REST API 키 (32자 hex, 비밀)
// - KAKAO_JAVASCRIPT_KEY: 같은 앱의 JavaScript 키 (공개용, 도메인 제한으로 보호)
// - KAKAO_CLIENT_SECRET: (선택) 카카오 로그인 보안 설정에서 발급한 시크릿
// - KAKAO_REDIRECT_URI: (선택) 기본값은 요청 origin + /api/kakao/callback

const KEY_RE = /^[0-9a-f]{32}$/i;

export function kakaoRestApiKey(): string | null {
  const key = (process.env.KAKAO_REST_API_KEY ?? "").trim();
  return KEY_RE.test(key) ? key : null;
}

export function kakaoJavascriptKey(): string | null {
  const key = (process.env.KAKAO_JAVASCRIPT_KEY ?? "").trim();
  return KEY_RE.test(key) ? key : null;
}

export function kakaoClientSecret(): string | null {
  const secret = (process.env.KAKAO_CLIENT_SECRET ?? "").trim();
  return secret.length >= 8 ? secret : null;
}

export function kakaoRedirectUri(request: Request): string {
  const override = (process.env.KAKAO_REDIRECT_URI ?? "").trim();
  if (override.startsWith("https://")) return override;
  return new URL("/api/kakao/callback", request.url).toString();
}

export const KAKAO_SESSION_COOKIE = "aig7-kakao-session";
export const KAKAO_STATE_COOKIE = "aig7-kakao-state";
export const KAKAO_SESSION_MAX_AGE = 30 * 24 * 60 * 60;

function sessionKey(): Buffer {
  const material =
    (process.env.KAKAO_SESSION_SECRET ?? "").trim() ||
    kakaoRestApiKey() ||
    "aig7-kakao-unconfigured";
  return createHash("sha256").update(`aig7-kakao-session:${material}`).digest();
}

export interface KakaoUser {
  id: string;
  nickname: string;
}

export function createKakaoSessionToken(user: KakaoUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      id: user.id,
      nickname: user.nickname.slice(0, 50),
      exp: Math.floor(Date.now() / 1000) + KAKAO_SESSION_MAX_AGE,
    }),
  ).toString("base64url");
  const sig = createHmac("sha256", sessionKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyKakaoSessionToken(token: string | undefined): KakaoUser | null {
  if (!token || !kakaoRestApiKey()) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", sessionKey()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      id?: unknown;
      nickname?: unknown;
      exp?: unknown;
    };
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000) return null;
    if (typeof data.id !== "string" || !data.id) return null;
    return {
      id: data.id,
      nickname: typeof data.nickname === "string" && data.nickname ? data.nickname : "카카오 사용자",
    };
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export function kakaoUserFromRequest(request: Request): KakaoUser | null {
  return verifyKakaoSessionToken(readCookie(request, KAKAO_SESSION_COOKIE));
}

export function cookieHeader(name: string, value: string, maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function newKakaoState(): string {
  return randomBytes(24).toString("base64url");
}

export function statesMatch(a: string | undefined, b: string | null): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
