import { NextResponse } from "next/server";
import { isImageTopic, searchFreeImages } from "@/lib/free-images";
import { isRateLimited } from "@/lib/server";

// 질문·답변에 맞는 관련 이미지를 가져온다.
// Google Custom Search가 설정돼 있으면 1순위, 아니면 Wikimedia Commons.
// 답변 속 추천 지명을 기준으로 검색하고, 확실하지 않으면 빈 배열이다.
async function handle(request: Request, question: string, answer?: string) {
  if (!question || question.length > 200 || !isImageTopic(question)) {
    return NextResponse.json({ images: [] });
  }
  if (await isRateLimited(request, "images", 20)) {
    return NextResponse.json({ images: [] });
  }
  const images = await searchFreeImages(question, answer);
  return NextResponse.json({ images });
}

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  return handle(request, q);
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    q?: unknown;
    answer?: unknown;
  } | null;
  const q = typeof body?.q === "string" ? body.q.trim() : "";
  const answer =
    typeof body?.answer === "string" ? body.answer.slice(0, 8000) : undefined;
  return handle(request, q, answer);
}
