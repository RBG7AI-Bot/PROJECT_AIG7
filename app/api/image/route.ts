import { after, NextResponse } from "next/server";
import { logImageEvent } from "@/lib/admin";
import {
  cloudflareAccountId,
  cloudflareApiToken,
  geminiApiKey,
  geminiModel,
  isRateLimited,
} from "@/lib/server";

// 이미지 생성/편집 (Cloudflare Workers AI)
// - 생성: @cf/black-forest-labs/flux-1-schnell (JSON, prompt+steps)
// - 편집: @cf/black-forest-labs/flux-2-klein-4b (multipart, input_image_0 참조 이미지)
//   기존 SD img2img/inpainting 모델은 2026-11-20 종료돼 FLUX.2 편집을 쓴다.
//   입력 이미지는 512x512보다 작아야 해서 클라이언트에서 줄여 보낸다.
// 무료 한도는 하루 10,000 Neurons로 채팅 모델과 공유된다.
// CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN이 없으면 설정 안내만 돌려준다.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GENERATE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const EDIT_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const MAX_PROMPT_CHARS = 1000;
const MAX_IMAGE_DATA_URL_CHARS = 2_600_000;
const IMAGE_DATA_URL_RE =
  /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

const SETUP_GUIDE =
  "이미지 생성·편집은 Cloudflare Workers AI 키가 등록돼 있어야 사용할 수 있어요. " +
  "Cloudflare 대시보드 > Workers AI > Use REST API에서 토큰을 만들고, " +
  "Vercel 환경 변수에 CLOUDFLARE_ACCOUNT_ID와 CLOUDFLARE_API_TOKEN을 등록한 뒤 재배포해주세요.";

type ImageRequest = {
  mode?: string;
  prompt?: string;
  imageDataUrl?: string;
} | null;

// FLUX는 영어 프롬프트에서 더 잘 동작한다. 한국어면 등록된 챗 모델로
// 짧게 번역해 보고, 실패하면 원문을 그대로 쓴다.
async function translatePrompt(prompt: string): Promise<string> {
  if (!/[가-힣]/.test(prompt)) return prompt;
  const instruction =
    "Translate this image prompt into a concise English image-generation prompt. " +
    "Reply with only the English prompt, no quotes or explanation:\n" +
    prompt;
  const candidates: Array<{ url: string; key: string; model: string }> = [];
  const geminiKey = geminiApiKey();
  if (geminiKey) {
    candidates.push({
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      key: geminiKey,
      model: geminiModel(),
    });
  }
  const openRouterKey = (
    process.env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_key
  )?.trim();
  if (openRouterKey) {
    candidates.push({
      url: "https://openrouter.ai/api/v1/chat/completions",
      key: openRouterKey,
      model: "openrouter/free",
    });
  }
  for (const c of candidates) {
    try {
      const res = await fetch(c.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${c.key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: c.model,
          messages: [{ role: "user", content: instruction }],
          max_tokens: 200,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (text && text.length <= MAX_PROMPT_CHARS) return text;
    } catch {
      // 번역 실패 시 원문으로 진행한다.
    }
  }
  return prompt;
}

// Workers AI 이미지 응답: 보통 { result: { image: "<base64>" } } JSON이고,
// 일부 모델은 이미지 바이트를 그대로 돌려준다. 둘 다 받는다.
async function readImageBase64(res: Response): Promise<string | null> {
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.startsWith("image/")) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 ? buf.toString("base64") : null;
  }
  const json = (await res.json().catch(() => null)) as {
    result?: { image?: string };
    image?: string;
  } | null;
  return json?.result?.image ?? json?.image ?? null;
}

export async function POST(request: Request) {
  const accountId = cloudflareAccountId();
  const token = cloudflareApiToken();
  if (!accountId || !token) {
    return NextResponse.json(
      { configured: false, error: SETUP_GUIDE },
      { status: 503 },
    );
  }

  // 이미지 생성은 무료 한도를 빨리 쓰므로 분당 5회로 제한한다.
  if (await isRateLimited(request, "image", 5)) {
    return NextResponse.json(
      { error: "이미지 요청이 너무 많아요. 1분 뒤에 다시 시도해주세요." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  let body: ImageRequest;
  try {
    body = (await request.json()) as ImageRequest;
  } catch {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않아요." },
      { status: 400 },
    );
  }

  const mode = body?.mode === "edit" ? "edit" : "generate";
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return NextResponse.json(
      {
        error:
          mode === "edit"
            ? "어떻게 바꿀지 설명을 입력해주세요."
            : "만들고 싶은 이미지를 설명해주세요.",
      },
      { status: 400 },
    );
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return NextResponse.json(
      { error: `설명은 ${MAX_PROMPT_CHARS}자 이하로 입력해주세요.` },
      { status: 400 },
    );
  }

  let sourceImage: { mime: string; bytes: Buffer } | null = null;
  if (mode === "edit") {
    const dataUrl =
      typeof body?.imageDataUrl === "string" ? body.imageDataUrl : "";
    const match = IMAGE_DATA_URL_RE.exec(dataUrl);
    if (!match || dataUrl.length > MAX_IMAGE_DATA_URL_CHARS) {
      return NextResponse.json(
        { error: "편집할 이미지가 없거나 형식이 올바르지 않아요." },
        { status: 400 },
      );
    }
    sourceImage = {
      mime: `image/${match[1]}`,
      bytes: Buffer.from(match[2], "base64"),
    };
  }

  const model = mode === "edit" ? EDIT_MODEL : GENERATE_MODEL;
  const englishPrompt = await translatePrompt(prompt);
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

  try {
    let res: Response;
    if (mode === "edit" && sourceImage) {
      const form = new FormData();
      form.append(
        "prompt",
        `Edit image 0 as follows, keeping the same subject and composition unless asked otherwise: ${englishPrompt}`,
      );
      form.append(
        "input_image_0",
        new Blob([new Uint8Array(sourceImage.bytes)], {
          type: sourceImage.mime,
        }),
        "input.jpg",
      );
      form.append("width", "1024");
      form.append("height", "1024");
      res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(55_000),
      });
    } else {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt: englishPrompt, steps: 4 }),
        signal: AbortSignal.timeout(55_000),
      });
    }

    if (!res.ok) {
      console.warn("이미지 모델 호출 실패", model, res.status);
      after(() => logImageEvent({ kind: mode, prompt, model, error: true }));
      return NextResponse.json(
        {
          error:
            res.status === 401 || res.status === 403
              ? "Cloudflare 키가 올바르지 않은 것 같아요. Vercel 환경 변수를 확인해주세요."
              : res.status === 429
                ? "오늘의 무료 이미지 한도를 다 썼거나 요청이 몰렸어요. 잠시 후 다시 시도해주세요."
                : "이미지를 만들지 못했어요. 잠시 후 다시 시도해주세요.",
        },
        { status: 502 },
      );
    }

    const base64 = await readImageBase64(res);
    if (!base64) {
      after(() => logImageEvent({ kind: mode, prompt, model, error: true }));
      return NextResponse.json(
        { error: "이미지 결과를 받지 못했어요. 다시 시도해주세요." },
        { status: 502 },
      );
    }

    after(() => logImageEvent({ kind: mode, prompt, model, error: false }));
    return NextResponse.json({
      imageDataUrl: `data:image/jpeg;base64,${base64}`,
      model,
      prompt,
    });
  } catch (err) {
    console.warn("이미지 모델 연결 실패", model, err);
    after(() => logImageEvent({ kind: mode, prompt, model, error: true }));
    return NextResponse.json(
      { error: "이미지 서비스에 연결하지 못했어요. 잠시 후 다시 시도해주세요." },
      { status: 502 },
    );
  }
}
