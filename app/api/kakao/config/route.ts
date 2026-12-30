import { NextResponse } from "next/server";
import {
  kakaoJavascriptKey,
  kakaoRestApiKey,
  kakaoUserFromRequest,
} from "@/lib/kakao-auth";

export const dynamic = "force-dynamic";

// 클라이언트용 카카오 설정. JavaScript 키는 공개용 키라 그대로 내려줘도 되지만
// (카카오 콘솔의 도메인 제한으로 보호), REST API 키는 절대 내려주지 않는다.
export async function GET(request: Request) {
  const user = kakaoUserFromRequest(request);
  return NextResponse.json(
    {
      loginConfigured: kakaoRestApiKey() !== null,
      shareConfigured: kakaoJavascriptKey() !== null,
      javascriptKey: kakaoJavascriptKey(),
      user: user ? { nickname: user.nickname } : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
