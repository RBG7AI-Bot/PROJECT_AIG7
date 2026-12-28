// 네이버 검색 API (NAVER API HUB) 연동 — 서버 전용 모듈입니다.
//
// NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 환경 변수가 둘 다 있을 때만 동작하고,
// 없거나 검색이 실패하면 null을 돌려줘서 기존 동작(검색 없는 답변)으로
// 조용히 돌아갑니다. 키는 서버에서만 읽으므로 브라우저에 노출되지 않습니다.
//
// API 계약 (네이버 클라우드 공식 문서, 2026-12 확인):
// - Base URL: https://naverapihub.apigw.ntruss.com
// - GET /search/v1/webkr | /search/v1/news | /search/v1/blog
//   쿼리: query(필수), display(1~100), start(1~1000), sort(sim|date, webkr 제외), format(json|xml)
// - 헤더: X-NCP-APIGW-API-KEY-ID = Client ID, X-NCP-APIGW-API-KEY = Client Secret
// - 응답: { lastBuildDate, total, start, display, items: [{ title, link, description, ... }] }
//   title/description의 검색어 일치 부분은 <b> 태그로 감싸져 옵니다.
//   news items에는 pubDate, blog items에는 postdate(YYYYMMDD)가 추가로 옵니다.

const NAVER_API_BASE = "https://naverapihub.apigw.ntruss.com";
const SEARCH_TIMEOUT_MS = 3500;
const MAX_RESULTS = 8;

type NaverCategory = {
  path: string;
  label: string;
  display: number;
};

const CATEGORIES: NaverCategory[] = [
  { path: "/search/v1/webkr", label: "웹문서", display: 3 },
  { path: "/search/v1/news", label: "뉴스", display: 3 },
  { path: "/search/v1/blog", label: "블로그", display: 3 },
];

type NaverItem = {
  title?: unknown;
  link?: unknown;
  description?: unknown;
  pubDate?: unknown;
  postdate?: unknown;
};

type SearchResult = {
  category: string;
  title: string;
  snippet: string;
  link: string;
  date: string | null;
};

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function formatDate(item: NaverItem): string | null {
  if (typeof item.pubDate === "string" && item.pubDate.trim()) {
    const parsed = new Date(item.pubDate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return item.pubDate.trim();
  }
  if (typeof item.postdate === "string" && /^\d{8}$/.test(item.postdate)) {
    const d = item.postdate;
    return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  }
  return null;
}

async function searchCategory(
  category: NaverCategory,
  query: string,
  clientId: string,
  clientSecret: string,
): Promise<SearchResult[]> {
  const url = new URL(NAVER_API_BASE + category.path);
  url.searchParams.set("query", query);
  url.searchParams.set("display", String(category.display));
  url.searchParams.set("start", "1");
  url.searchParams.set("format", "json");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        "X-NCP-APIGW-API-KEY-ID": clientId,
        "X-NCP-APIGW-API-KEY": clientSecret,
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return [];

    // API HUB는 JSON 본문을 text/plain으로 돌려줄 수 있어 본문을 직접 파싱합니다.
    const data = JSON.parse(await response.text()) as { items?: unknown };
    if (!Array.isArray(data.items)) return [];

    const results: SearchResult[] = [];
    for (const raw of data.items as NaverItem[]) {
      const title = typeof raw.title === "string" ? stripHtml(raw.title) : "";
      const link = typeof raw.link === "string" ? raw.link.trim() : "";
      if (!title || !/^https?:\/\//.test(link)) continue;
      results.push({
        category: category.label,
        title,
        snippet:
          typeof raw.description === "string"
            ? stripHtml(raw.description)
            : "",
        link,
        date: formatDate(raw),
      });
    }
    return results;
  } catch {
    // 네트워크 오류/타임아웃/파싱 실패는 검색 없이 진행합니다.
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 최신 사용자 질문으로 네이버를 검색해, 시스템 프롬프트에 붙일 컨텍스트
 * 문자열을 만듭니다. 키가 없거나 결과가 없으면 null을 반환합니다.
 */
export async function buildNaverSearchContext(
  query: string,
): Promise<string | null> {
  const clientId = process.env.NAVER_CLIENT_ID?.trim();
  const clientSecret = process.env.NAVER_CLIENT_SECRET?.trim();
  const trimmedQuery = query.trim().slice(0, 200);
  if (!clientId || !clientSecret || trimmedQuery.length < 2) return null;

  const settled = await Promise.allSettled(
    CATEGORIES.map((category) =>
      searchCategory(category, trimmedQuery, clientId, clientSecret),
    ),
  );

  const seen = new Set<string>();
  const results: SearchResult[] = [];
  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    for (const result of outcome.value) {
      if (seen.has(result.link)) continue;
      seen.add(result.link);
      results.push(result);
      if (results.length >= MAX_RESULTS) break;
    }
    if (results.length >= MAX_RESULTS) break;
  }
  if (results.length === 0) return null;

  const lines = results.map((result, index) => {
    const datePart = result.date ? ` (${result.date})` : "";
    const snippetPart = result.snippet ? `\n   ${result.snippet}` : "";
    return `${index + 1}. [${result.category}] ${result.title}${datePart}\n   ${result.link}${snippetPart}`;
  });

  return [
    "아래는 사용자의 질문으로 네이버에서 검색한 최신 결과입니다.",
    "질문과 관련이 있으면 이 결과를 근거로 한국어로 답하고, 활용한 출처는 답변 끝에 마크다운 링크([제목](주소))로 표시하세요.",
    "검색 결과와 무관한 질문(인사, 잡담 등)이면 검색 결과를 무시하고 평소대로 답하세요.",
    "검색 결과에 없는 내용을 지어내지 말고, 결과가 부족하면 그 점을 솔직히 말하세요.",
    "",
    ...lines,
  ].join("\n");
}
