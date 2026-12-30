// 키 없이 쓰는 무료 이미지: Wikimedia Commons.
// 관련성 원칙: 답변에 실제로 등장한 지명을 특정해 검색하고, 파일 제목에 그
// 지명이 들어간 사진만 쓴다. 확실하지 않으면 이미지를 붙이지 않는다.
// (Openverse 익명 검색은 "Japan small town" 같은 일반 질의에 NASA 지구 사진
// 같은 무관한 결과를 돌려줘서 교체했다.)

export type FreeImage = {
  thumbUrl: string;
  pageUrl: string;
  title: string;
  creator: string;
  license: string;
  source: string;
};

const TOPIC_RE =
  /여행|관광|명소|핫플|가볼|볼거리|먹거리|숙소|호텔|온천|해변|바다|섬|산|공원|축제|도시|마을|소도시|풍경|사진|일본|한국|제주|부산|서울|교토|오사카|도쿄|홋카이도|오키나와|마쓰에|travel|trip|tour|visit|hotel|beach|island|festival/i;

type Place = { ko: string; en: string; query?: string; token?: string };

// 한국어 지명 -> Commons 검색이 잘 되는 영어 지명.
const PLACES: Place[] = [
  // 일본
  { ko: "마쓰에", en: "Matsue", query: "Matsue Castle" },
  { ko: "요나고", en: "Yonago" },
  { ko: "우스키", en: "Usuki", query: "Usuki Oita" },
  { ko: "요코테", en: "Yokote", query: "Yokote kamakura" },
  { ko: "쓰와노", en: "Tsuwano" },
  { ko: "츠와노", en: "Tsuwano" },
  { ko: "키요사토", en: "Kiyosato", query: "Kiyosato Yamanashi" },
  { ko: "오가현", en: "Oga", query: "Namahage Oga" },
  { ko: "교토", en: "Kyoto" },
  { ko: "오사카", en: "Osaka" },
  { ko: "도쿄", en: "Tokyo" },
  { ko: "홋카이도", en: "Hokkaido" },
  { ko: "오키나와", en: "Okinawa" },
  { ko: "삿포로", en: "Sapporo" },
  { ko: "후쿠오카", en: "Fukuoka" },
  { ko: "나고야", en: "Nagoya" },
  { ko: "고베", en: "Kobe" },
  { ko: "나라현", en: "Nara", query: "Nara Japan temple" },
  { ko: "가마쿠라", en: "Kamakura", query: "Kamakura Japan temple" },
  { ko: "하코네", en: "Hakone" },
  { ko: "가나자와", en: "Kanazawa" },
  { ko: "히로시마", en: "Hiroshima" },
  { ko: "나가사키", en: "Nagasaki" },
  { ko: "벳푸", en: "Beppu" },
  { ko: "유후인", en: "Yufuin" },
  { ko: "아오모리", en: "Aomori" },
  { ko: "센다이", en: "Sendai" },
  { ko: "니가타", en: "Niigata" },
  { ko: "다카야마", en: "Takayama" },
  { ko: "시라카와고", en: "Shirakawa-go", token: "shirakawa" },
  { ko: "구라시키", en: "Kurashiki" },
  { ko: "오노미치", en: "Onomichi" },
  { ko: "가고시마", en: "Kagoshima" },
  { ko: "구마모토", en: "Kumamoto" },
  { ko: "마쓰야마", en: "Matsuyama" },
  { ko: "아키타", en: "Akita" },
  { ko: "야마가타", en: "Yamagata" },
  { ko: "나가노", en: "Nagano" },
  { ko: "마쓰모토", en: "Matsumoto", query: "Matsumoto Castle" },
  { ko: "가루이자와", en: "Karuizawa" },
  { ko: "닛코", en: "Nikko", query: "Nikko Toshogu" },
  { ko: "아타미", en: "Atami" },
  { ko: "시즈오카", en: "Shizuoka" },
  { ko: "오카야마", en: "Okayama" },
  { ko: "돗토리", en: "Tottori", query: "Tottori sand dunes" },
  { ko: "미야자키", en: "Miyazaki" },
  { ko: "다마쓰쿠리", en: "Tamatsukuri", query: "Tamatsukuri onsen" },
  // 한국
  { ko: "서울", en: "Seoul" },
  { ko: "부산", en: "Busan" },
  { ko: "제주", en: "Jeju" },
  { ko: "경주", en: "Gyeongju" },
  { ko: "전주", en: "Jeonju", query: "Jeonju hanok" },
  { ko: "강릉", en: "Gangneung" },
  { ko: "속초", en: "Sokcho" },
  { ko: "여수", en: "Yeosu" },
  { ko: "통영", en: "Tongyeong" },
  { ko: "인천", en: "Incheon" },
  { ko: "대구", en: "Daegu" },
  { ko: "광주", en: "Gwangju" },
  { ko: "대전", en: "Daejeon" },
  { ko: "울산", en: "Ulsan" },
  { ko: "수원", en: "Suwon", query: "Suwon Hwaseong" },
  { ko: "춘천", en: "Chuncheon" },
  { ko: "안동", en: "Andong", query: "Andong Hahoe" },
  { ko: "담양", en: "Damyang" },
  { ko: "순천", en: "Suncheon" },
  { ko: "목포", en: "Mokpo" },
  { ko: "포항", en: "Pohang" },
  { ko: "거제", en: "Geoje" },
  { ko: "남해", en: "Namhae" },
  { ko: "평창", en: "Pyeongchang" },
  { ko: "단양", en: "Danyang" },
  { ko: "부여", en: "Buyeo" },
  { ko: "공주", en: "Gongju" },
  // 그 외
  { ko: "파리", en: "Paris" },
  { ko: "런던", en: "London" },
  { ko: "로마", en: "Rome" },
  { ko: "바르셀로나", en: "Barcelona" },
  { ko: "뉴욕", en: "New York" },
  { ko: "하와이", en: "Hawaii" },
  { ko: "방콕", en: "Bangkok" },
  { ko: "다낭", en: "Da Nang", token: "da nang" },
  { ko: "타이베이", en: "Taipei" },
  { ko: "홍콩", en: "Hong Kong", token: "hong kong" },
  { ko: "싱가포르", en: "Singapore" },
];

export function isImageTopic(text: string): boolean {
  return TOPIC_RE.test(text);
}

// 텍스트에 등장한 지명을 등장 순서대로(중복 제거) 찾는다.
function findPlaces(text: string): Place[] {
  const found: { place: Place; at: number }[] = [];
  const seen = new Set<string>();
  for (const place of PLACES) {
    const at = text.indexOf(place.ko);
    if (at >= 0 && !seen.has(place.en)) {
      seen.add(place.en);
      found.push({ place, at });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.place);
}

// 답변이 있으면 답변 속 추천 지명이 기준이다. 답변에 아는 지명이 없으면
// 무관한 이미지를 붙이느니 붙이지 않는다. 답변 없이 일반 질문만 온 경우
// (예: "일본 소도시 여행")에는 대표 소도시 사진으로 답한다.
export function pickPlaces(question: string, answer?: string): Place[] {
  if (answer && answer.trim()) {
    return findPlaces(answer).slice(0, 3);
  }
  const fromQuestion = findPlaces(question);
  if (fromQuestion.length > 0) return fromQuestion.slice(0, 3);
  if (/일본|japan/i.test(question)) {
    return PLACES.filter((p) =>
      ["Tsuwano", "Usuki", "Yokote"].includes(p.en),
    );
  }
  if (/한국|korea/i.test(question)) {
    return PLACES.filter((p) =>
      ["Gyeongju", "Jeonju", "Jeju"].includes(p.en),
    );
  }
  return [];
}

const REJECT_RE =
  /nasa|space|earth|astronaut|satellite|\biss\b|collage|portrait|selfie|screenshot|\bmap\b|flag|logo|diagram|chart|station|ticket|interior|aerial|city hall|elementary|school|aquarium|diver|studio|mall|branch|museum|people|\bman\b|\bwoman\b|face/i;
const SCENERY_RE =
  /castle|temple|shrine|street|canal|river|mountain|snow|festival|onsen|coast|lake|park|garden|town|village|bridge|beach|island|hanok|palace|tower|harbor|harbour|valley|forest|waterfall/i;

const cache = new Map<string, { at: number; images: FreeImage[] }>();
const CACHE_MS = 60 * 60 * 1000;

function stripHtml(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()
    : "";
}

async function searchPlace(place: Place, limit: number): Promise<FreeImage[]> {
  const token = (place.token ?? place.en).toLowerCase();
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  url.searchParams.set("generator", "search");
  url.searchParams.set(
    "gsrsearch",
    `${place.query ?? place.en} filetype:bitmap`,
  );
  url.searchParams.set("gsrnamespace", "6");
  url.searchParams.set("gsrlimit", "20");
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|extmetadata|mime|size");
  url.searchParams.set("iiurlwidth", "800");

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "PROJECT-AIG7/1.0 (chatbot)" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: { pages?: Record<string, Record<string, unknown>> };
    };
    const pages = Object.values(data.query?.pages ?? {}).sort(
      (a, b) => Number(a.index ?? 99) - Number(b.index ?? 99),
    );
    const scored: { image: FreeImage; score: number }[] = [];
    for (const page of pages) {
      const title = typeof page.title === "string" ? page.title : "";
      const cleanTitle = title.replace(/^File:/, "");
      const lower = cleanTitle.toLowerCase();
      // 제목에 지명이 없으면 관련성을 보장할 수 없어 버린다.
      if (!lower.includes(token)) continue;
      if (REJECT_RE.test(cleanTitle)) continue;
      const info = (
        page.imageinfo as Record<string, unknown>[] | undefined
      )?.[0];
      if (!info || info.mime !== "image/jpeg") continue;
      const width = Number(info.width ?? 0);
      const height = Number(info.height ?? 0);
      if (width < 640 || height === 0) continue;
      const thumbUrl =
        typeof info.thumburl === "string" ? info.thumburl : null;
      const pageUrl =
        typeof info.descriptionurl === "string" ? info.descriptionurl : null;
      if (!thumbUrl?.startsWith("https://") || !pageUrl) continue;
      const meta = (info.extmetadata ?? {}) as Record<
        string,
        { value?: unknown }
      >;
      let score = 10;
      if (SCENERY_RE.test(cleanTitle)) score += 5;
      if (width >= height) score += 3;
      if (width >= 1600) score += 1;
      scored.push({
        score,
        image: {
          thumbUrl,
          pageUrl,
          title: cleanTitle.slice(0, 80),
          creator: stripHtml(meta.Artist?.value).slice(0, 60),
          license: stripHtml(meta.LicenseShortName?.value).slice(0, 20),
          source: "Wikimedia Commons",
        },
      });
    }
    scored.sort((a, b) => b.score - a.score);
    // 숫자만 다른 같은 장면 사진이 겹치지 않게 제목 뼈대로 중복 제거.
    const seen = new Set<string>();
    const out: FreeImage[] = [];
    for (const { image } of scored) {
      const skeleton = image.title
        .toLowerCase()
        .replace(/\d+/g, "")
        .replace(/[^a-z]+/g, " ")
        .trim();
      if (seen.has(skeleton)) continue;
      seen.add(skeleton);
      out.push(image);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

// 검색이 간헐적으로 빈 결과를 줄 때 쓰는, 제목에 지명이 확인된 대표 파일.
const FALLBACK_FILES: Record<string, string> = {
  Tsuwano: "File:View from Tsuwano-Ohashi Bridge.jpg",
  Usuki: "File:Usuki, Oita.jpg",
  Yokote: "File:Kamakura at Yokote Castle 202402.jpg",
  Matsue: "File:Matsue castle01bs4592.jpg",
  Kiyosato: "File:Kiyosato highland Jan 18, 2013 - Flickr - odako1.jpg",
  Oga: "File:Oga Onsenn-kyo.jpg",
};

async function fallbackImage(place: Place): Promise<FreeImage[]> {
  const title = FALLBACK_FILES[place.en];
  if (!title) return [];
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  url.searchParams.set("titles", title);
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|extmetadata|mime|size");
  url.searchParams.set("iiurlwidth", "800");
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "PROJECT-AIG7/1.0 (chatbot)" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: { pages?: Record<string, Record<string, unknown>> };
    };
    const page = Object.values(data.query?.pages ?? {})[0];
    const info = (page?.imageinfo as Record<string, unknown>[] | undefined)?.[0];
    const thumbUrl = typeof info?.thumburl === "string" ? info.thumburl : null;
    const pageUrl =
      typeof info?.descriptionurl === "string" ? info.descriptionurl : null;
    if (!thumbUrl?.startsWith("https://") || !pageUrl) return [];
    const meta = (info?.extmetadata ?? {}) as Record<string, { value?: unknown }>;
    return [{
      thumbUrl,
      pageUrl,
      title: title.replace(/^File:/, ""),
      creator: stripHtml(meta.Artist?.value).slice(0, 60),
      license: stripHtml(meta.LicenseShortName?.value).slice(0, 20),
      source: "Wikimedia Commons",
    }];
  } catch {
    return [];
  }
}

export async function searchFreeImages(
  question: string,
  answer?: string,
): Promise<FreeImage[]> {
  const places = pickPlaces(question, answer);
  if (places.length === 0) return [];
  const key = places.map((p) => p.en).join("|").toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.images;

  // 지명이 여럿이면 지명마다 1장, 하나면 그 지명에서 최대 3장.
  const perPlace = places.length === 1 ? 3 : 1;
  const results: FreeImage[][] = [];
  for (const place of places) {
    const found = await searchPlace(place, perPlace);
    results.push(found.length > 0 ? found : await fallbackImage(place));
  }
  const images = results.flat().slice(0, 3);
  if (images.length > 0) cache.set(key, { at: Date.now(), images });
  return images;
}
