import { NextResponse } from "next/server";
import { allowedModels } from "@/lib/server";

// 환경 변수를 빌드 시점이 아니라 요청 시점에 읽는다.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ models: allowedModels() });
}
