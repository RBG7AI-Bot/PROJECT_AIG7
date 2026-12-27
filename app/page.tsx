"use client";

import { useEffect, useRef, useState } from "react";

type Message = {
  role: "user" | "assistant";
  content: string;
  error?: boolean;
};

const WELCOME: Message = {
  role: "assistant",
  content:
    "안녕하세요! PROJECT AIG7 챗봇입니다. 무엇이든 물어보세요.\n\n아직 API 키가 연결되지 않았다면 데모 모드로 답해드리고, 키를 설정하면 실제 AI 답변이 시작됩니다.",
};

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading]);

  async function send() {
    const text = input.trim();
    if (!text || loading) return;

    const nextMessages: Message[] = [
      ...messages,
      { role: "user", content: text },
    ];
    setMessages(nextMessages);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages
            .filter((m) => !m.error)
            .map(({ role, content }) => ({ role, content })),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        reply?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.reply) {
        throw new Error(data?.error ?? "서버 응답을 받지 못했어요.");
      }

      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: data.reply as string },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          error: true,
          content:
            err instanceof Error
              ? `죄송해요, 문제가 생겼어요. ${err.message}`
              : "죄송해요, 문제가 생겼어요. 잠시 후 다시 시도해주세요.",
        },
      ]);
    } finally {
      setLoading(false);
      textareaRef.current?.focus();
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <main className="chat-shell">
      <header className="chat-header">
        <span className="badge">AI CHATBOT</span>
        <h1>PROJECT AIG7</h1>
        <p>OpenRouter 기반 AI 챗봇 웹앱</p>
      </header>

      <div className="message-list" ref={listRef} aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={`message-row ${m.role}`}>
            <div className={`bubble${m.error ? " error" : ""}`}>{m.content}</div>
          </div>
        ))}
        {loading && (
          <div className="message-row assistant">
            <div className="bubble" aria-label="답변 작성 중">
              <span className="typing">
                <span />
                <span />
                <span />
              </span>
            </div>
          </div>
        )}
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="메시지를 입력하세요. Enter로 전송, Shift+Enter로 줄바꿈"
          rows={1}
          aria-label="메시지 입력"
        />
        <button
          type="submit"
          className="send-button"
          disabled={loading || input.trim().length === 0}
        >
          {loading ? "전송 중…" : "보내기"}
        </button>
      </form>

      <footer className="chat-footer">
        AI 답변은 부정확할 수 있습니다. 중요한 내용은 꼭 확인하세요.
      </footer>
    </main>
  );
}
