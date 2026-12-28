import { NextResponse } from "next/server";
import { sessionCookieHeader } from "@/lib/admin";

export const dynamic = "force-dynamic";

export function POST() {
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", sessionCookieHeader("", 0));
  return res;
}
