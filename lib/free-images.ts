// 키 없이 쓰는 무료 이미지 소스(Openverse, CC/퍼블릭도메인) 검색.
// 여행·장소처럼 사진이 도움이 되는 질문에만 쓴다. 익명 한도(분당 20, 하루 200)를
// 아끼려고 결과를 메모리에 1시간 캐시하고, 실패하면 빈 배열로 조용히 넘어간다.

export type FreeImage = {
  thumbUrl: string;
  pageUrl: string;
  title: string;
  creator: string;
  license: string;
  source: string;
};

const TOPIC_RE =
  /여행|관광|명소|핫플|가볼|볼거리|먹거리|숙소|호텔|온천|해변|바다|섬|산|공원|축제|도시|마을|소도시|풍경|사진|일본|한국|제주|부산|서울|교토|오사카|도쿄|홋카이도|오키나와|마쓰에|요나고|우스키|요코테|travel|trip|tour|visit|hotel|beach|island|festival/i;

// 한국어 지명·주제를 Openverse 검색이 잘 되는 영어로 바꾼다.
const TERM_MAP: [RegExp, string][] = [
  [/마쓰에/g, "Matsue castle"],
  [/요나고/g, "Yonago"],
  [/우스키/g, "Usuki"],
  [/요코테/g, "Yokote kamakura"],
  [/교토/g, "Kyoto"],
  [/오사카/g, "Osaka"],
  [/도쿄/g, "Tokyo"],
  [/홋카이도/g, "Hokkaido"],
  [/오키나와/g, "Okinawa"],
  [/제주/g, "Jeju island"],
  [/부산/g, "Busan"],
  [/서울/g, "Seoul"],
  [/일본/g, "Japan"],
  [/한국/g, "Korea"],
  [/온천/g, "onsen hot spring"],
  [/해변|바다/g, "beach"],
  [/축제/g, "festival"],
  [/소도시/g, "small town"],
  [/겨울|눈/g, "winter snow"],
  [/벚꽃/g, "cherry blossom"],
  [/단풍/g, "autumn leaves"],
];

export function isImageTopic(text: string): boolean {
  return TOPIC_RE.test(text);
}

export function buildImageQuery(text: string): string {
  let q = text;
  for (const [re, en] of TERM_MAP) q = q.replace(re, ` ${en} `);
  // 한국어 조사·요청 표현을 걷어내고 남은 영문/숫자 단어만 쓴다.
  const words = q
    .replace(/[^A-Za-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
  const unique = [...new Set(words)].slice(0, 6);
  return unique.length > 0 ? unique.join(" ") : "Japan travel scenery";
}

const cache = new Map<string, { at: number; images: FreeImage[] }>();
const CACHE_MS = 60 * 60 * 1000;

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function searchFreeImages(query: string): Promise<FreeImage[]> {
  const key = query.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.images;

  const url = new URL("https://api.openverse.org/v1/images/");
  url.searchParams.set("q", query);
  url.searchParams.set("page_size", "6");
  url.searchParams.set("license_type", "all");
  url.searchParams.set("filter_dead", "false");
  url.searchParams.set("mature", "false");

  let images: FreeImage[] = [];
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "PROJECT-AIG7/1.0 (chatbot)" },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        results?: Record<string, unknown>[];
      };
      images = (data.results ?? [])
        .map((r) => {
          const thumbUrl = httpsUrl(r.thumbnail) ?? httpsUrl(r.url);
          const pageUrl = httpsUrl(r.foreign_landing_url) ?? thumbUrl;
          if (!thumbUrl || !pageUrl) return null;
          return {
            thumbUrl,
            pageUrl,
            title: typeof r.title === "string" ? r.title.slice(0, 80) : "",
            creator:
              typeof r.creator === "string" ? r.creator.slice(0, 60) : "",
            license:
              typeof r.license === "string"
                ? r.license.toUpperCase().slice(0, 20)
                : "",
            source:
              typeof r.source === "string" ? r.source.slice(0, 40) : "",
          };
        })
        .filter((x): x is FreeImage => x !== null)
        .slice(0, 3);
    }
  } catch {
    images = [];
  }
  cache.set(key, { at: Date.now(), images });
  return images;
}
