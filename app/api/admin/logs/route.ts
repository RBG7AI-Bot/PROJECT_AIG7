import { NextResponse } from "next/server";
import {
  clearLogs,
  deleteLog,
  isAdminRequest,
  isStorageConfigured,
} from "@/lib/admin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json(
      { error: "로그인이 필요해요." },
      { status: 401 },
    );
  }
  if (!isStorageConfigured()) {
    return NextResponse.json(
      { error: "저장소가 연결되지 않았어요." },
      { status: 503 },
    );
  }
  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    id?: unknown;
  } | null;
  try {
    if (body?.action === "clear") {
      await clearLogs();
    } else if (body?.action === "delete" && typeof body.id === "string") {
      await deleteLog(body.id);
    } else {
      return NextResponse.json(
        { error: "요청 형식이 올바르지 않아요." },
        { status: 400 },
      );
    }
  } catch (err) {
    console.error("관리자 로그 삭제 실패", err);
    return NextResponse.json({ error: "삭제하지 못했어요." }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
