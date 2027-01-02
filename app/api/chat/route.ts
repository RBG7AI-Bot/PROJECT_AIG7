import { after, NextResponse } from "next/server";
import { getSettings, logChat } from "@/lib/admin";
import { buildNaverSearchContext } from "@/lib/naver-search";
import {
  allowedModels,
  CLOUDFLARE_PREFIX,
  cloudflareAccountId,
  cloudflareApiToken,
  GEMINI_PREFIX,
  geminiApiKey,
  MUSE_PREFIX,
  museApiKey,
  GROQ_PREFIX,
  groqApiKey,
  isRateLimited,
  OLLAMA_PREFIX,
  ollamaApiKey,
} from "@/lib/server";

type AttachmentInput = {
  kind?: string;
  name?: string;
  dataUrl?: string;
  text?: string;
  truncated?: boolean;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  attachments?: AttachmentInput[];
};

// 검증이 끝난 첨부. 이미지는 data URL, 문서는 추출된 텍스트만 남긴다.
type CleanAttachment =
  | { kind: "image"; name: string; dataUrl: string }
  | { kind: "document"; name: string; text: string; truncated: boolean };

type CleanMessage = {
  role: "user" | "assistant";
  content: string;
  attachments: CleanAttachment[];
};

const SYSTEM_PROMPT =
  "당신은 PROJECT AIG7의 친절한 AI 챗봇입니다. 한국어로 자연스럽고 명확하게 답하세요. 사용자가 다른 언어로 말하면 그 언어로 답하세요.";

// Claude식 구조화 답변 형식. 관리자 커스텀 프롬프트가 있어도 항상 붙는다.
const FORMAT_GUIDE = [
  "답변 형식 지침:",
  "- 비교·추천·여행·계획처럼 구조가 도움이 되는 질문은 먼저 한 줄 결론을 굵게 쓰고, 그다음 마크다운 표로 핵심을 비교한 뒤, 항목별로 짧게 설명하세요.",
  "- 표는 열 3~4개 이내로 간결하게 만들고, 셀 내용은 짧게 쓰세요.",
  "- 확실하지 않은 정보는 추정이라고 밝히고, 마지막에 주의사항이나 확인이 필요한 점을 한 줄로 덧붙이세요.",
  "- 출처를 아는 경우에만 밝히고, 모르는 출처나 링크를 지어내지 마세요.",
  "- 짧은 질문, 인사, 농담, 번역처럼 단순한 요청에는 표 없이 짧고 자연스럽게 답하세요.",
].join("\n");

// 브라우저의 BERT 감정 분석 결과를 답변 톤 지시로 바꾼다.
const SENTIMENT_TONE: Record<string, string> = {
  positive:
    "사용자의 마지막 메시지는 긍정적인 감정으로 분석됐습니다. 밝고 함께 기뻐하는 톤으로 답하세요.",
  negative:
    "사용자의 마지막 메시지는 부정적인 감정으로 분석됐습니다. 먼저 공감하고 위로하는 따뜻한 톤으로 답하세요. 가볍게 넘기거나 과하게 밝게 답하지 마세요.",
  neutral:
    "사용자의 마지막 메시지는 중립적인 감정으로 분석됐습니다. 담백하고 친근한 톤으로 답하세요.",
};

const DEMO_REPLY =
  "지금은 데모 모드예요. 아직 실제 AI가 연결되지 않았어요.\n\n" +
  "Vercel 프로젝트 설정(Settings > Environment Variables)에 OPENROUTER_API_KEY를 등록하고 다시 배포하면, 그때부터 실제 AI 답변이 시작됩니다. " +
  "키는 https://openrouter.ai/keys 에서 발급받을 수 있어요.\n\n" +
  "그동안 화면과 대화 흐름은 이렇게 동작하는지 확인해보세요!";

// 사용자 메시지의 최대 길이와 업스트림에 보낼 최근 메시지 수. 토큰 비용을 제한한다.
// AI 답변은 길 수 있으므로 길이 제한은 사용자 메시지에만 건다.
const MAX_USER_CHARS = 4000;
const MAX_HISTORY = 20;
// 한 질문에 시도할 모델 수와 모델별 응답 대기 시간.
const MAX_ATTEMPTS = 3;
// 첨부 제한. 클라이언트(lib/attachments.ts)와 맞추고 서버에서도 다시 검사한다.
const MAX_ATTACHMENTS_PER_MESSAGE = 4;
const MAX_IMAGE_DATA_URL_CHARS = 2_600_000;
const MAX_DOC_CHARS = 32_000;
const MAX_TOTAL_DOC_CHARS = 70_000;
const IMAGE_DATA_URL_RE =
  /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
// 이미지를 볼 수 있는 OpenRouter 무료 모델. 기본 모델(Gemini)이 이미지를 볼 수 있어
// 먼저 시도하고, 실패하면 이 목록으로 넘어간다. (OpenRouter 모델 목록에서 확인)
const VISION_MODELS = [
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "particle-ai/particle-1:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "openrouter/free",
];
const VISION_CAPABLE = new Set([
  ...VISION_MODELS,
  "particle-ai/particle-1:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
]);
const ATTEMPT_TIMEOUT_MS = 30_000;

function textStreamResponse(
  stream: ReadableStream<Uint8Array>,
  model?: string,
) {
  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      ...(model ? { "X-Model": model } : {}),
    },
  });
}

function singleChunkStream(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

// OpenRouter 스트림의 한 줄("data: {...}")에서 답변 조각만 꺼낸다.
function parseLine(line: string): { delta?: string; error?: boolean } {
  if (!line.startsWith("data:")) return {};
  const payload = line.slice(5).trim();
  if (!payload || payload === "[DONE]") return {};
  try {
    const json = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: string | null } }>;
      // Cloudflare Workers AI 스트림은 {"response": "조각"} 형태다.
      response?: string;
      // Gemini 네이티브 스트림은 candidates[].content.parts[].text 형태다.
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
      error?: unknown;
    };
    if (json.error) return { error: true };
    const geminiText = json.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join("");
    return {
      delta:
        json.choices?.[0]?.delta?.content ?? json.response ?? geminiText ?? "",
    };
  } catch {
    return {};
  }
}

type ChatRequest = {
  messages?: ChatMessage[];
  model?: string;
  sentiment?: { label?: string; score?: number };
  // 카카오톡 등 짧고 빠른 답이 필요한 채널용. 빠른 모델 우선·짧은 프롬프트·
  // 짧은 최대 토큰으로 답한다. 이미지가 있으면 비전 경로를 그대로 쓴다.
  fast?: boolean;
} | null;

const FAST_SYSTEM_PROMPT =
  "당신은 PROJECT AIG7의 친절한 AI 챗봇 꼼꼼이입니다. 한국어로 핵심만 짧게 답하세요. " +
  "표와 긴 서론 없이 900자 이내, 보통 3~6문장 또는 짧은 목록으로 답하고, 확실하지 않은 정보는 추정이라고 밝히세요. " +
  "사용자가 다른 언어로 말하면 그 언어로 답하세요.";
const FAST_MAX_TOKENS = 700;


// 첨부를 검사해 안전한 형태만 남긴다. 문제가 있으면 한국어 오류 문구를 돌려준다.
function cleanAttachments(
  raw: AttachmentInput[] | undefined,
): { attachments: CleanAttachment[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { attachments: [] };
  if (raw.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return {
      error: `파일은 한 번에 ${MAX_ATTACHMENTS_PER_MESSAGE}개까지 첨부할 수 있어요.`,
    };
  }
  const attachments: CleanAttachment[] = [];
  let docChars = 0;
  for (const item of raw) {
    const name = String(item?.name ?? "첨부 파일").slice(0, 120);
    if (item?.kind === "image") {
      const dataUrl = typeof item.dataUrl === "string" ? item.dataUrl : "";
      if (
        dataUrl.length > MAX_IMAGE_DATA_URL_CHARS ||
        !IMAGE_DATA_URL_RE.test(dataUrl)
      ) {
        return { error: "이미지 형식이 올바르지 않거나 너무 커요." };
      }
      attachments.push({ kind: "image", name, dataUrl });
    } else if (item?.kind === "document") {
      const text = typeof item.text === "string" ? item.text : "";
      if (!text.trim()) {
        return { error: `'${name}' 문서 내용이 비어 있어요.` };
      }
      if (text.length > MAX_DOC_CHARS) {
        return { error: `'${name}' 문서가 너무 길어요.` };
      }
      docChars += text.length;
      if (docChars > MAX_TOTAL_DOC_CHARS) {
        return { error: "첨부 문서 전체 분량이 너무 많아요." };
      }
      attachments.push({
        kind: "document",
        name,
        text,
        truncated: Boolean(item.truncated),
      });
    } else {
      return { error: "지원하지 않는 첨부 형식이에요." };
    }
  }
  return { attachments };
}

// 업스트림(OpenRouter/Ollama)에 보낼 메시지 형태로 바꾼다.
// 문서 텍스트는 본문에 붙이고, 이미지는 image_url 파트로 넣는다.
function toUpstreamMessage(message: CleanMessage) {
  const docBlocks = message.attachments
    .filter(
      (a): a is Extract<CleanAttachment, { kind: "document" }> =>
        a.kind === "document",
    )
    .map(
      (a) =>
        `[첨부 문서: ${a.name}]\n${a.text}${
          a.truncated ? "\n(문서가 길어 앞부분만 포함됐습니다.)" : ""
        }\n[/첨부 문서]`,
    );
  const images = message.attachments.filter(
    (a): a is Extract<CleanAttachment, { kind: "image" }> =>
      a.kind === "image",
  );
  const text = [message.content, ...docBlocks].filter(Boolean).join("\n\n");
  if (images.length === 0) {
    return { role: message.role, content: text };
  }
  return {
    role: message.role,
    content: [
      {
        type: "text",
        text: text || "첨부한 이미지를 살펴보고 설명해주세요.",
      },
      ...images.map((a) => ({
        type: "image_url",
        image_url: { url: a.dataUrl },
      })),
    ],
  };
}

export async function POST(request: Request) {
  if (await isRateLimited(request, "chat")) {
    return NextResponse.json(
      { error: "요청이 너무 많아요. 1분 뒤에 다시 시도해주세요." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  let body: ChatRequest;
  try {
    body = (await request.json()) as ChatRequest;
  } catch {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않아요." },
      { status: 400 },
    );
  }

  const rawMessages = Array.isArray(body?.messages)
    ? body.messages
        .filter(
          (m) =>
            m &&
            (m.role === "user" || m.role === "assistant") &&
            typeof m.content === "string" &&
            (m.content.trim().length > 0 ||
              (Array.isArray(m.attachments) && m.attachments.length > 0)),
        )
        .slice(-MAX_HISTORY)
    : [];

  const messages: CleanMessage[] = [];
  for (const m of rawMessages) {
    // 첨부는 사용자 메시지에만 허용한다.
    const cleaned = cleanAttachments(
      m.role === "user" ? m.attachments : undefined,
    );
    if ("error" in cleaned) {
      return NextResponse.json({ error: cleaned.error }, { status: 400 });
    }
    messages.push({
      role: m.role,
      content: m.content,
      attachments: cleaned.attachments,
    });
  }
  const latestAttachments =
    [...messages].reverse().find((m) => m.role === "user")?.attachments ??
    [];
  // 이전 대화의 이미지까지 포함해, 이미지가 하나라도 있으면 비전 모델로 보낸다.
  const hasImages = messages.some((m) =>
    m.attachments.some((a) => a.kind === "image"),
  );
  const fast = body?.fast === true && !hasImages;
  const attachmentMeta = latestAttachments.map((a) => ({
    kind: a.kind,
    name: a.name,
  }));

  if (messages.length === 0) {
    return NextResponse.json(
      { error: "메시지가 비어 있어요." },
      { status: 400 },
    );
  }

  if (
    messages.some(
      (m) => m.role === "user" && m.content.length > MAX_USER_CHARS,
    )
  ) {
    return NextResponse.json(
      { error: `메시지는 ${MAX_USER_CHARS}자 이하로 입력해주세요.` },
      { status: 400 },
    );
  }

  const latestUserMessage = [...messages]
    .reverse()
    .find((m) => m.role === "user");
  const sentimentLabel =
    body?.sentiment?.label && SENTIMENT_TONE[body.sentiment.label]
      ? body.sentiment.label
      : null;

  const apiKey = (
    process.env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_key
  )?.trim();
  const ollamaKey = ollamaApiKey();
  const groqKey = groqApiKey();
  const geminiKey = geminiApiKey();
  const museKey = museApiKey();
  const cfAccountId = cloudflareAccountId();
  const cfToken = cloudflareApiToken();
  const hasCloudflare = Boolean(cfAccountId && cfToken);
  if (!apiKey && !ollamaKey && !groqKey && !hasCloudflare && !geminiKey && !museKey) {
    // 데모 모드: 키가 없어도 배포된 앱이 끝까지 동작하도록 안내 답변을 돌려준다.
    after(() =>
      logChat({
        user: latestUserMessage?.content ?? "",
        reply: DEMO_REPLY,
        selectedModel: body?.model ?? "demo",
        usedModel: "demo",
        sentiment: sentimentLabel,
        fallback: false,
        error: false,
        attachments: attachmentMeta,
      }),
    );
    return textStreamResponse(singleChunkStream(DEMO_REPLY));
  }

  // 네이버 검색 키가 등록돼 있으면 최신 질문으로 검색해 근거를 붙인다.
  // 키가 없거나 검색이 실패하면 null이라 검색 없이 답한다.
  // 관리자 설정(기본 모델·시스템 프롬프트)도 함께 읽는다. 저장소가 없으면 빈 값이다.
  // 빠른 모드는 검색·관리자 설정 조회(Redis)를 건너뛰어 첫 응답을 앞당긴다.
  const [searchContext, settings] = fast
    ? [null, {}]
    : await Promise.all([
        latestUserMessage?.content.trim()
          ? buildNaverSearchContext(latestUserMessage.content)
          : Promise.resolve(null),
        getSettings(),
      ]);
  const sentimentTone = sentimentLabel ? SENTIMENT_TONE[sentimentLabel] : null;
  const systemPrompt = fast
    ? FAST_SYSTEM_PROMPT
    : [
        settings.systemPrompt || SYSTEM_PROMPT,
        FORMAT_GUIDE,
        sentimentTone,
        searchContext,
      ]
        .filter(Boolean)
        .join("\n\n");

  // 기본 모델은 Gemini다. 고른 모델이 실패하면 Gemini → Groq → Cloudflare →
  // OpenRouter 무료 순으로 조용히 넘어간다.
  const models = allowedModels(settings.defaultModel);
  const EXTERNAL_PREFIXES = [OLLAMA_PREFIX, GROQ_PREFIX, CLOUDFLARE_PREFIX, GEMINI_PREFIX, MUSE_PREFIX];
  const isExternal = (m: string) =>
    EXTERNAL_PREFIXES.some((prefix) => m.startsWith(prefix));
  // OpenRouter 키가 없으면 등록된 외부 제공자 모델을 기본으로 쓴다.
  const fallbackSelected = !apiKey
    ? (models.find(isExternal) ?? models[0])
    : models[0];
  const groqListed = models.find((m) => m.startsWith(GROQ_PREFIX));
  const selected =
    fast && groqListed
      ? groqListed
      : body?.model && models.includes(body.model)
        ? body.model
        : fallbackSelected;
  const openRouterModels = models.filter((m) => !isExternal(m));
  type Attempt = {
    provider: "openrouter" | "ollama" | "groq" | "cloudflare" | "gemini" | "muse";
    model: string;
  };
  const attempts: Attempt[] = [];
  if (hasImages && !apiKey && !geminiKey) {
    // 이미지는 비전 모델(OpenRouter/Gemini)로만 처리한다. 키가 없으면 솔직히 알린다.
    after(() =>
      logChat({
        user: latestUserMessage?.content ?? "",
        reply: "",
        selectedModel: selected,
        usedModel: selected,
        sentiment: sentimentLabel,
        fallback: false,
        error: true,
        attachments: attachmentMeta,
      }),
    );
    return NextResponse.json(
      {
        error:
          "이미지 분석은 OpenRouter 또는 Gemini 키가 등록돼 있어야 사용할 수 있어요.",
      },
      { status: 502 },
    );
  }
  // 시도 순서: 고른 모델 → Gemini → Groq → Cloudflare → OpenRouter 무료.
  // 기본 모델이 Gemini라 평소에는 Gemini가 먼저고, 실패하면 Groq,
  // 그다음 하루 한도가 작은 OpenRouter 무료 모델로 넘어간다.
  const addAttempt = (provider: Attempt["provider"], model: string) => {
    if (!attempts.some((a) => a.provider === provider && a.model === model)) {
      attempts.push({ provider, model });
    }
  };
  const listedModel = (prefix: string) =>
    models.find((m) => m.startsWith(prefix))?.slice(prefix.length);
  if (selected.startsWith(GEMINI_PREFIX) && geminiKey) {
    // Gemini는 이미지 입력도 되므로 첨부가 있어도 먼저 시도한다.
    addAttempt("gemini", selected.slice(GEMINI_PREFIX.length));
  } else if (hasImages && geminiKey) {
    // 이미지가 있으면 품질 좋은 Gemini를 무료 비전 모델보다 먼저 시도한다.
    const gemini = listedModel(GEMINI_PREFIX);
    if (gemini) addAttempt("gemini", gemini);
  }
  if (!hasImages) {
    if (selected.startsWith(OLLAMA_PREFIX) && ollamaKey) {
      addAttempt("ollama", selected.slice(OLLAMA_PREFIX.length));
    } else if (selected.startsWith(GROQ_PREFIX) && groqKey) {
      addAttempt("groq", selected.slice(GROQ_PREFIX.length));
    } else if (selected.startsWith(CLOUDFLARE_PREFIX) && hasCloudflare) {
      addAttempt("cloudflare", selected.slice(CLOUDFLARE_PREFIX.length));
    } else if (selected.startsWith(MUSE_PREFIX) && museKey) {
      addAttempt("muse", selected.slice(MUSE_PREFIX.length));
    } else if (apiKey && !isExternal(selected)) {
      // OpenRouter 모델을 직접 골랐으면 그 모델을 먼저 시도한다.
      addAttempt("openrouter", selected);
    }
    // 폴백: Gemini → Groq → Cloudflare (이미 시도한 제공자는 건너뛴다).
    if (geminiKey) {
      const gemini = listedModel(GEMINI_PREFIX);
      if (gemini) addAttempt("gemini", gemini);
    }
    if (groqKey) {
      const groq = listedModel(GROQ_PREFIX);
      if (groq) addAttempt("groq", groq);
    }
    if (hasCloudflare) {
      const cloudflare = listedModel(CLOUDFLARE_PREFIX);
      if (cloudflare) addAttempt("cloudflare", cloudflare);
    }
  }
  if (apiKey) {
    // 이미지가 있으면 이미지를 볼 수 있는 모델로만 시도한다.
    // 텍스트 전용 모델로 보내면 이미지를 무시한 답변이 나오기 때문이다.
    const candidates = hasImages
      ? [
          ...new Set([
            ...(VISION_CAPABLE.has(selected) ? [selected] : []),
            ...VISION_MODELS,
          ]),
        ]
      : [
          ...new Set([
            ...(isExternal(selected) ? [] : [selected]),
            "openrouter/free",
            ...openRouterModels,
          ]),
        ];
    for (const model of candidates) {
      addAttempt("openrouter", model);
    }
  }

  // 모델을 차례로 시도한다. 응답 헤더만으로 성공을 판단하지 않고, 첫 답변
  // 조각이 실제로 도착할 때까지 확인한다. 무료 모델은 스트림 안에서 오류를
  // 보내는 경우가 있어, 그때는 다음 모델로 넘어간다.
  let usedModel = selected;
  let status = 0;
  const encoder = new TextEncoder();

  for (const attempt of attempts.slice(0, hasImages ? 6 : MAX_ATTEMPTS)) {
    if (request.signal.aborted) break;
    // 대기 시간 제한은 첫 답변 조각을 받을 때까지 적용한다.
    // Gemini는 생각(thinking) 단계 때문에 첫 조각이 늦을 수 있어 더 기다린다.
    const timeout = new AbortController();
    const timer = setTimeout(
      () => timeout.abort(),
      fast
        ? 15_000
        : attempt.provider === "gemini" || attempt.provider === "muse"
          ? 60_000
          : ATTEMPT_TIMEOUT_MS,
    );
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const upstreamMessages = [
        { role: "system", content: systemPrompt },
        ...messages.map(toUpstreamMessage),
      ];
      // Cloudflare Workers AI는 content가 문자열이어야 한다.
      const textMessages = upstreamMessages.map((m) => ({
        role: m.role,
        content:
          typeof m.content === "string"
            ? m.content
            : m.content
                .filter(
                  (part): part is { type: "text"; text: string } =>
                    part.type === "text",
                )
                .map((part) => part.text)
                .join("\n"),
      }));
      // Gemini는 OpenAI 호환 엔드포인트가 응답하지 않아 네이티브 API를 쓴다.
      const endpoint =
        attempt.provider === "ollama"
          ? "https://ollama.com/v1/chat/completions"
          : attempt.provider === "groq"
            ? "https://api.groq.com/openai/v1/chat/completions"
            : attempt.provider === "cloudflare"
              ? `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/run/${attempt.model}`
              : attempt.provider === "gemini"
                ? `https://generativelanguage.googleapis.com/v1beta/models/${attempt.model}:streamGenerateContent?alt=sse`
                : attempt.provider === "muse"
                  ? "https://api.meta.ai/v1/chat/completions"
                  : "https://openrouter.ai/api/v1/chat/completions";
      const geminiBody = {
        ...(fast
          ? {
              generationConfig: {
                maxOutputTokens: FAST_MAX_TOKENS,
                thinkingConfig: { thinkingBudget: 0 },
              },
            }
          : {}),
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: messages.map((m) => {
          const upstream = toUpstreamMessage(m);
          const parts: Array<Record<string, unknown>> = [];
          if (typeof upstream.content === "string") {
            parts.push({ text: upstream.content });
          } else {
            for (const part of upstream.content) {
              if ("text" in part) {
                parts.push({ text: part.text });
              } else {
                const match = part.image_url.url.match(
                  /^data:([^;]+);base64,(.+)$/,
                );
                if (match) {
                  parts.push({
                    inlineData: { mimeType: match[1], data: match[2] },
                  });
                }
              }
            }
          }
          return {
            role: m.role === "assistant" ? "model" : "user",
            parts,
          };
        }),
      };
      const bearer =
        attempt.provider === "ollama"
          ? ollamaKey
          : attempt.provider === "groq"
            ? groqKey
            : attempt.provider === "cloudflare"
              ? cfToken
              : attempt.provider === "gemini"
                ? geminiKey
                : attempt.provider === "muse"
                  ? museKey
                  : apiKey;
      const res = await fetch(endpoint, {
        method: "POST",
        headers:
          attempt.provider === "gemini"
            ? {
                "x-goog-api-key": geminiKey ?? "",
                "Content-Type": "application/json",
              }
            : {
                Authorization: `Bearer ${bearer}`,
                "Content-Type": "application/json",
              },
        body: JSON.stringify(
          attempt.provider === "cloudflare"
            ? {
                messages: textMessages,
                stream: true,
                max_tokens: fast ? FAST_MAX_TOKENS : 2048,
              }
            : attempt.provider === "gemini"
              ? geminiBody
              : {
                  model: attempt.model,
                  stream: true,
                  messages: upstreamMessages,
                  ...(fast
                    ? {
                        max_completion_tokens: FAST_MAX_TOKENS,
                        // Groq GPT-OSS는 추론 단계를 낮춰야 첫 답이 빨라진다.
                        ...(attempt.provider === "groq"
                          ? { reasoning_effort: "low" }
                          : {}),
                      }
                    : {}),
                },
        ),
        // 클라이언트가 중지하거나 연결을 끊으면 업스트림 요청도 함께 취소한다.
        signal: AbortSignal.any([request.signal, timeout.signal]),
      });
      status = res.status;
      if (!res.ok || !res.body) {
        const errorText = res.body
          ? (await res.text().catch(() => "")).slice(0, 300)
          : "";
        console.warn(
          "모델 호출 실패",
          attempt.provider,
          attempt.model,
          res.status,
          errorText,
        );
        // OpenRouter 키 문제는 다른 모델로 바꿔도 같으므로 멈춘다.
        // Ollama 키 문제는 OpenRouter 폴백으로 넘어가야 하므로 멈추지 않는다.
        if (
          attempt.provider === "openrouter" &&
          (res.status === 401 || res.status === 403)
        ) {
          break;
        }
        continue;
      }

      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullReply = "";
      let upstreamError = false;
      let streamDone = false;

      // 첫 조각이 나올 때까지 읽어 둔다.
      while (!fullReply && !upstreamError && !streamDone) {
        const { done, value } = await reader.read();
        if (done) {
          streamDone = true;
          buffer += decoder.decode();
          const { delta, error } = parseLine(buffer.trim());
          if (error) upstreamError = true;
          if (delta) fullReply += delta;
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const { delta, error } = parseLine(line.trim());
          if (error) upstreamError = true;
          if (delta) fullReply += delta;
        }
      }
      clearTimeout(timer);

      if (upstreamError || !fullReply) {
        console.warn(
          "모델 스트림 오류",
          attempt.provider,
          attempt.model,
          upstreamError ? "error" : "empty",
        );
        await reader.cancel().catch(() => {});
        continue;
      }

      usedModel =
        attempt.provider === "ollama"
          ? `${OLLAMA_PREFIX}${attempt.model}`
          : attempt.provider === "groq"
            ? `${GROQ_PREFIX}${attempt.model}`
            : attempt.provider === "cloudflare"
              ? `${CLOUDFLARE_PREFIX}${attempt.model}`
              : attempt.provider === "gemini"
                ? `${GEMINI_PREFIX}${attempt.model}`
                : attempt.provider === "muse"
                  ? `${MUSE_PREFIX}${attempt.model}`
                  : attempt.model;
      const activeReader = reader;
      const firstChunk = fullReply;
      let restBuffer = buffer;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          let reply = firstChunk;
          let errored = false;
          const emit = (line: string) => {
            const { delta, error } = parseLine(line.trim());
            if (error) errored = true;
            if (delta) {
              reply += delta;
              controller.enqueue(encoder.encode(delta));
            }
          };
          try {
            controller.enqueue(encoder.encode(firstChunk));
            if (!streamDone) {
              while (true) {
                const { done, value } = await activeReader.read();
                if (done) break;
                restBuffer += decoder.decode(value, { stream: true });
                const lines = restBuffer.split("\n");
                restBuffer = lines.pop() ?? "";
                lines.forEach(emit);
              }
              emit(restBuffer + decoder.decode());
            }
            if (errored) throw new Error("upstream stream error");
            controller.close();
            after(() =>
              logChat({
                user: latestUserMessage?.content ?? "",
                reply,
                selectedModel: selected,
                usedModel,
                sentiment: sentimentLabel,
                fallback: usedModel !== selected,
                error: false,
                attachments: attachmentMeta,
              }),
            );
          } catch (err) {
            after(() =>
              logChat({
                user: latestUserMessage?.content ?? "",
                reply,
                selectedModel: selected,
                usedModel,
                sentiment: sentimentLabel,
                fallback: usedModel !== selected,
                error: true,
                attachments: attachmentMeta,
              }),
            );
            try {
              controller.error(err);
            } catch {
              // 이미 취소된 스트림이면 처리할 것이 없다.
            }
          }
        },
        cancel(reason) {
          return activeReader.cancel(reason).catch(() => {});
        },
      });
      return textStreamResponse(stream, usedModel);
    } catch (err) {
      console.warn(
        "모델 연결 실패",
        attempt.provider,
        attempt.model,
        err instanceof Error ? err.name : "unknown",
      );
      await reader?.cancel().catch(() => {});
    } finally {
      clearTimeout(timer);
    }
  }

  after(() =>
    logChat({
      user: latestUserMessage?.content ?? "",
      reply: "",
      selectedModel: selected,
      usedModel: selected,
      sentiment: sentimentLabel,
      fallback: false,
      error: true,
      attachments: attachmentMeta,
    }),
  );
  // 업스트림 오류 본문은 키 등 민감 정보가 섞일 수 있어 그대로 노출하지 않는다.
  return NextResponse.json(
    {
      error:
        status === 401 || status === 403
          ? "API 키가 올바르지 않은 것 같아요. Vercel 환경 변수를 확인해주세요."
          : hasImages
            ? "지금은 이미지를 분석할 수 있는 무료 모델이 모두 바빠요. 잠시 후 다시 시도해주세요."
            : "AI 서비스에서 오류가 발생했어요. 잠시 후 다시 시도해주세요.",
    },
    { status: 502 },
  );
}
