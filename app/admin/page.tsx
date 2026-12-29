"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ChatLog = {
  id: string;
  at: string;
  user: string;
  reply: string;
  selectedModel: string;
  usedModel: string;
  sentiment: string | null;
  fallback: boolean;
  error: boolean;
  attachments?: Array<{ kind: string; name: string }>;
};

type AdminData = {
  configured: boolean;
  storage?: boolean;
  stats?: {
    total: number;
    fallback: number;
    error: number;
    imageGenerate?: number;
    imageEdit?: number;
  };
  days?: Record<string, number>;
  models?: string[];
  statsModels?: Record<string, number>;
  sentiment?: Record<string, number>;
  feedback?: Record<string, number>;
  logs?: ChatLog[];
  visitors?: {
    todayVisits: number;
    todayUniques: number;
    days: Record<string, number>;
    uniques: Record<string, number>;
    device: Record<string, number>;
    browser: Record<string, number>;
    country: Record<string, number>;
    hours: Record<string, number>;
  };
  settings?: {
    defaultModel?: string;
    systemPrompt?: string;
    greeting?: string;
  };
};

const SENTIMENT_LABEL: Record<string, string> = {
  positive: "😊 긍정",
  neutral: "😐 중립",
  negative: "😢 부정",
};

function formatTime(iso: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export default function AdminPage() {
  const [state, setState] = useState<"loading" | "setup" | "login" | "ready">(
    "loading",
  );
  const [data, setData] = useState<AdminData | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"overview" | "models" | "logs" | "settings">("overview");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsDialogRef = useRef<HTMLDivElement | null>(null);
  const settingsReturnFocusRef = useRef<HTMLElement | null>(null);
  const [form, setForm] = useState({
    defaultModel: "",
    systemPrompt: "",
    greeting: "",
  });

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/data", { cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as AdminData;
    if (!json.configured) {
      setState("setup");
      return;
    }
    if (res.status === 401) {
      setState("login");
      return;
    }
    setData(json);
    setForm({
      defaultModel: json.settings?.defaultModel ?? "",
      systemPrompt: json.settings?.systemPrompt ?? "",
      greeting: json.settings?.greeting ?? "",
    });
    setState("ready");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      const json = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      setError(json?.error ?? "로그인하지 못했어요.");
      return;
    }
    setPassword("");
    await load();
  }

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST" });
    setData(null);
    setState("login");
  }

  async function deleteLog(id: string) {
    if (!window.confirm("이 대화 기록을 삭제할까요?")) return;
    await fetch("/api/admin/logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", id }),
    });
    await load();
  }

  async function clearLogs() {
    if (!window.confirm("대화 기록을 전부 삭제할까요? 통계는 그대로 남아요."))
      return;
    await fetch("/api/admin/logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "clear" }),
    });
    await load();
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setNotice("");
    const res = await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const json = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    setNotice(
      res.ok ? "설정을 저장했어요." : (json?.error ?? "저장하지 못했어요."),
    );
    if (res.ok) {
      await load();
      if (settingsOpen) closeSettings();
    }
  }

  function openSettings(e: React.MouseEvent<HTMLButtonElement>) {
    settingsReturnFocusRef.current = e.currentTarget;
    setNotice("");
    setSettingsOpen(true);
  }

  function closeSettings() {
    setSettingsOpen(false);
    settingsReturnFocusRef.current?.focus();
  }

  useEffect(() => {
    if (!settingsOpen) return;
    const dialog = settingsDialogRef.current;
    const focusables = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    (focusables()[0] ?? dialog)?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSettings();
      } else if (e.key === "Tab") {
        const items = focusables();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen]);

  const TABS = [
    { id: "overview", label: "개요 · 접속자" },
    { id: "models", label: "사용 모델" },
    { id: "logs", label: "대화내용" },
    { id: "settings", label: "설정" },
  ] as const;
  function onTabKeyDown(e: React.KeyboardEvent, index: number) {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    setTab(TABS[next].id);
    tabRefs.current[next]?.focus();
  }

  const logs = useMemo(() => {
    const all = data?.logs ?? [];
    const q = query.trim();
    if (!q) return all;
    return all.filter(
      (log) => log.user.includes(q) || log.reply.includes(q),
    );
  }, [data, query]);

  const dayEntries = useMemo(() => {
    const days = data?.days ?? {};
    return Object.entries(days)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14);
  }, [data]);
  const maxDay = Math.max(1, ...dayEntries.map(([, n]) => n));
  const modelList = data?.models ?? [];
  const visitors = data?.visitors;
  const visitDayEntries = useMemo(() => {
    const days = visitors?.days ?? {};
    return Object.entries(days)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14);
  }, [visitors]);
  const maxVisitDay = Math.max(1, ...visitDayEntries.map(([, n]) => n));
  const hourEntries = Array.from({ length: 24 }, (_, h) => [
    h,
    visitors?.hours?.[String(h)] ?? 0,
  ] as const);
  const maxHour = Math.max(1, ...hourEntries.map(([, n]) => n));
  const statsModels = data?.statsModels ?? {};

  if (state === "loading") {
    return (
      <main className="admin-shell">
        <p className="admin-muted">불러오는 중이에요…</p>
      </main>
    );
  }

  if (state === "setup") {
    return (
      <main className="admin-shell">
        <div className="admin-card">
          <img className="admin-slime" src="/icon.svg" alt="꼼꼼이 슬라임" />
          <h1>관리자 페이지 설정이 필요해요</h1>
          <p>
            아직 관리자 비밀번호가 설정되지 않아서 아무 데이터도 보여주지
            않아요.
          </p>
          <ol className="admin-steps">
            <li>
              Vercel 프로젝트 <strong>project_aig7</strong>의 Settings &gt;
              Environment Variables를 열어요.
            </li>
            <li>
              이름 <code>ADMIN_PASSWORD</code>, 값에 원하는 비밀번호를 넣고
              Production에 저장해요.
            </li>
            <li>다시 배포한 뒤 이 페이지를 새로고침해요.</li>
          </ol>
          <p className="admin-muted">
            통계와 대화 로그를 쌓으려면 저장소(Upstash Redis) 연결도 필요해요.
            로그인한 뒤 안내를 확인할 수 있어요.
          </p>
        </div>
      </main>
    );
  }

  if (state === "login") {
    return (
      <main className="admin-shell">
        <form className="admin-card" onSubmit={login}>
          <img className="admin-slime" src="/icon.svg" alt="꼼꼼이 슬라임" />
          <h1>PROJECT AIG7 관리자</h1>
          <label className="admin-label" htmlFor="admin-password">
            관리자 비밀번호
          </label>
          <input
            id="admin-password"
            className="admin-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          {error && <p className="admin-error">{error}</p>}
          <button className="admin-button primary" type="submit">
            로그인
          </button>
        </form>
      </main>
    );
  }

  const stats = data?.stats ?? { total: 0, fallback: 0, error: 0 };
  const sentiment = data?.sentiment ?? {};
  const feedback = data?.feedback ?? {};

  return (
    <main className="admin-shell wide">
      <header className="admin-header">
        <h1><img className="admin-slime" src="/icon.svg" alt="꼼꼼이 슬라임" />PROJECT AIG7 관리자</h1>
        <div className="admin-header-actions">
          <button className="admin-button admin-settings-button" type="button" onClick={openSettings} aria-haspopup="dialog">
            ⚙ 설정
          </button>
          <a className="admin-button" href="/">
            챗봇으로 돌아가기
          </a>
          <button
            className="admin-button admin-logout-button"
            type="button"
            onClick={logout}
            aria-label="로그아웃"
            title="로그아웃"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 32 32"
              fill="currentColor"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M14 4v2H6v20h8v2H4V4h10z" />
              <path d="m21.17 9.17 1.41 1.41L19.41 13.75H28v2h-8.59l3.17 3.17-1.41 1.41-5-5a.996.996 0 0 1 0-1.41l5-4.75z" transform="translate(0 0.5)" />
            </svg>
          </button>
        </div>
      </header>

      {!data?.storage && (
        <section className="admin-card admin-warn">
          <h2>저장소가 아직 연결되지 않았어요</h2>
          <p>
            지금은 통계와 대화 로그가 쌓이지 않아요. 아래 순서로 Upstash
            Redis를 연결하면 그때부터 자동으로 기록돼요.
          </p>
          <ol className="admin-steps">
            <li>
              Vercel 프로젝트 <strong>project_aig7</strong>에서 Storage(또는
              Marketplace) 탭을 열어요.
            </li>
            <li>
              <strong>Upstash Redis</strong>를 추가하고 이 프로젝트에 연결해요.
              환경 변수(<code>REDIS_URL</code> 또는{" "}
              <code>KV_REST_API_URL</code>/<code>KV_REST_API_TOKEN</code>)가
              자동으로 생겨요.
            </li>
            <li>다시 배포한 뒤 챗봇에 질문을 하나 보내보세요.</li>
          </ol>
          <p className="admin-muted">
            직접 환경 변수를 넣어도 돼요: <code>UPSTASH_REDIS_REST_URL</code>
            과 <code>UPSTASH_REDIS_REST_TOKEN</code>.
          </p>
        </section>
      )}

      <div className="admin-tabs" role="tablist" aria-label="관리자 메뉴">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[i] = el; }}
            role="tab"
            id={`admin-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`admin-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={`admin-tab${tab === t.id ? " active" : ""}`}
            type="button"
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onTabKeyDown(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div role="tabpanel" id="admin-panel-overview" aria-labelledby="admin-tab-overview" className="admin-tabpanel">
      <section className="admin-grid">
        <div className="admin-card admin-stat">
          <span>전체 요청</span>
          <strong>{stats.total.toLocaleString()}회</strong>
        </div>
        <div className="admin-card admin-stat">
          <span>모델 자동 전환(폴백)</span>
          <strong>{stats.fallback.toLocaleString()}회</strong>
        </div>
        <div className="admin-card admin-stat">
          <span>오류</span>
          <strong>{stats.error.toLocaleString()}회</strong>
        </div>
        <div className="admin-card admin-stat">
          <span>이미지 생성/편집</span>
          <strong>
            {(stats.imageGenerate ?? 0).toLocaleString()} /{" "}
            {(stats.imageEdit ?? 0).toLocaleString()}회
          </strong>
        </div>
        <div className="admin-card admin-stat">
          <span>감정 분포</span>
          <strong className="admin-stat-small">
            {Object.keys(sentiment).length === 0
              ? "아직 없음"
              : Object.entries(sentiment)
                  .map(
                    ([label, n]) =>
                      `${SENTIMENT_LABEL[label] ?? label} ${n}`,
                  )
                  .join(" · ")}
          </strong>
        </div>
      </section>

      <section className="admin-card">
        <h2>접속자 통계</h2>
        <p className="admin-muted">
          익명 통계예요. IP는 저장하지 않고, 브라우저의 무작위 ID를 해시해
          순방문자를 세요.
        </p>
        <div className="admin-grid">
          <div className="admin-stat">
            <span>오늘 방문</span>
            <strong>{(visitors?.todayVisits ?? 0).toLocaleString()}회</strong>
          </div>
          <div className="admin-stat">
            <span>오늘 순방문자</span>
            <strong>{(visitors?.todayUniques ?? 0).toLocaleString()}명</strong>
          </div>
        </div>
        <h3>날짜별 방문 (최근 14일)</h3>
        {visitDayEntries.length === 0 ? (
          <p className="admin-muted">아직 기록이 없어요. 챗봇에 접속하면 쌓여요.</p>
        ) : (
          <ul className="admin-bars">
            {visitDayEntries.map(([day, n]) => (
              <li key={day}>
                <span className="admin-bar-day">{day.slice(5)}</span>
                <span
                  className="admin-bar"
                  style={{ width: `${Math.max(4, (n / maxVisitDay) * 100)}%` }}
                />
                <span>
                  {n}회 · 순방문 {visitors?.uniques?.[day] ?? 0}명
                </span>
              </li>
            ))}
          </ul>
        )}
        <h3>시간대별 방문 (한국 시간, 누적)</h3>
        <ul className="admin-bars">
          {hourEntries
            .filter(([, n]) => n > 0)
            .map(([hour, n]) => (
              <li key={hour}>
                <span className="admin-bar-day">{hour}시</span>
                <span
                  className="admin-bar"
                  style={{ width: `${Math.max(4, (n / maxHour) * 100)}%` }}
                />
                <span>{n}회</span>
              </li>
            ))}
        </ul>
        {(
          [
            ["기기", visitors?.device],
            ["브라우저", visitors?.browser],
            ["국가", visitors?.country],
          ] as const
        ).map(([title, record]) => (
          <div key={title}>
            <h3>{title} (누적)</h3>
            {!record || Object.keys(record).length === 0 ? (
              <p className="admin-muted">아직 기록이 없어요.</p>
            ) : (
              <ul className="admin-list">
                {Object.entries(record)
                  .sort(([, a], [, b]) => b - a)
                  .map(([name, n]) => (
                    <li key={name}>
                      {name} — {n.toLocaleString()}회
                    </li>
                  ))}
              </ul>
            )}
          </div>
        ))}
      </section>

        </div>
      )}

      {tab === "models" && (
        <div role="tabpanel" id="admin-panel-models" aria-labelledby="admin-tab-models" className="admin-tabpanel">
          <section className="admin-grid">
            <div className="admin-card admin-stat"><span>전체 요청</span><strong>{stats.total.toLocaleString()}회</strong></div>
            <div className="admin-card admin-stat"><span>모델 자동 전환(폴백)</span><strong>{stats.fallback.toLocaleString()}회</strong></div>
            <div className="admin-card admin-stat"><span>오류</span><strong>{stats.error.toLocaleString()}회</strong></div>
            <div className="admin-card admin-stat"><span>감정 분포</span><strong className="admin-stat-small">{Object.keys(sentiment).length === 0 ? "아직 없음" : Object.entries(sentiment).map(([label, n]) => `${SENTIMENT_LABEL[label] ?? label} ${n}`).join(" · ")}</strong></div>
          </section>
      <section className="admin-card">
        <h2>날짜별 요청 (최근 14일)</h2>
        {dayEntries.length === 0 ? (
          <p className="admin-muted">아직 기록이 없어요.</p>
        ) : (
          <ul className="admin-bars">
            {dayEntries.map(([day, n]) => (
              <li key={day}>
                <span className="admin-bar-day">{day.slice(5)}</span>
                <span
                  className="admin-bar"
                  style={{ width: `${Math.max(4, (n / maxDay) * 100)}%` }}
                />
                <span>{n}회</span>
              </li>
            ))}
          </ul>
        )}
        <h3>모델별 사용</h3>
        {Object.keys(statsModels).length === 0 ? (
          <p className="admin-muted">아직 기록이 없어요.</p>
        ) : (
          <ul className="admin-list">
            {Object.entries(statsModels)
              .sort(([, a], [, b]) => b - a)
              .map(([model, n]) => (
                <li key={model}>
                  <code>{model}</code> — {n.toLocaleString()}회
                </li>
              ))}
          </ul>
        )}
        {Object.keys(feedback).length > 0 && (
          <>
            <h3>답변 평가</h3>
            <ul className="admin-list">
              {Object.entries(feedback).map(([key, n]) => (
                <li key={key}>
                  {key.replace(":up", " 👍").replace(":down", " 👎")} — {n}회
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

        </div>
      )}

      {tab === "logs" && (
        <div role="tabpanel" id="admin-panel-logs" aria-labelledby="admin-tab-logs" className="admin-tabpanel">
      <section className="admin-card">
        <div className="admin-section-head">
          <h2>대화내용</h2>
          {(data?.logs?.length ?? 0) > 0 && (
            <button
              className="admin-button danger"
              type="button"
              onClick={clearLogs}
            >
              전부 삭제
            </button>
          )}
        </div>
        <input
          className="admin-input"
          type="search"
          placeholder="대화 내용 검색"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="대화 내용 검색"
        />
        {logs.length === 0 ? (
          <p className="admin-muted">
            {data?.storage
              ? "기록된 대화가 없어요. 챗봇에 질문이 오면 여기에 쌓여요."
              : "저장소를 연결하면 대화가 여기에 기록돼요."}
          </p>
        ) : (
          <ul className="admin-logs">
            {logs.map((log) => (
              <li key={log.id}>
                <div className="admin-log-meta">
                  <span>{formatTime(log.at)}</span>
                  <code>{log.usedModel}</code>
                  {log.sentiment && (
                    <span className={`admin-badge ${log.sentiment === "positive" ? "success" : log.sentiment === "negative" ? "error" : "neutral"}`}>
                      {SENTIMENT_LABEL[log.sentiment] ?? log.sentiment}
                    </span>
                  )}
                  {log.fallback && <span className="admin-badge warning">자동 전환</span>}
                  {log.attachments?.map((a, i) => (
                    <span key={i} className="admin-badge neutral">
                      {a.kind === "image" ? "이미지" : "문서"} {a.name}
                    </span>
                  ))}
                  {log.error && <span className="admin-badge error">오류</span>}
                  <button
                    className="admin-button small danger"
                    type="button"
                    onClick={() => deleteLog(log.id)}
                  >
                    삭제
                  </button>
                </div>
                <p>
                  <strong>사용자:</strong> {log.user}
                </p>
                <p>
                  <strong>챗봇:</strong> {log.reply || "(답변 없음)"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

        </div>
      )}

      {tab === "settings" && (
        <div role="tabpanel" id="admin-panel-settings" aria-labelledby="admin-tab-settings" className="admin-tabpanel">
      <section className="admin-card">
        <h2>설정</h2>
        <p className="admin-muted">
          지금 고를 수 있는 모델: {modelList.join(", ") || "없음"}. API 키는
          여기서 바꾸지 않고 Vercel 환경 변수에서 관리해요.
        </p>
        <form onSubmit={saveSettings} className="admin-form">
          <label className="admin-label" htmlFor="admin-default-model">
            기본 모델
          </label>
          <select
            id="admin-default-model"
            className="admin-input"
            value={form.defaultModel}
            onChange={(e) =>
              setForm({ ...form, defaultModel: e.target.value })
            }
            disabled={!data?.storage}
          >
            <option value="">환경 변수 기본값 사용</option>
            {modelList.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
          <label className="admin-label" htmlFor="admin-greeting">
            첫 화면 인사말
          </label>
          <input
            id="admin-greeting"
            className="admin-input"
            value={form.greeting}
            onChange={(e) => setForm({ ...form, greeting: e.target.value })}
            placeholder="무엇을 도와드릴까요?"
            maxLength={200}
            disabled={!data?.storage}
          />
          <label className="admin-label" htmlFor="admin-system-prompt">
            시스템 프롬프트 (챗봇 성격 지시)
          </label>
          <textarea
            id="admin-system-prompt"
            className="admin-input"
            value={form.systemPrompt}
            onChange={(e) =>
              setForm({ ...form, systemPrompt: e.target.value })
            }
            placeholder="비워두면 기본 지시를 사용해요."
            rows={4}
            maxLength={2000}
            disabled={!data?.storage}
          />
          {notice && <p className="admin-notice">{notice}</p>}
          <button
            className="admin-button primary"
            type="submit"
            disabled={!data?.storage}
          >
            설정 저장
          </button>
          {!data?.storage && (
            <p className="admin-muted">
              저장소가 연결되면 여기서 기본 모델·인사말·시스템 프롬프트를 바꿀
              수 있어요. 그전에는 Vercel 환경 변수{" "}
              <code>OPENROUTER_MODEL</code>로 기본 모델을 바꿀 수 있어요.
            </p>
          )}
        </form>
      </section>
        </div>
      )}

      <div className="admin-bottom-bar">
        <button className="admin-button primary admin-settings-button" type="button" onClick={openSettings} aria-haspopup="dialog">
          ⚙ 설정
        </button>
      </div>

      {settingsOpen && (
        <div
          className="admin-modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeSettings();
          }}
        >
          <div
            ref={settingsDialogRef}
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-settings-title"
            tabIndex={-1}
          >
            <div className="admin-modal-header">
              <h2 id="admin-settings-title">설정</h2>
              <button
                className="admin-modal-close"
                type="button"
                onClick={closeSettings}
                aria-label="설정 닫기"
              >
                ×
              </button>
            </div>
            <p className="admin-muted">
              지금 고를 수 있는 모델: {modelList.join(", ") || "없음"}. API
              키는 여기서 바꾸지 않고 Vercel 환경 변수에서 관리해요.
            </p>
            <form onSubmit={saveSettings} className="admin-form">
              <label className="admin-label" htmlFor="admin-modal-default-model">
                기본 모델
              </label>
              <select
                id="admin-modal-default-model"
                className="admin-input"
                value={form.defaultModel}
                onChange={(e) =>
                  setForm({ ...form, defaultModel: e.target.value })
                }
                disabled={!data?.storage}
              >
                <option value="">환경 변수 기본값 사용</option>
                {modelList.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
              <label className="admin-label" htmlFor="admin-modal-greeting">
                첫 화면 인사말
              </label>
              <input
                id="admin-modal-greeting"
                className="admin-input"
                value={form.greeting}
                onChange={(e) => setForm({ ...form, greeting: e.target.value })}
                placeholder="무엇을 도와드릴까요?"
                maxLength={200}
                disabled={!data?.storage}
              />
              <label className="admin-label" htmlFor="admin-modal-system-prompt">
                시스템 프롬프트 (챗봇 성격 지시)
              </label>
              <textarea
                id="admin-modal-system-prompt"
                className="admin-input"
                value={form.systemPrompt}
                onChange={(e) =>
                  setForm({ ...form, systemPrompt: e.target.value })
                }
                placeholder="비워두면 기본 지시를 사용해요."
                rows={4}
                maxLength={2000}
                disabled={!data?.storage}
              />
              {notice && <p className="admin-notice">{notice}</p>}
              {!data?.storage && (
                <p className="admin-muted">
                  저장소가 연결되면 여기서 기본 모델·인사말·시스템 프롬프트를
                  바꿀 수 있어요.
                </p>
              )}
              <div className="admin-modal-actions">
                <button
                  className="admin-button admin-modal-cancel"
                  type="button"
                  onClick={closeSettings}
                >
                  취소
                </button>
                <button
                  className="admin-button primary"
                  type="submit"
                  disabled={!data?.storage}
                >
                  설정 저장
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
