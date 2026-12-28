import { createHash } from "node:crypto";

// Upstash Redis REST. Vercel 연동 시 생기는 KV_REST_API_* 이름도 받는다.
const REDIS_URL =
  process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
const REDIS_TOKEN =
  process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;

export const hasRedis = Boolean(REDIS_URL && REDIS_TOKEN);

export async function redis(
  commands: (string | number)[][],
  timeoutMs = 3000,
) {
  const res = await fetch(`${REDIS_URL}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}` },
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

const WINDOW_SECONDS = 60;
const memory = new Map<string, number>();

// 1분 단위로 IP별 요청 수를 센다. 제한을 넘으면 true.
// Redis가 없으면 서버 인스턴스 메모리로 세므로, 인스턴스가 여러 개면 느슨해진다.
export async function isRateLimited(request: Request, scope: string) {
  const limit = Number(process.env.RATE_LIMIT_PER_MINUTE) || 10;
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
// 목록에서는 "ollama/<모델>" 형태로 구분하고, 기본값은 무료 OpenRouter 모델로 둬서
// 사용자가 직접 고를 때만 유료일 수 있는 Ollama 클라우드를 호출한다.
export const OLLAMA_PREFIX = "ollama/";
const DEFAULT_OLLAMA_MODEL = "glm-5.3-flash";

export function ollamaApiKey(): string | undefined {
  return process.env.OLLAMA_API_KEY?.trim() || undefined;
}

export function ollamaModel(): string {
  return process.env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
}

// 화면에서 고를 수 있는 모델. 첫 번째가 기본값이며, 이 목록 밖의 모델은 호출하지 않는다.
// 관리자 페이지에서 저장한 기본 모델(defaultOverride)이 목록에 있으면 맨 앞으로 올린다.
export function allowedModels(defaultOverride?: string): string[] {
  const listed = (process.env.OPENROUTER_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const primary = process.env.OPENROUTER_MODEL?.trim();
  const rest = listed.length > 0 ? listed : DEFAULT_MODELS;
  const models = [...new Set(primary ? [primary, ...rest] : rest)];
  if (ollamaApiKey()) models.push(`${OLLAMA_PREFIX}${ollamaModel()}`);
  if (defaultOverride && models.includes(defaultOverride)) {
    return [defaultOverride, ...models.filter((m) => m !== defaultOverride)];
  }
  return models;
}
