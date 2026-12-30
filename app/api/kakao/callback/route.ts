import { NextResponse } from "next/server";
import {
  KAKAO_SESSION_COOKIE,
  KAKAO_SESSION_MAX_AGE,
  KAKAO_STATE_COOKIE,
  cookieHeader,
  createKakaoSessionToken,
  kakaoClientSecret,
  kakaoRedirectUri,
  kakaoRestApiKey,
  readCookie,
  statesMatch,
} from "@/lib/kakao-auth";

export const dynamic = "force-dynamic";

// 카카오 로그인 콜백: 인가 코드 → 토큰 교환 → 사용자 정보 → 서명 쿠키 세션.
// 인가 코드·토큰·키 값은 로그에 남기지 않는다.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const home = new URL("/", request.url);
  const fail = () => {
    home.searchParams.set("kakao", "error");
    const res = NextResponse.redirect(home);
    res.headers.set("Set-Cookie", cookieHeader(KAKAO_STATE_COOKIE, "", 0));
    return res;
  };

  const clientId = kakaoRestApiKey();
  const code = url.searchParams.get("code");
  if (!clientId || !code) return fail();
  if (!statesMatch(readCookie(request, KAKAO_STATE_COOKIE), url.searchParams.get("state"))) {
    return fail();
  }

  try {
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: kakaoRedirectUri(request),
      code,
    });
    const secret = kakaoClientSecret();
    if (secret) tokenBody.set("client_secret", secret);

    const tokenRes = await fetch("https://kauth.kakao.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: tokenBody,
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) {
      console.warn(`[kakao] token exchange HTTP ${tokenRes.status}`);
      return fail();
    }
    const token = (await tokenRes.json()) as { access_token?: unknown };
    if (typeof token.access_token !== "string" || !token.access_token) return fail();

    const meRes = await fetch("https://kapi.kakao.com/v2/user/me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!meRes.ok) {
      console.warn(`[kakao] user/me HTTP ${meRes.status}`);
      return fail();
    }
    const me = (await meRes.json()) as {
      id?: unknown;
      properties?: { nickname?: unknown };
      kakao_account?: { profile?: { nickname?: unknown } };
    };
    if (typeof me.id !== "number" && typeof me.id !== "string") return fail();
    const nickname =
      (typeof me.kakao_account?.profile?.nickname === "string" &&
        me.kakao_account.profile.nickname) ||
      (typeof me.properties?.nickname === "string" && me.properties.nickname) ||
      "카카오 사용자";

    home.searchParams.set("kakao", "login");
    const res = NextResponse.redirect(home);
    res.headers.append(
      "Set-Cookie",
      cookieHeader(
        KAKAO_SESSION_COOKIE,
        createKakaoSessionToken({ id: String(me.id), nickname }),
        KAKAO_SESSION_MAX_AGE,
      ),
    );
    res.headers.append("Set-Cookie", cookieHeader(KAKAO_STATE_COOKIE, "", 0));
    return res;
  } catch {
    console.warn("[kakao] callback failed");
    return fail();
  }
}
