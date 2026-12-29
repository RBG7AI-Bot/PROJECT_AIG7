"use client";

import {
  type ComponentPropsWithoutRef,
  useEffect,
  useRef,
  useState,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import {
  DOC_ACCEPT,
  IMAGE_ACCEPT,
  MAX_ATTACHMENTS,
  processFiles,
  type Attachment,
} from "@/lib/attachments";
import {
  analyzeSentiment,
  isSentimentModelReady,
  preloadSentimentModel,
  type Sentiment,
} from "@/lib/sentiment";

type Message = {
  role: "user" | "assistant";
  content: string;
  error?: boolean;
  stopped?: boolean;
  model?: string;
  rating?: "up" | "down";
  sentiment?: Sentiment | "pending";
  attachments?: Attachment[];
};

const SENTIMENT_BADGE: Record<Sentiment["label"], string> = {
  positive: "😊 긍정",
  neutral: "😐 중립",
  negative: "😢 부정",
};

type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
};

const STORAGE_KEY = "aig7-conversations-v1";
const MODEL_KEY = "aig7-model";
const NEW_TITLE = "새 대화";
const MAX_CONVERSATIONS = 30;
const MAX_INPUT_CHARS = 4000;

const EXAMPLES = [
  "이 챗봇으로 무엇을 할 수 있나요?",
  "간단한 자기소개 글을 써줘",
  "오늘 저녁 메뉴 세 가지 추천해줘",
  "'만나서 반갑습니다'를 영어로 번역해줘",
];

function createConversation(): Conversation {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: NEW_TITLE,
    messages: [],
    updatedAt: Date.now(),
  };
}

function loadState(): { conversations: Conversation[]; activeId: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
      conversations?: Conversation[];
      activeId?: string;
    } | null;
    const conversations = (saved?.conversations ?? [])
      .filter(
        (c) => c && typeof c.id === "string" && Array.isArray(c.messages),
      )
      .map((c) => ({
        ...c,
        // 분석 중 상태로 저장된 배지는 새로고침 후에도 남지 않게 지운다.
        messages: c.messages.map((m) =>
          m.sentiment === "pending" ? { ...m, sentiment: undefined } : m,
        ),
      }));
    if (conversations.length > 0) {
      const found = conversations.some((c) => c.id === saved?.activeId);
      return {
        conversations,
        activeId: found ? (saved?.activeId as string) : conversations[0].id,
      };
    }
  } catch {
    // 저장소를 읽을 수 없거나 값이 깨졌으면 새 대화로 시작한다.
  }
  const first = createConversation();
  return { conversations: [first], activeId: first.id };
}

// 말풍선 캐릭터. 눈 애니메이션은 globals.css에서 처리한다.
function Character({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M32 9c14 0 24 9 24 21s-10 21-24 21q-4 0-8-1l-12 7 3-12q-7-6-7-15C8 18 18 9 32 9z" />
      <path className="eyes-dot" d="M23 25v2M41 25v2" strokeWidth="4" />
      <path
        className="eyes-smile"
        d="M19 28q4-6 8 0M37 28q4-6 8 0"
        strokeWidth="3.2"
      />
      <path d="M25 37q7 6 14 0" />
    </svg>
  );
}

function CopyButton({ getText, label }: { getText: () => string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(getText());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 클립보드 권한이 없으면 아무것도 하지 않는다.
    }
  }

  return (
    <button type="button" className="text-button" onClick={() => void copy()}>
      {copied ? "복사됨" : label}
    </button>
  );
}

function CodeBlock({
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const ref = useRef<HTMLPreElement>(null);
  return (
    <div className="code-block">
      <CopyButton label="코드 복사" getText={() => ref.current?.innerText ?? ""} />
      <pre ref={ref} {...props} />
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  pre: CodeBlock,
  a: ({ node: _node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" />
  ),
};

export default function Home() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState("");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [greeting, setGreeting] = useState("무엇을 도와드릴까요?");
  const [search, setSearch] = useState("");
  const [plusOpen, setPlusOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [micSupported, setMicSupported] = useState(false);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState("");
  const [attaching, setAttaching] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // 사용자가 위로 스크롤해 이전 내용을 읽는 중이면 자동 스크롤하지 않는다.
  const stickToBottomRef = useRef(true);

  const active = conversations.find((c) => c.id === activeId);
  const messages = active?.messages ?? [];
  const ready = active !== undefined;

  // localStorage는 브라우저에만 있으므로 첫 렌더 이후에 읽는다.
  useEffect(() => {
    const state = loadState();
    setConversations(state.conversations);
    setActiveId(state.activeId);
  }, []);

  useEffect(() => {
    fetch("/api/models")
      .then((res) => res.json())
      .then((data: { models: string[]; greeting?: string }) => {
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(MODEL_KEY);
        } catch {}
        if (data.greeting) setGreeting(data.greeting);
        setModels(data.models);
        setModel(
          saved && data.models.includes(saved) ? saved : data.models[0],
        );
      })
      // 목록을 못 받으면 선택 상자 없이 서버 기본 모델을 쓴다.
      .catch(() => {});
  }, []);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setMicSupported(
      Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition),
    );
  }, []);

  function startDictation() {
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      | (new () => {
          lang: string;
          interimResults: boolean;
          onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onend: (() => void) | null;
          onerror: (() => void) | null;
          start: () => void;
        })
      | undefined;
    if (!Ctor || listening) return;
    const recognition = new Ctor();
    recognition.lang = "ko-KR";
    recognition.interimResults = false;
    recognition.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? "";
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    setListening(true);
    recognition.start();
  }

  // 감정 분석 모델(BERT)을 한가할 때 미리 받아 둔다. 실패해도 채팅은 그대로.
  useEffect(() => {
    const timer = setTimeout(preloadSentimentModel, 2500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!ready || loading) return;
    // 기록에는 이미지 원본 대신 썸네일만 남긴다. 문서 텍스트는 후속 질문을 위해
    // 남기되, 용량이 넘치면 텍스트 → 썸네일 → 오래된 대화 순으로 덜어낸다.
    const slim = (keepText: boolean, keepThumb: boolean) =>
      conversations.map((c) => ({
        ...c,
        messages: c.messages.map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({
            id: a.id,
            kind: a.kind,
            name: a.name,
            mime: a.mime,
            thumbUrl: keepThumb ? a.thumbUrl : undefined,
            text: keepText ? a.text : undefined,
            truncated: a.truncated,
          })),
        })),
      }));
    const attempts = [
      slim(true, true),
      slim(false, true),
      slim(false, false),
      slim(false, false).slice(0, 5),
    ];
    for (const attempt of attempts) {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ conversations: attempt, activeId }),
        );
        return;
      } catch {
        // 다음 단계로 덜어내며 다시 시도한다.
      }
    }
    // 그래도 저장하지 못해도 대화는 계속할 수 있다.
  }, [conversations, activeId, ready, loading]);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  function updateConversation(
    id: string,
    update: (c: Conversation) => Conversation,
  ) {
    setConversations((prev) => prev.map((c) => (c.id === id ? update(c) : c)));
  }

  async function requestReply(
    id: string,
    history: Message[],
    sentiment?: Sentiment | null,
  ) {
    const controller = new AbortController();
    abortRef.current = controller;
    stickToBottomRef.current = true;
    setLoading(true);
    updateConversation(id, (c) => ({
      ...c,
      messages: [...history, { role: "assistant", content: "" }],
      updatedAt: Date.now(),
    }));

    // 마지막 메시지(작성 중인 답변)만 갱신한다.
    const patchReply = (patch: Partial<Message>) =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === c.messages.length - 1 ? { ...m, ...patch } : m,
        ),
      }));

    let reply = "";
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: model || undefined,
          sentiment: sentiment ?? undefined,
          messages: history
            .filter((m) => !m.error)
            .map((m) => ({
              role: m.role,
              content: m.content,
              // 이미지는 축소본(없으면 썸네일), 문서는 추출 텍스트를 보낸다.
              attachments: m.attachments?.map((a) => ({
                kind: a.kind,
                name: a.name,
                dataUrl: a.dataUrl ?? a.thumbUrl,
                text: a.text,
                truncated: a.truncated,
              })),
            })),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error ?? "서버 응답을 받지 못했어요.");
      }

      patchReply({ model: res.headers.get("X-Model") ?? undefined });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        patchReply({ content: reply });
      }

      if (!reply.trim()) {
        throw new Error("AI 답변을 받지 못했어요. 다시 시도해주세요.");
      }
    } catch (err) {
      if (controller.signal.aborted) {
        patchReply({ content: reply, stopped: true });
      } else {
        // fetch의 네트워크 오류(TypeError)는 브라우저의 영어 문구라 바꿔서 보여준다.
        const reason =
          err instanceof TypeError
            ? "네트워크 연결을 확인하고 다시 시도해주세요."
            : err instanceof Error
              ? err.message
              : "잠시 후 다시 시도해주세요.";
        patchReply({
          error: true,
          content: reply
            ? `${reply}\n\n(답변을 받는 중에 문제가 생겼어요.)`
            : `죄송해요, 문제가 생겼어요. ${reason}`,
        });
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
      textareaRef.current?.focus();
    }
  }

  function selectModel(next: string) {
    setModel(next);
    try {
      localStorage.setItem(MODEL_KEY, next);
    } catch {}
  }

  async function rate(index: number, rating: "up" | "down") {
    if (!active) return;
    const id = active.id;
    const setRating = (value?: "up" | "down") =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === index ? { ...m, rating: value } : m,
        ),
      }));
    setRating(rating);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, model: active.messages[index].model }),
      });
      // 저장에 실패하면 다시 누를 수 있게 되돌린다.
      if (!res.ok) setRating(undefined);
    } catch {
      setRating(undefined);
    }
  }

  async function addFiles(fileList: FileList | File[] | null) {
    const files = fileList ? [...fileList] : [];
    if (files.length === 0 || attaching) return;
    setAttaching(true);
    setAttachError("");
    try {
      const { added, errors } = await processFiles(files, pending.length);
      if (added.length > 0) setPending((prev) => [...prev, ...added]);
      if (errors.length > 0) setAttachError(errors.join(" "));
    } finally {
      setAttaching(false);
    }
  }

  async function send(text: string, attachments: Attachment[] = pending) {
    const content = text.trim();
    if ((!content && attachments.length === 0) || loading || !active) return;

    const id = active.id;
    const history: Message[] = [
      ...active.messages,
      {
        role: "user",
        content,
        sentiment: content ? "pending" : undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
      },
    ];
    const userIndex = history.length - 1;
    if (active.messages.length === 0) {
      const base = content || attachments[0]?.name || NEW_TITLE;
      const title = base.length > 24 ? `${base.slice(0, 24)}…` : base;
      updateConversation(id, (c) => ({ ...c, title }));
    }
    setInput("");
    setPending([]);
    setAttachError("");

    // BERT 감정 분석: 모델이 준비돼 있으면 답변 톤에 반영할 수 있게
    // 짧게 기다리고, 아직이면 채팅을 막지 않고 배지만 나중에 채운다.
    let sentiment: Sentiment | null = null;
    if (content && isSentimentModelReady()) {
      sentiment = await analyzeSentiment(content, { timeoutMs: 1500 });
    }
    const applySentiment = (result: Sentiment | null) =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === userIndex ? { ...m, sentiment: result ?? undefined } : m,
        ),
      }));
    if (sentiment) {
      // requestReply가 history로 화면을 다시 그리므로 거기에도 반영한다.
      history[userIndex] = { ...history[userIndex], sentiment };
    } else if (content) {
      void analyzeSentiment(content, { waitForLoad: true }).then(
        applySentiment,
      );
    }
    void requestReply(id, history, sentiment);
  }

  function retry() {
    if (loading || !active) return;
    // 실패한 답변을 빼고 같은 질문을 다시 보낸다.
    void requestReply(active.id, active.messages.slice(0, -1));
  }

  function startNewChat() {
    if (loading) return;
    setSidebarOpen(false);
    if (active && active.messages.length === 0) return;
    const next = createConversation();
    setConversations((prev) => [next, ...prev].slice(0, MAX_CONVERSATIONS));
    setActiveId(next.id);
    textareaRef.current?.focus();
  }

  function selectChat(id: string) {
    if (loading) return;
    stickToBottomRef.current = true;
    setActiveId(id);
    setSidebarOpen(false);
  }

  function deleteChat(target: Conversation) {
    if (loading) return;
    if (!window.confirm(`'${target.title}' 대화를 삭제할까요?`)) return;
    const rest = conversations.filter((c) => c.id !== target.id);
    const next = rest.length > 0 ? rest : [createConversation()];
    setConversations(next);
    if (target.id === activeId) setActiveId(next[0].id);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  }

  return (
    <div className="app-layout">
      {sidebarOpen && (
        <button
          type="button"
          className="sidebar-scrim"
          aria-label="대화 목록 닫기"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        id="chat-sidebar"
        className={`sidebar${sidebarOpen ? " open" : ""}`}
        aria-label="대화 목록"
      >
        <div className="sidebar-brand">PROJECT AIG7</div>
        <button
          type="button"
          className="new-chat"
          onClick={startNewChat}
          disabled={loading}
        >
          ✎ 새 대화
        </button>
        <div className="sidebar-section">최근 항목</div>
        <ul>
          {[...conversations]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .filter((c) =>
              c.title.toLowerCase().includes(search.trim().toLowerCase()),
            )
            .map((c) => (
              <li key={c.id} className={c.id === activeId ? "active" : ""}>
                <button
                  type="button"
                  className="chat-title"
                  onClick={() => selectChat(c.id)}
                  disabled={loading}
                  aria-current={c.id === activeId}
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  className="chat-delete"
                  onClick={() => deleteChat(c)}
                  disabled={loading}
                  aria-label={`${c.title} 삭제`}
                >
                  ×
                </button>
              </li>
            ))}
        </ul>
        <div className="sidebar-search">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="검색"
            aria-label="대화 검색"
          />
          <button
            type="button"
            className="sidebar-new"
            onClick={startNewChat}
            disabled={loading}
            aria-label="새 대화 시작"
          >
            ✎
          </button>
        </div>
        <p className="sidebar-note">
          대화 목록은 이 브라우저에 저장되며, 서비스 운영을 위해 대화 내용이
          서버에 기록될 수 있습니다.
        </p>
      </aside>

      <main className="chat-shell">
        <header className="chat-header">
          <button
            type="button"
            className="circle-button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-expanded={sidebarOpen}
            aria-controls="chat-sidebar"
            aria-label="대화 목록 열기/닫기"
          >
            ☰
          </button>
          {models.length > 1 ? (
            <select
              className="model-pill"
              aria-label="모델 선택"
              value={model}
              onChange={(e) => selectModel(e.target.value)}
              disabled={loading}
            >
              {models.map((id) => (
                <option key={id} value={id}>
                  ✦ {id}
                </option>
              ))}
            </select>
          ) : (
            <span className="model-pill static">✦ PROJECT AIG7</span>
          )}
          <span className="header-spacer" />
          <span className="header-status" role="status">
            {loading ? "답변 작성 중" : ""}
          </span>
          <button
            type="button"
            className="circle-button"
            onClick={startNewChat}
            disabled={loading}
            aria-label="새 대화"
          >
            ✎
          </button>
        </header>

        {/* 스트리밍 중에는 스크린리더가 조각마다 읽지 않도록 알림을 끈다. */}
        <div
          className="message-list"
          ref={listRef}
          aria-live={loading ? "off" : "polite"}
          aria-busy={loading}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottomRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {ready && messages.length === 0 && (
            <div className="empty-state">
              <Character className="avatar large" />
              <h2>{greeting}</h2>
              <p>아래에서 골라 시작하거나 직접 입력해 주세요.</p>
              <div className="examples">
                {EXAMPLES.map((example) => (
                  <button
                    type="button"
                    key={example}
                    onClick={() => send(example, [])}
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => {
            const isLast = i === messages.length - 1;
            const writing = loading && isLast && m.role === "assistant";
            return (
              <div key={i} className={`message-row ${m.role}`}>
                {m.role === "assistant" && (
                  <Character className="avatar small" />
                )}
                <div
                  className={`bubble${m.error ? " error" : ""}${
                    m.role === "assistant" ? " markdown" : ""
                  }`}
                >
                  {m.role === "user" ? (
                    <>
                      {m.attachments && m.attachments.length > 0 && (
                        <span className="bubble-attachments">
                          {m.attachments.map((a) =>
                            a.kind === "image" && (a.thumbUrl ?? a.dataUrl) ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                key={a.id}
                                src={a.thumbUrl ?? a.dataUrl}
                                alt={a.name}
                                className="bubble-image"
                              />
                            ) : (
                              <span key={a.id} className="file-chip in-bubble">
                                {a.kind === "image" ? "🖼" : "📄"} {a.name}
                              </span>
                            ),
                          )}
                        </span>
                      )}
                      {m.content}
                    </>
                  ) : writing && !m.content ? (
                    <span className="typing" aria-label="답변 작성 중">
                      <span />
                      <span />
                      <span />
                    </span>
                  ) : (
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      rehypePlugins={[rehypeHighlight]}
                      components={MARKDOWN_COMPONENTS}
                    >
                      {m.content}
                    </ReactMarkdown>
                  )}
                  {m.stopped && <p className="note">답변이 중지되었습니다.</p>}
                </div>
                {m.role === "user" && m.sentiment === "pending" && (
                  <span className="sentiment-badge pending">
                    💭 감정 분석 중…
                  </span>
                )}
                {m.role === "user" &&
                  m.sentiment &&
                  m.sentiment !== "pending" && (
                    <span
                      className={`sentiment-badge ${m.sentiment.label}`}
                      title="BERT 감정 분석 결과예요"
                    >
                      {SENTIMENT_BADGE[m.sentiment.label]}{" "}
                      {Math.round(m.sentiment.score * 100)}%
                    </span>
                  )}
                {m.role === "assistant" && !writing && (
                  <div className="message-actions">
                    {m.content && !m.error && (
                      <CopyButton label="복사" getText={() => m.content} />
                    )}
                    {m.model &&
                      !m.error &&
                      (["up", "down"] as const).map((value) => (
                        <button
                          type="button"
                          key={value}
                          className="text-button rating"
                          onClick={() => void rate(i, value)}
                          disabled={m.rating !== undefined}
                          aria-pressed={m.rating === value}
                          aria-label={value === "up" ? "좋아요" : "싫어요"}
                        >
                          {value === "up" ? "👍" : "👎"}
                        </button>
                      ))}
                    {m.model && <span className="model-name">{m.model}</span>}
                    {isLast && (m.error || m.stopped) && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={retry}
                        disabled={loading}
                      >
                        다시 시도
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="composer-wrap">
          {(pending.length > 0 || attachError || attaching) && (
            <div className="attach-preview">
              {pending.map((a) => (
                <span key={a.id} className="attach-chip">
                  {a.kind === "image" && a.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.thumbUrl} alt={a.name} />
                  ) : (
                    <span aria-hidden="true">📄</span>
                  )}
                  <span className="attach-name">
                    {a.name}
                    {a.truncated ? " (앞부분만)" : ""}
                  </span>
                  <button
                    type="button"
                    aria-label={`${a.name} 첨부 취소`}
                    onClick={() =>
                      setPending((prev) => prev.filter((x) => x.id !== a.id))
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              {attaching && <span className="attach-status">파일 읽는 중…</span>}
              {attachError && (
                <span className="attach-error" role="alert">
                  {attachError}
                </span>
              )}
            </div>
          )}
          <input
            ref={imageInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            hidden
            aria-label="사진 또는 이미지 업로드"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            capture="environment"
            hidden
            aria-label="카메라로 찍기"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={docInputRef}
            type="file"
            accept={DOC_ACCEPT}
            multiple
            hidden
            aria-label="문서 업로드"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <div className="plus-wrap">
            <button
              type="button"
              className="plus-button"
              onClick={() => setPlusOpen((open) => !open)}
              aria-expanded={plusOpen}
              aria-label="추가 메뉴"
            >
              +
            </button>
            {plusOpen && (
              <div className="plus-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending.length >= MAX_ATTACHMENTS}
                  onClick={() => {
                    setPlusOpen(false);
                    imageInputRef.current?.click();
                  }}
                >
                  🖼 사진/이미지 업로드
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending.length >= MAX_ATTACHMENTS}
                  onClick={() => {
                    setPlusOpen(false);
                    cameraInputRef.current?.click();
                  }}
                >
                  📷 카메라로 찍기
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending.length >= MAX_ATTACHMENTS}
                  onClick={() => {
                    setPlusOpen(false);
                    docInputRef.current?.click();
                  }}
                >
                  📄 문서 업로드
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    startNewChat();
                  }}
                >
                  ✎ 새 대화 시작
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    setSidebarOpen(true);
                  }}
                >
                  ☰ 대화 목록 보기
                </button>
              </div>
            )}
          </div>
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              if (e.clipboardData.files.length > 0) {
                e.preventDefault();
                void addFiles(e.clipboardData.files);
              }
            }}
            placeholder={
              pending.length > 0
                ? "첨부에 대해 물어보세요 (비워도 돼요)"
                : "메시지를 입력하세요"
            }
            rows={1}
            maxLength={MAX_INPUT_CHARS}
            aria-label="메시지 입력"
          />
          {micSupported && !loading && (
            <button
              type="button"
              className={`mic-button${listening ? " listening" : ""}`}
              onClick={startDictation}
              aria-label={listening ? "음성 입력 중" : "음성으로 입력"}
            >
              🎙
            </button>
          )}
          {loading ? (
            <button
              key="stop"
              type="button"
              className="send-button stop"
              onClick={() => abortRef.current?.abort()}
              aria-label="답변 중지"
            >
              ■
            </button>
          ) : (
            <button
              key="send"
              type="submit"
              className="send-button"
              disabled={
                !ready ||
                attaching ||
                (input.trim().length === 0 && pending.length === 0)
              }
              aria-label="보내기"
            >
              ↑
            </button>
          )}
        </form>
        </div>

        <footer className="chat-footer">
          AI 답변은 부정확할 수 있습니다. 중요한 내용은 꼭 확인하세요. 서비스
          운영을 위해 대화 내용이 기록될 수 있습니다.
        </footer>
      </main>
    </div>
  );
}
