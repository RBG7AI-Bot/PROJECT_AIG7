import { NextResponse } from "next/server";
import { recordVisit } from "@/lib/admin";

export const dynamic = "force-dynamic";

// 익명 방문 통계 수집. IP는 저장하지 않는다.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    id?: unknown;
  } | null;
  await recordVisit({
    visitorId: body?.id,
    userAgent: request.headers.get("user-agent") ?? "",
    country: request.headers.get("x-vercel-ip-country"),
  });
  return new NextResponse(null, { status: 204 });
}
