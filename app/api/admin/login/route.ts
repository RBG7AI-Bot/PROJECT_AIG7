import { NextResponse } from "next/server";
import {
  clearLoginFailures,
  createSessionToken,
  isAdminConfigured,
  isLoginBlocked,
  recordLoginFailure,
  sessionCookieHeader,
  verifyPassword,
} from "@/lib/admin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isAdminConfigured()) {
    return NextResponse.json(
      { error: "ADMIN_PASSWORD가 아직 설정되지 않았어요." },
      { status: 503 },
    );
  }
  if (await isLoginBlocked(request)) {
    return NextResponse.json(
      { error: "로그인 시도가 너무 많아요. 10분 뒤에 다시 시도해주세요." },
      { status: 429 },
    );
  }
  const body = (await request.json().catch(() => null)) as {
    password?: unknown;
  } | null;
  if (!verifyPassword(body?.password)) {
    await recordLoginFailure(request);
    return NextResponse.json(
      { error: "비밀번호가 올바르지 않아요." },
      { status: 401 },
    );
  }
  await clearLoginFailures(request);
  const res = NextResponse.json({ ok: true });
  res.headers.set(
    "Set-Cookie",
    sessionCookieHeader(createSessionToken(), 12 * 60 * 60),
  );
  return res;
}
