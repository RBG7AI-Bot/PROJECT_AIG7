import { NextResponse } from "next/server";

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
    return NextResponse.json({ reply: DEMO_REPLY, demo: true });
  }

  const model = process.env.OPENROUTER_MODEL?.trim() || "openrouter/free";

  try {
    const upstream = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            ...messages.slice(-20),
          ],
        }),
      },
    );

    if (!upstream.ok) {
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

    const data = (await upstream.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = data.choices?.[0]?.message?.content?.trim();

    if (!reply) {
      return NextResponse.json(
        { error: "AI 답변을 받지 못했어요. 다시 시도해주세요." },
        { status: 502 },
      );
    }

    return NextResponse.json({ reply });
  } catch {
    return NextResponse.json(
      { error: "AI 서비스에 연결하지 못했어요. 잠시 후 다시 시도해주세요." },
      { status: 502 },
    );
  }
}
