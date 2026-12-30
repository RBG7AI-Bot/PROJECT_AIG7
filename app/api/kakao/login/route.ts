import { NextResponse } from "next/server";
import {
  KAKAO_STATE_COOKIE,
  cookieHeader,
  kakaoRedirectUri,
  kakaoRestApiKey,
  newKakaoState,
} from "@/lib/kakao-auth";

export const dynamic = "force-dynamic";

// 카카오 로그인 시작: 키가 없으면 설정 안내 토스트용 파라미터와 함께 홈으로.
export async function GET(request: Request) {
  const home = new URL("/", request.url);
  const clientId = kakaoRestApiKey();
  if (!clientId) {
    home.searchParams.set("kakao", "setup");
    return NextResponse.redirect(home);
  }
  const state = newKakaoState();
  const authorize = new URL("https://kauth.kakao.com/oauth/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("redirect_uri", kakaoRedirectUri(request));
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("state", state);
  const res = NextResponse.redirect(authorize);
  res.headers.set("Set-Cookie", cookieHeader(KAKAO_STATE_COOKIE, state, 10 * 60));
  return res;
}
