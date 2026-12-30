import { NextResponse } from "next/server";
import {
  buildImageQuery,
  isImageTopic,
  searchFreeImages,
} from "@/lib/free-images";
import { isRateLimited } from "@/lib/server";

// 여행·장소 질문에 붙일 무료(CC) 이미지를 키 없이 가져온다(Openverse).
// 주제가 아니거나 실패하면 빈 배열이라 답변에는 아무 영향이 없다.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (!q || q.length > 200 || !isImageTopic(q)) {
    return NextResponse.json({ images: [] });
  }
  if (await isRateLimited(request, "images", 20)) {
    return NextResponse.json({ images: [] });
  }
  const images = await searchFreeImages(buildImageQuery(q));
  return NextResponse.json(
    { images },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
