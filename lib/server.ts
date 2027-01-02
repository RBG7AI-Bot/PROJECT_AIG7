import { createHash } from "node:crypto";
import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

// Redis 저장소. 아래 순서로 연결 방법을 정한다.
// 1. Upstash REST 환경 변수 (UPSTASH_REDIS_REST_* 또는 Vercel 연동의 KV_REST_API_*)
// 2. REDIS_URL이 Upstash 주소(rediss://default:<토큰>@<호스트>.upstash.io)면
//    토큰이 곧 REST 토큰이므로 https://<호스트> REST로 유도한다.
// 3. 그 외 REDIS_URL(redis:// 또는 rediss://)은 RESP 프로토콜로 직접 연결한다.
// REDIS_URL 값(비밀번호 포함)은 서버에서만 읽고 어디에도 노출하지 않는다.
type RedisConfig =
  | { kind: "rest"; url: string; token: string }
  | {
      kind: "resp";
      host: string;
      port: number;
      tls: boolean;
      username: string;
      password: string;
      db: number;
    };

function redisConfig(): RedisConfig | null {
  const restUrl =
    process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const restToken =
    process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (restUrl && restToken) {
    return { kind: "rest", url: restUrl.replace(/\/$/, ""), token: restToken };
  }

  const raw = process.env.REDIS_URL?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    return null;
  }
  const password = decodeURIComponent(parsed.password ?? "");
  const username = decodeURIComponent(parsed.username ?? "") || "default";

  if (parsed.hostname.endsWith(".upstash.io") && password) {
    return { kind: "rest", url: `https://${parsed.hostname}`, token: password };
  }

  const db = Number(parsed.pathname.replace("/", "")) || 0;
  return {
    kind: "resp",
    host: parsed.hostname,
    port: Number(parsed.port) || 6379,
    tls: parsed.protocol === "rediss:",
    username,
    password,
    db,
  };
}

const config = redisConfig();
export const hasRedis = config !== null;

async function redisRest(
  cfg: Extract<RedisConfig, { kind: "rest" }>,
  commands: (string | number)[][],
  timeoutMs: number,
) {
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  const data = (await res.json()) as Array<{ result?: unknown; error?: string }>;
  const failed = data.find((d) => d.error);
  if (failed) throw new Error(failed.error);
  return data.map((d) => d.result);
}

// ---- RESP 직접 연결 (외부 패키지 없이 최소 구현) ----

function encodeCommand(args: (string | number)[]): Buffer {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const text = String(arg);
    parts.push(`$${Buffer.byteLength(text)}\r\n${text}\r\n`);
  }
  return Buffer.from(parts.join(""));
}

// 버퍼에서 응답 하나를 읽는다. 아직 다 안 왔으면 null.
function parseReply(
  buf: Buffer,
  offset: number,
): { value: unknown; next: number } | null {
  if (offset >= buf.length) return null;
  const type = String.fromCharCode(buf[offset]);
  const lineEnd = buf.indexOf("\r\n", offset);
  if (lineEnd === -1) return null;
  const line = buf.toString("utf8", offset + 1, lineEnd);
  const after = lineEnd + 2;

  if (type === "+") return { value: line, next: after };
  if (type === "-") return { value: new Error(line), next: after };
  if (type === ":") return { value: Number(line), next: after };
  if (type === "$") {
    const len = Number(line);
    if (len === -1) return { value: null, next: after };
    if (buf.length < after + len + 2) return null;
    return {
      value: buf.toString("utf8", after, after + len),
      next: after + len + 2,
    };
  }
  if (type === "*") {
    const count = Number(line);
    if (count === -1) return { value: null, next: after };
    const items: unknown[] = [];
    let pos = after;
    for (let i = 0; i < count; i++) {
      const item = parseReply(buf, pos);
      if (!item) return null;
      items.push(item.value);
      pos = item.next;
    }
    return { value: items, next: pos };
  }
  throw new Error(`redis protocol: unknown reply type ${type}`);
}

async function redisResp(
  cfg: Extract<RedisConfig, { kind: "resp" }>,
  commands: (string | number)[][],
  timeoutMs: number,
) {
  const setup: (string | number)[][] = [];
  if (cfg.password) {
    setup.push(
      cfg.username && cfg.username !== "default"
        ? ["AUTH", cfg.username, cfg.password]
        : ["AUTH", cfg.password],
    );
  }
  if (cfg.db > 0) setup.push(["SELECT", cfg.db]);
  const all = [...setup, ...commands];

  return new Promise<unknown[]>((resolve, reject) => {
    let socket: Socket;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("redis timeout"));
    }, timeoutMs);

    const onConnect = () => {
      socket.write(Buffer.concat(all.map(encodeCommand)));
    };
    socket = cfg.tls
      ? tlsConnect(
          { host: cfg.host, port: cfg.port, servername: cfg.host },
          onConnect,
        )
      : netConnect({ host: cfg.host, port: cfg.port }, onConnect);

    let buffer = Buffer.alloc(0);
    const replies: unknown[] = [];
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        let offset = 0;
        while (replies.length < all.length) {
          const parsed = parseReply(buffer, offset);
          if (!parsed) break;
          replies.push(parsed.value);
          offset = parsed.next;
        }
        buffer = buffer.subarray(offset);
      } catch (err) {
        clearTimeout(timer);
        socket.destroy();
        reject(err);
        return;
      }
      if (replies.length === all.length) {
        clearTimeout(timer);
        socket.end();
        const failed = replies.find((r) => r instanceof Error);
        if (failed) reject(failed);
        else resolve(replies.slice(setup.length));
      }
    });
    socket.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export async function redis(
  commands: (string | number)[][],
  timeoutMs = 3000,
) {
  if (!config) throw new Error("redis not configured");
  return config.kind === "rest"
    ? redisRest(config, commands, timeoutMs)
    : redisResp(config, commands, timeoutMs);
}

const WINDOW_SECONDS = 60;
const memory = new Map<string, number>();

// 1분 단위로 IP별 요청 수를 센다. 제한을 넘으면 true.
// Redis가 없으면 서버 인스턴스 메모리로 세므로, 인스턴스가 여러 개면 느슨해진다.
export async function isRateLimited(
  request: Request,
  scope: string,
  limitOverride?: number,
) {
  const limit = limitOverride ?? (Number(process.env.RATE_LIMIT_PER_MINUTE) || 10);
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  // IP 원문은 저장하지 않는다.
  const who = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  const slot = Math.floor(Date.now() / (WINDOW_SECONDS * 1000));
  const key = `aig7:rate:${scope}:${who}:${slot}`;

  if (hasRedis) {
    try {
      const [count] = await redis([
        ["INCR", key],
        ["EXPIRE", key, WINDOW_SECONDS],
      ]);
      return Number(count) > limit;
    } catch (err) {
      console.error("rate limit: redis 실패, 메모리로 대체", err);
    }
  }

  for (const k of memory.keys()) {
    if (!k.endsWith(`:${slot}`)) memory.delete(k);
  }
  const count = (memory.get(key) ?? 0) + 1;
  memory.set(key, count);
  return count > limit;
}

const DEFAULT_MODELS = [
  "z-ai/glm-5.3:free",
  "openrouter/free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
];

// Ollama 클라우드 모델. OLLAMA_API_KEY가 등록돼 있을 때만 선택 목록에 나타난다.
// 목록에서는 "ollama/<모델>" 형태로 구분하고, 기본값은 무료 Gemini 모델로 둬서
// 사용자가 직접 고를 때만 유료일 수 있는 Ollama 클라우드를 호출한다.
export const OLLAMA_PREFIX = "ollama/";
const DEFAULT_OLLAMA_MODEL = "glm-5.3-flash";

export function ollamaApiKey(): string | undefined {
  return process.env.OLLAMA_API_KEY?.trim() || undefined;
}

export function ollamaModel(): string {
  return process.env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
}

// Groq 모델. GROQ_API_KEY가 등록돼 있을 때만 선택 목록에 "groq/<모델>"로 나타난다.
// 기본 모델은 Groq 프로덕션 모델인 Llama 3.3 70B Versatile.
export const GROQ_PREFIX = "groq/";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

export function groqApiKey(): string | undefined {
  return process.env.GROQ_API_KEY?.trim() || undefined;
}

export function groqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

// Cloudflare Workers AI 모델. CLOUDFLARE_ACCOUNT_ID와 CLOUDFLARE_API_TOKEN이
// 둘 다 등록돼 있을 때만 "cloudflare/<모델>"로 나타난다.
export const CLOUDFLARE_PREFIX = "cloudflare/";
const DEFAULT_CLOUDFLARE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export function cloudflareAccountId(): string | undefined {
  return process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || undefined;
}

export function cloudflareApiToken(): string | undefined {
  // Vercel에 오타 이름(LOUDFLARE_API_TOKEN)으로 등록된 경우도 함께 읽는다.
  // Sensitive 변수는 이름을 바꿀 수 없어 코드에서 흡수한다.
  return (
    process.env.CLOUDFLARE_API_TOKEN?.trim() ||
    process.env.LOUDFLARE_API_TOKEN?.trim() ||
    undefined
  );
}

export function cloudflareModel(): string {
  return process.env.CLOUDFLARE_MODEL?.trim() || DEFAULT_CLOUDFLARE_MODEL;
}

// Google Gemini 모델. GEMINI_API_KEY가 등록돼 있을 때만 "gemini/<모델>"로 나타난다.
// 기본 모델은 무료 티어 한도가 넉넉하고 빠른 Gemini 3.5 Flash-Lite.
export const GEMINI_PREFIX = "gemini/";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export function geminiApiKey(): string | undefined {
  return process.env.GEMINI_API_KEY?.trim() || undefined;
}

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

// Meta Muse 모델. MUSE_API_KEY가 등록돼 있을 때만 "muse/<모델>"로 나타난다.
// 유료라서 자동 전환 대상에는 넣지 않고, 직접 고를 때만 호출한다.
export const MUSE_PREFIX = "muse/";
const DEFAULT_MUSE_MODEL = "muse-spark-1.3";

export function museApiKey(): string | undefined {
  return process.env.MUSE_API_KEY?.trim() || undefined;
}

export function museModel(): string {
  return process.env.MUSE_MODEL?.trim() || DEFAULT_MUSE_MODEL;
}

// 화면에서 고를 수 있는 모델. 첫 번째가 기본값이며, 이 목록 밖의 모델은 호출하지 않는다.
// 기본값은 무료 한도가 넉넉한 Gemini(키가 있을 때)이고, 그다음 Groq,
// OpenRouter 무료 모델 순이다. OpenRouter 무료 모델은 하루 한도가 작아 뒤로 둔다.
// 유료일 수 있는 Ollama 클라우드는 맨 뒤에 둬 직접 고를 때만 호출된다.
// 관리자 페이지에서 저장한 기본 모델(defaultOverride)이 목록에 있으면 맨 앞으로 올린다.
export function allowedModels(defaultOverride?: string): string[] {
  const listed = (process.env.OPENROUTER_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const primary = process.env.OPENROUTER_MODEL?.trim();
  const rest = listed.length > 0 ? listed : DEFAULT_MODELS;
  const openRouterModels = [...new Set(primary ? [primary, ...rest] : rest)];
  const models: string[] = [];
  if (geminiApiKey()) models.push(`${GEMINI_PREFIX}${geminiModel()}`);
  if (groqApiKey()) models.push(`${GROQ_PREFIX}${groqModel()}`);
  models.push(...openRouterModels);
  if (cloudflareAccountId() && cloudflareApiToken()) {
    models.push(`${CLOUDFLARE_PREFIX}${cloudflareModel()}`);
  }
  if (ollamaApiKey()) models.push(`${OLLAMA_PREFIX}${ollamaModel()}`);
  if (museApiKey()) models.push(`${MUSE_PREFIX}${museModel()}`);
  if (defaultOverride && models.includes(defaultOverride)) {
    return [defaultOverride, ...models.filter((m) => m !== defaultOverride)];
  }
  return models;
}
