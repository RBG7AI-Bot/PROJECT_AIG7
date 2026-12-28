import { NextResponse } from "next/server";
import { allowedModels, hasRedis, isRateLimited, redis } from "@/lib/server";

export async function POST(request: Request) {
  if (await isRateLimited(request, "feedback")) {
    return NextResponse.json(
      { error: "잠시 후 다시 시도해주세요." },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    rating?: unknown;
    model?: unknown;
  } | null;
  const rating = body?.rating;
  const model = body?.model;
  if (
    (rating !== "up" && rating !== "down") ||
    typeof model !== "string" ||
    !allowedModels().includes(model)
  ) {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않아요." },
      { status: 400 },
    );
  }

  // 대화 내용은 받지 않고 모델별 평가 횟수만 남긴다.
  try {
    if (hasRedis) {
      await redis([["HINCRBY", "aig7:feedback", `${model}:${rating}`, 1]]);
    } else {
      console.log("feedback", JSON.stringify({ model, rating }));
    }
  } catch (err) {
    console.error("feedback 저장 실패", err);
    return NextResponse.json({ error: "저장하지 못했어요." }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
