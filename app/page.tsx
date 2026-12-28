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
    "안녕하세요! 👋 PROJECT AIG7 챗봇이에요.\n궁금한 건 뭐든 편하게 물어보세요. 함께 이야기해요! 🌸",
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
    // 답변이 흘러 들어올 빈 말풍선을 먼저 만들어 둔다.
    setMessages([...nextMessages, { role: "assistant", content: "" }]);
    setInput("");
    setLoading(true);

    const updateLast = (update: (m: Message) => Message) =>
      setMessages((prev) =>
        prev.map((m, i) => (i === prev.length - 1 ? update(m) : m)),
      );

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages
            .filter((m) => !m.error && m.content.trim().length > 0)
            .map(({ role, content }) => ({ role, content })),
        }),
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error ?? "서버 응답을 받지 못했어요.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let received = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) {
          received += chunk;
          updateLast((m) => ({ ...m, content: m.content + chunk }));
        }
      }
      const tail = decoder.decode();
      if (tail) {
        received += tail;
        updateLast((m) => ({ ...m, content: m.content + tail }));
      }

      if (!received.trim()) {
        throw new Error("AI 답변을 받지 못했어요. 다시 시도해주세요.");
      }
    } catch (err) {
      updateLast((m) => ({
        role: "assistant",
        error: true,
        content: m.content
          ? `${m.content}\n\n(답변을 받는 중에 문제가 생겼어요.)`
          : err instanceof Error
            ? `죄송해요, 문제가 생겼어요. ${err.message}`
            : "죄송해요, 문제가 생겼어요. 잠시 후 다시 시도해주세요.",
      }));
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
        <span className="badge">🌸 AI CHATBOT</span>
        <h1>PROJECT AIG7</h1>
        <p>궁금한 건 뭐든 편하게 물어보세요</p>
      </header>

      <div className="message-list" ref={listRef} aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={`message-row ${m.role}`}>
            <div className={`bubble${m.error ? " error" : ""}`}>
              {m.content ? (
                m.content
              ) : (
                <span className="typing" aria-label="답변 작성 중">
                  <span />
                  <span />
                  <span />
                </span>
              )}
            </div>
          </div>
        ))}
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
          placeholder="궁금한 걸 적어보세요 💬"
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
