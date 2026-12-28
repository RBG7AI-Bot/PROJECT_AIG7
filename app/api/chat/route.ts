import { NextResponse } from "next/server";
import { buildNaverSearchContext } from "@/lib/naver-search";

type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
};

const SYSTEM_PROMPT =
  "당신은 PROJECT AIG7의 친절한 AI 챗봇입니다. 한국어로 자연스럽고 명확하게 답하세요. 사용자가 다른 언어로 말하면 그 언어로 답하세요.";

const DEMO_REPLY =
  "지금은 데모 모드예요. 아직 실제 AI가 연결되지 않았어요.\n\n" +
  "Vercel 프로젝트 설정(Settings > Environment Variables)에 OPENROUTER_API_KEY를 등록하고 다시 배포하면, 그때부터 실제 AI 답변이 시작됩니다. " +
  "키는 https://openrouter.ai/keys 에서 발급받을 수 있어요.\n\n" +
  "그동안 화면과 대화 흐름은 이렇게 동작하는지 확인해보세요!";

function textStreamResponse(stream: ReadableStream<Uint8Array>) {
  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function POST(request: Request) {
  let body: { messages?: ChatMessage[] };
  try {
    body = (await request.json()) as { messages?: ChatMessage[] };
  } catch {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않아요." },
      { status: 400 },
    );
  }

  const messages = Array.isArray(body.messages)
    ? body.messages.filter(
        (m) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim().length > 0,
      )
    : [];

  if (messages.length === 0) {
    return NextResponse.json(
      { error: "메시지가 비어 있어요." },
      { status: 400 },
    );
  }

  const apiKey = (
    process.env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_key
  )?.trim();
  if (!apiKey) {
    // 데모 모드: 키가 없어도 배포된 앱이 끝까지 동작하도록 안내 답변을 돌려준다.
    const encoder = new TextEncoder();
    return textStreamResponse(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(DEMO_REPLY));
          controller.close();
        },
      }),
    );
  }

  // 기본 모델: OpenRouter 무료 모델 중 한국어 대화 품질과 컨텍스트(1M)가 좋은 GLM 5.3.
  // OPENROUTER_MODEL 환경 변수로 언제든 바꿀 수 있다.
  const model = process.env.OPENROUTER_MODEL?.trim() || "z-ai/glm-5.3:free";
  const FALLBACK_MODEL = "openrouter/free";

  // 네이버 검색 키가 등록돼 있으면 최신 질문으로 검색해 근거를 붙인다.
  // 키가 없거나 검색이 실패하면 null이라 기존 동작 그대로 진행된다.
  const latestUserMessage = [...messages]
    .reverse()
    .find((m) => m.role === "user");
  const searchContext = latestUserMessage
    ? await buildNaverSearchContext(latestUserMessage.content)
    : null;
  const systemPrompt = searchContext
    ? `${SYSTEM_PROMPT}\n\n${searchContext}`
    : SYSTEM_PROMPT;

  const requestUpstream = (modelId: string) =>
    fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: modelId,
        stream: true,
        messages: [
          { role: "system", content: systemPrompt },
          ...messages.slice(-20),
        ],
      }),
    });

  let upstream: Response;
  try {
    upstream = await requestUpstream(model);
    // 무료 모델은 업스트림 혼잡·한도 초과로 실패할 수 있어, 그럴 땐
    // 무료 모델 라우터(openrouter/free)로 한 번 더 시도해 답변이 끊기지 않게 한다.
    // 키 자체가 잘못된 경우(401/403)는 재시도해도 같으므로 바로 오류로 넘긴다.
    if (
      (!upstream.ok || !upstream.body) &&
      upstream.status !== 401 &&
      upstream.status !== 403 &&
      model !== FALLBACK_MODEL
    ) {
      upstream = await requestUpstream(FALLBACK_MODEL);
    }
  } catch {
    if (model === FALLBACK_MODEL) {
      return NextResponse.json(
        { error: "AI 서비스에 연결하지 못했어요. 잠시 후 다시 시도해주세요." },
        { status: 502 },
      );
    }
    try {
      upstream = await requestUpstream(FALLBACK_MODEL);
    } catch {
      return NextResponse.json(
        { error: "AI 서비스에 연결하지 못했어요. 잠시 후 다시 시도해주세요." },
        { status: 502 },
      );
    }
  }

  if (!upstream.ok || !upstream.body) {
    // 업스트림 오류 본문은 키 등 민감 정보가 섞일 수 있어 그대로 노출하지 않는다.
    return NextResponse.json(
      {
        error:
          upstream.status === 401 || upstream.status === 403
            ? "API 키가 올바르지 않은 것 같아요. Vercel 환경 변수 OPENROUTER_API_KEY를 확인해주세요."
            : "AI 서비스에서 오류가 발생했어요. 잠시 후 다시 시도해주세요.",
      },
      { status: 502 },
    );
  }

  // OpenRouter의 SSE 스트림을 plain text 스트림으로 변환해 그대로 흘려보낸다.
  const upstreamBody = upstream.body;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstreamBody.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let sentAny = false;
      let streamError = false;

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") return;
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string | null } }>;
            error?: unknown;
          };
          if (parsed.error) {
            streamError = true;
            return;
          }
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            sentAny = true;
            controller.enqueue(encoder.encode(delta));
          }
        } catch {
          // 파싱할 수 없는 줄은 건너뛴다.
        }
      };

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) handleLine(line);
        }
        buffer += decoder.decode();
        if (buffer) handleLine(buffer);
      } catch {
        streamError = true;
      }

      if (!sentAny) {
        controller.enqueue(
          encoder.encode(
            "AI 답변을 받지 못했어요. 잠시 후 다시 시도해주세요.",
          ),
        );
      } else if (streamError) {
        controller.enqueue(
          encoder.encode(
            "\n\n(답변을 받는 중에 연결이 끊겼어요. 다시 시도해주세요.)",
          ),
        );
      }
      controller.close();
    },
  });

  return textStreamResponse(stream);
}
