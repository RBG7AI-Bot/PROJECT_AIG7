import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { hasRedis, redis } from "@/lib/server";

// 관리자 페이지(/admin) 서버 전용 모듈.
// - 비밀번호는 ADMIN_PASSWORD 환경 변수로만 받는다. 코드/클라이언트에 넣지 않는다.
// - 통계·대화 로그·설정은 Redis(REDIS_URL, UPSTASH_REDIS_REST_* 또는 KV_REST_API_*)에
//   저장한다. Redis가 연결되지 않으면 아무것도 저장하지 않고, 관리자 화면에
//   연결 방법을 안내한다.

export const ADMIN_COOKIE = "aig7_admin";
const SESSION_HOURS = 12;

export function adminPassword(): string | undefined {
  return process.env.ADMIN_PASSWORD?.trim() || undefined;
}

export const isAdminConfigured = () => Boolean(adminPassword());
export const isStorageConfigured = () => hasRedis;

function sha256(text: string) {
  return createHash("sha256").update(text).digest();
}

// 길이가 달라도 같은 시간에 비교한다.
export function verifyPassword(input: unknown): boolean {
  const expected = adminPassword();
  if (!expected || typeof input !== "string" || input.length === 0) {
    return false;
  }
  return timingSafeEqual(sha256(input), sha256(expected));
}

function sessionKey() {
  // 비밀번호 자체가 아니라 해시를 서명 키로 쓴다.
  return sha256(`aig7-admin:${adminPassword() ?? ""}`);
}

export function createSessionToken(): string {
  const exp = Date.now() + SESSION_HOURS * 60 * 60 * 1000;
  const sig = createHmac("sha256", sessionKey())
    .update(String(exp))
    .digest("base64url");
  return `${exp}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token || !adminPassword()) return false;
  const [expText, sig] = token.split(".");
  const exp = Number(expText);
  if (!exp || !sig || exp < Date.now()) return false;
  const expected = createHmac("sha256", sessionKey())
    .update(expText)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sessionCookieHeader(token: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function readSessionCookie(request: Request): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === ADMIN_COOKIE) return rest.join("=");
  }
  return undefined;
}

export function isAdminRequest(request: Request): boolean {
  return verifySessionToken(readSessionCookie(request));
}

// 로그인 시도 제한: IP 해시 기준 10분에 5회 실패하면 막는다.
// Redis가 있으면 Redis에, 없으면 인스턴스 메모리에 센다.
const LOGIN_WINDOW_SECONDS = 600;
const LOGIN_MAX_FAILURES = 5;
const loginMemory = new Map<string, { count: number; resetAt: number }>();

function loginKey(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const who = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  return `aig7:admin-login:${who}`;
}

export async function isLoginBlocked(request: Request): Promise<boolean> {
  const key = loginKey(request);
  if (hasRedis) {
    try {
      const [count] = await redis([["GET", key]]);
      return Number(count ?? 0) >= LOGIN_MAX_FAILURES;
    } catch {
      // Redis 실패 시 메모리로 대체한다.
    }
  }
  const entry = loginMemory.get(key);
  return Boolean(
    entry && entry.resetAt > Date.now() && entry.count >= LOGIN_MAX_FAILURES,
  );
}

export async function recordLoginFailure(request: Request) {
  const key = loginKey(request);
  if (hasRedis) {
    try {
      await redis([
        ["INCR", key],
        ["EXPIRE", key, LOGIN_WINDOW_SECONDS],
      ]);
      return;
    } catch {
      // 아래 메모리로 대체한다.
    }
  }
  const now = Date.now();
  const entry = loginMemory.get(key);
  if (!entry || entry.resetAt <= now) {
    loginMemory.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_SECONDS * 1000 });
  } else {
    entry.count += 1;
  }
}

export async function clearLoginFailures(request: Request) {
  const key = loginKey(request);
  loginMemory.delete(key);
  if (hasRedis) {
    try {
      await redis([["DEL", key]]);
    } catch {
      // 무시한다.
    }
  }
}

// ---- 통계·로그·설정 저장 (Redis) ----

const LOGS_KEY = "aig7:logs";
const STATS_KEY = "aig7:stats";
const DAYS_KEY = "aig7:stats:days";
const MODELS_KEY = "aig7:stats:models";
const SENTIMENT_KEY = "aig7:stats:sentiment";
const FEEDBACK_KEY = "aig7:feedback";
const SETTINGS_KEY = "aig7:settings";
const VISIT_DAYS_KEY = "aig7:visits:days";
const VISIT_DEVICE_KEY = "aig7:visits:device";
const VISIT_BROWSER_KEY = "aig7:visits:browser";
const VISIT_COUNTRY_KEY = "aig7:visits:country";
const VISIT_HOURS_KEY = "aig7:visits:hours";
const visitUniqueKey = (day: string) => `aig7:visits:uniques:${day}`;
const MAX_LOGS = 1000;

export type ChatLog = {
  id: string;
  at: string; // ISO 시각
  user: string;
  reply: string;
  selectedModel: string;
  usedModel: string;
  sentiment: string | null;
  fallback: boolean;
  error: boolean;
  /** 첨부 종류와 파일 이름만 기록한다. 파일 내용·이미지 데이터는 저장하지 않는다. */
  attachments?: Array<{ kind: string; name: string }>;
};

function kstDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

// 채팅 1건을 기록한다. Redis가 없으면 조용히 건너뛴다.
export async function logChat(entry: Omit<ChatLog, "id" | "at">) {
  if (!hasRedis) return;
  const log: ChatLog = {
    ...entry,
    id: randomUUID(),
    at: new Date().toISOString(),
    user: entry.user.slice(0, 4000),
    reply: entry.reply.slice(0, 8000),
  };
  const commands: (string | number)[][] = [
    ["LPUSH", LOGS_KEY, JSON.stringify(log)],
    ["LTRIM", LOGS_KEY, 0, MAX_LOGS - 1],
    ["HINCRBY", STATS_KEY, "total", 1],
    ["HINCRBY", DAYS_KEY, kstDate(), 1],
    ["HINCRBY", MODELS_KEY, log.usedModel, 1],
  ];
  if (log.fallback) commands.push(["HINCRBY", STATS_KEY, "fallback", 1]);
  if (log.error) commands.push(["HINCRBY", STATS_KEY, "error", 1]);
  if (log.sentiment) {
    commands.push(["HINCRBY", SENTIMENT_KEY, log.sentiment, 1]);
  }
  try {
    await redis(commands);
  } catch (err) {
    console.error("관리자 로그 저장 실패", err);
  }
}

// 이미지 생성/편집 1건을 기록한다. 이미지 데이터 자체는 저장하지 않는다.
export async function logImageEvent(entry: {
  kind: "generate" | "edit";
  prompt: string;
  model: string;
  error: boolean;
}) {
  if (!hasRedis) return;
  const log: ChatLog = {
    id: randomUUID(),
    at: new Date().toISOString(),
    user: entry.prompt.slice(0, 1000),
    reply:
      entry.kind === "generate"
        ? "(이미지 생성)"
        : "(이미지 편집)",
    selectedModel: entry.model,
    usedModel: entry.model,
    sentiment: null,
    fallback: false,
    error: entry.error,
    attachments: [
      { kind: "image", name: entry.kind === "generate" ? "생성" : "편집" },
    ],
  };
  const commands: (string | number)[][] = [
    ["LPUSH", LOGS_KEY, JSON.stringify(log)],
    ["LTRIM", LOGS_KEY, 0, MAX_LOGS - 1],
    [
      "HINCRBY",
      STATS_KEY,
      entry.kind === "generate" ? "imageGenerate" : "imageEdit",
      1,
    ],
    ["HINCRBY", DAYS_KEY, kstDate(), 1],
    ["HINCRBY", MODELS_KEY, entry.model, 1],
  ];
  if (entry.error) commands.push(["HINCRBY", STATS_KEY, "error", 1]);
  try {
    await redis(commands);
  } catch (err) {
    console.error("이미지 이벤트 로그 저장 실패", err);
  }
}

function kstHour(date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      hour12: false,
    }).format(date),
  ) % 24;
}

function deviceOf(ua: string): string {
  if (/iPad|Tablet/i.test(ua)) return "태블릿";
  if (/Mobi|Android|iPhone/i.test(ua)) return "모바일";
  return "데스크톱";
}

function browserOf(ua: string): string {
  if (/Edg\//i.test(ua)) return "Edge";
  if (/SamsungBrowser/i.test(ua)) return "삼성 인터넷";
  if (/Firefox\//i.test(ua)) return "Firefox";
  if (/Chrome\//i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua)) return "Safari";
  return "기타";
}

// 익명 방문 1건을 기록한다. IP는 저장하지 않고, 브라우저가 만든 무작위 ID를
// 해시해 날짜별 집합에 넣어 순방문자를 센다.
export async function recordVisit(entry: {
  visitorId: unknown;
  userAgent: string;
  country: string | null;
}) {
  if (!hasRedis) return;
  if (
    typeof entry.visitorId !== "string" ||
    !/^[A-Za-z0-9-]{8,64}$/.test(entry.visitorId)
  ) {
    return;
  }
  const day = kstDate();
  const hashed = createHash("sha256")
    .update(`aig7-visitor:${entry.visitorId}`)
    .digest("hex")
    .slice(0, 32);
  const country =
    entry.country && /^[A-Z]{2}$/.test(entry.country)
      ? entry.country
      : "알 수 없음";
  try {
    await redis([
      ["HINCRBY", VISIT_DAYS_KEY, day, 1],
      ["SADD", visitUniqueKey(day), hashed],
      ["EXPIRE", visitUniqueKey(day), 60 * 60 * 24 * 40],
      ["HINCRBY", VISIT_DEVICE_KEY, deviceOf(entry.userAgent), 1],
      ["HINCRBY", VISIT_BROWSER_KEY, browserOf(entry.userAgent), 1],
      ["HINCRBY", VISIT_COUNTRY_KEY, country, 1],
      ["HINCRBY", VISIT_HOURS_KEY, String(kstHour()), 1],
    ]);
  } catch (err) {
    console.error("방문 통계 저장 실패", err);
  }
}

function hashToRecord(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (Array.isArray(value)) {
    for (let i = 0; i + 1 < value.length; i += 2) {
      out[String(value[i])] = Number(value[i + 1]) || 0;
    }
  }
  return out;
}

export type AdminSettings = {
  defaultModel: string;
  systemPrompt: string;
  greeting: string;
};

export async function getSettings(): Promise<Partial<AdminSettings>> {
  if (!hasRedis) return {};
  try {
    const [value] = await redis([["HGETALL", SETTINGS_KEY]], 800);
    const out: Record<string, string> = {};
    if (Array.isArray(value)) {
      for (let i = 0; i + 1 < value.length; i += 2) {
        out[String(value[i])] = String(value[i + 1]);
      }
    }
    return {
      // 기본 모델을 Gemini로 바꾼 뒤(2026-12-29) 저장된 설정만 존중한다.
      // 그 전에 저장된 기본 모델 값은 옛 기본값(GLM)으로 되돌리지 않도록 무시하고,
      // 관리자 페이지에서 다시 저장하면 그 선택이 적용된다.
      defaultModel:
        out.defaultModelVersion === "2"
          ? out.defaultModel || undefined
          : undefined,
      systemPrompt: out.systemPrompt || undefined,
      greeting: out.greeting || undefined,
    };
  } catch {
    return {};
  }
}

export async function saveSettings(settings: AdminSettings) {
  await redis([
    [
      "HSET",
      SETTINGS_KEY,
      "defaultModel",
      settings.defaultModel,
      "defaultModelVersion",
      "2",
      "systemPrompt",
      settings.systemPrompt,
      "greeting",
      settings.greeting,
    ],
  ]);
}

function emptyVisitors() {
  return {
    todayVisits: 0,
    todayUniques: 0,
    days: {} as Record<string, number>,
    uniques: {} as Record<string, number>,
    device: {} as Record<string, number>,
    browser: {} as Record<string, number>,
    country: {} as Record<string, number>,
    hours: {} as Record<string, number>,
  };
}

export async function getAdminData() {
  if (!hasRedis) {
    return {
      storage: false,
      stats: { total: 0, fallback: 0, error: 0, imageGenerate: 0, imageEdit: 0 },
      days: {} as Record<string, number>,
      models: {} as Record<string, number>,
      sentiment: {} as Record<string, number>,
      feedback: {} as Record<string, number>,
      logs: [] as ChatLog[],
      visitors: emptyVisitors(),
    };
  }
  const today = kstDate();
  const last14 = Array.from({ length: 14 }, (_, i) =>
    kstDate(new Date(Date.now() - (13 - i) * 24 * 60 * 60 * 1000)),
  );
  const [
    stats,
    days,
    models,
    sentiment,
    feedback,
    rawLogs,
    visitDays,
    visitDevice,
    visitBrowser,
    visitCountry,
    visitHours,
    ...uniqueCounts
  ] = await redis([
    ["HGETALL", STATS_KEY],
    ["HGETALL", DAYS_KEY],
    ["HGETALL", MODELS_KEY],
    ["HGETALL", SENTIMENT_KEY],
    ["HGETALL", FEEDBACK_KEY],
    ["LRANGE", LOGS_KEY, 0, 199],
    ["HGETALL", VISIT_DAYS_KEY],
    ["HGETALL", VISIT_DEVICE_KEY],
    ["HGETALL", VISIT_BROWSER_KEY],
    ["HGETALL", VISIT_COUNTRY_KEY],
    ["HGETALL", VISIT_HOURS_KEY],
    ...last14.map((day) => ["SCARD", visitUniqueKey(day)]),
  ]);
  const visitDayRecord = hashToRecord(visitDays);
  const uniques: Record<string, number> = {};
  last14.forEach((day, i) => {
    uniques[day] = Number(uniqueCounts[i] ?? 0) || 0;
  });
  const statsRecord = hashToRecord(stats);
  const logs: ChatLog[] = (Array.isArray(rawLogs) ? rawLogs : [])
    .map((raw) => {
      try {
        return JSON.parse(String(raw)) as ChatLog;
      } catch {
        return null;
      }
    })
    .filter((log): log is ChatLog => Boolean(log));
  return {
    storage: true,
    stats: {
      total: statsRecord.total ?? 0,
      fallback: statsRecord.fallback ?? 0,
      error: statsRecord.error ?? 0,
      imageGenerate: statsRecord.imageGenerate ?? 0,
      imageEdit: statsRecord.imageEdit ?? 0,
    },
    days: hashToRecord(days),
    models: hashToRecord(models),
    sentiment: hashToRecord(sentiment),
    feedback: hashToRecord(feedback),
    logs,
    visitors: {
      todayVisits: visitDayRecord[today] ?? 0,
      todayUniques: uniques[today] ?? 0,
      days: visitDayRecord,
      uniques,
      device: hashToRecord(visitDevice),
      browser: hashToRecord(visitBrowser),
      country: hashToRecord(visitCountry),
      hours: hashToRecord(visitHours),
    },
  };
}

export async function deleteLog(id: string) {
  const [rawLogs] = await redis([["LRANGE", LOGS_KEY, 0, MAX_LOGS - 1]]);
  const kept = (Array.isArray(rawLogs) ? rawLogs : []).filter((raw) => {
    try {
      return (JSON.parse(String(raw)) as ChatLog).id !== id;
    } catch {
      return false;
    }
  });
  const commands: (string | number)[][] = [["DEL", LOGS_KEY]];
  if (kept.length > 0) {
    commands.push(["RPUSH", LOGS_KEY, ...kept.map(String)]);
  }
  await redis(commands);
}

export async function clearLogs() {
  await redis([["DEL", LOGS_KEY]]);
}
