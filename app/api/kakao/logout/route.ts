import { NextResponse } from "next/server";
import { KAKAO_SESSION_COOKIE, cookieHeader } from "@/lib/kakao-auth";

export const dynamic = "force-dynamic";

// 이 사이트에서만 로그아웃한다 (카카오 앱 연결 해제는 하지 않음).
export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", cookieHeader(KAKAO_SESSION_COOKIE, "", 0));
  return res;
}
