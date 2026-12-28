import { NextResponse } from "next/server";
import {
  isAdminRequest,
  isStorageConfigured,
  saveSettings,
} from "@/lib/admin";
import { allowedModels } from "@/lib/server";

export const dynamic = "force-dynamic";

// 기본 모델·시스템 프롬프트·인사말만 저장한다. API 키는 여기서 다루지 않는다.
export async function POST(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json(
      { error: "로그인이 필요해요." },
      { status: 401 },
    );
  }
  if (!isStorageConfigured()) {
    return NextResponse.json(
      {
        error:
          "저장소가 연결되지 않아 설정을 저장할 수 없어요. Upstash Redis를 연결한 뒤 다시 시도해주세요.",
      },
      { status: 503 },
    );
  }
  const body = (await request.json().catch(() => null)) as {
    defaultModel?: unknown;
    systemPrompt?: unknown;
    greeting?: unknown;
  } | null;
  const defaultModel =
    typeof body?.defaultModel === "string" ? body.defaultModel : "";
  const systemPrompt =
    typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";
  const greeting =
    typeof body?.greeting === "string" ? body.greeting.trim() : "";
  if (defaultModel && !allowedModels().includes(defaultModel)) {
    return NextResponse.json(
      { error: "선택할 수 없는 모델이에요." },
      { status: 400 },
    );
  }
  if (systemPrompt.length > 2000 || greeting.length > 200) {
    return NextResponse.json(
      { error: "입력이 너무 길어요." },
      { status: 400 },
    );
  }
  try {
    await saveSettings({ defaultModel, systemPrompt, greeting });
  } catch (err) {
    console.error("관리자 설정 저장 실패", err);
    return NextResponse.json({ error: "저장하지 못했어요." }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
