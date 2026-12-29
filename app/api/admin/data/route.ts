import { NextResponse } from "next/server";
import {
  getAdminData,
  getSettings,
  isAdminConfigured,
  isAdminRequest,
  isStorageConfigured,
} from "@/lib/admin";
import { allowedModels } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAdminConfigured()) {
    // 비밀번호가 없으면 설정 안내만 보여주고 데이터는 노출하지 않는다.
    return NextResponse.json({
      configured: false,
      storageConfigured: isStorageConfigured(),
    });
  }
  if (!isAdminRequest(request)) {
    return NextResponse.json(
      {
        configured: true,
        storageConfigured: isStorageConfigured(),
        error: "로그인이 필요해요.",
      },
      { status: 401 },
    );
  }
  const [data, settings] = await Promise.all([getAdminData(), getSettings()]);
  const { models: statsModels, storage: _storage, ...rest } = data;
  return NextResponse.json({
    configured: true,
    storage: isStorageConfigured(),
    ...rest,
    statsModels,
    settings,
    models: allowedModels(settings.defaultModel),
  });
}
