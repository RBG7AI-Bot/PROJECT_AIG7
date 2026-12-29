import { NextResponse } from "next/server";
import { getSettings } from "@/lib/admin";
import {
  allowedModels,
  cloudflareAccountId,
  cloudflareApiToken,
} from "@/lib/server";

// 환경 변수와 관리자 설정을 빌드 시점이 아니라 요청 시점에 읽는다.
export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await getSettings();
  return NextResponse.json({
    models: allowedModels(settings.defaultModel),
    greeting: settings.greeting || undefined,
    // 이미지 생성·편집(Cloudflare Workers AI) 사용 가능 여부
    imageConfigured: Boolean(cloudflareAccountId() && cloudflareApiToken()),
  });
}
