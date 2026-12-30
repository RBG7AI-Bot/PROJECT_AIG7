// 관련 이미지: Google Custom Search(이미지)가 설정돼 있으면 1순위,
// 없거나 실패하면 키 없이 쓰는 Wikimedia Commons로 폴백한다.
// Google 키는 GOOGLE_CUSTOM_SEARCH_API_KEY + GOOGLE_CUSTOM_SEARCH_CX
// 환경 변수로만 읽고, 값은 로그에 남기지 않는다.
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

// 단순 대화(인사·농담·번역·계산·코드·창작)는 이미지를 붙이지 않는다.
// 그 외 질문은 주제 개체를 뽑아 관련 이미지를 찾고, 확실하지 않으면 비운다.
const SKIP_RE =
  /^(안녕|하이|헬로|고마워|감사|잘자|굿모닝)|농담|웃긴|번역|영어로|일본어로|중국어로|시\s*(써|지어)|소설|자기소개|몇\s*살|이름이|코드|함수|버그|에러|계산|더하기|빼기|곱하기|나누기|hello|hi\b|joke|translate/i;

type Place = { ko: string; en: string; query?: string; token?: string; also?: string };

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


// 제품·기술·음식·동물·명소 등 일반 주제 개체. 여행 지명과 같은 방식으로
// 답변/질문에 등장한 개체만 특정해 검색한다.
const TOPICS: Place[] = [
  { ko: "갤럭시북", en: "Samsung Notebook", query: "Samsung Notebook laptop", token: "samsung", also: "notebook|laptop|galaxy book" },
  { ko: "갤럭시 북", en: "Samsung Notebook", query: "Samsung Notebook laptop", token: "samsung", also: "notebook|laptop|galaxy book" },
  { ko: "LG 그램", en: "LG gram", query: "LG gram laptop", token: "lg gram", also: "gram" },
  { ko: "엘지 그램", en: "LG gram", query: "LG gram laptop", token: "lg gram" },
  { ko: "그램 노트북", en: "LG gram", query: "LG gram laptop", token: "lg gram" },
  { ko: "맥북", en: "MacBook", query: "MacBook laptop" },
  { ko: "아이폰", en: "iPhone", query: "iPhone" },
  { ko: "아이패드", en: "iPad", query: "iPad tablet" },
  { ko: "에어팟", en: "AirPods", query: "AirPods" },
  { ko: "애플워치", en: "Apple Watch", query: "Apple Watch", token: "apple watch" },
  { ko: "갤럭시워치", en: "Galaxy Watch", query: "Samsung Galaxy Watch", token: "galaxy watch" },
  { ko: "서피스", en: "Surface", query: "Microsoft Surface laptop", token: "surface", also: "surface|laptop" },
  { ko: "씽크패드", en: "ThinkPad", query: "ThinkPad laptop" },
  { ko: "플레이스테이션", en: "PlayStation", query: "PlayStation console" },
  { ko: "닌텐도", en: "Nintendo", query: "Nintendo Switch", token: "nintendo" },
  { ko: "엑스박스", en: "Xbox", query: "Xbox console" },
  { ko: "테슬라", en: "Tesla", query: "Tesla car", token: "tesla" },
  { ko: "노트북", en: "Laptop", query: "laptop computer", token: "laptop" },
  { ko: "스마트폰", en: "Smartphone", query: "smartphone" },
  { ko: "태블릿", en: "Tablet", query: "tablet computer", token: "tablet" },
  { ko: "헤드폰", en: "Headphones", query: "headphones" },
  { ko: "드론", en: "Drone", query: "drone aircraft", token: "drone" },
  { ko: "로봇", en: "Robot", query: "robot" },
  { ko: "양자컴퓨터", en: "Quantum computer", query: "quantum computer", token: "quantum" },
  { ko: "반도체", en: "Semiconductor", query: "semiconductor chip", token: "semiconductor|chip", also: "semiconductor|chip|wafer" },
  { ko: "전기차", en: "Electric car", query: "electric car", token: "electric" },
  { ko: "자전거", en: "Bicycle", query: "bicycle" },
  { ko: "비행기", en: "Airplane", query: "airplane" },
  { ko: "기차", en: "Train", query: "train railway", token: "train" },
  { ko: "고양이", en: "Cat", query: "cat" },
  { ko: "강아지", en: "Dog", query: "dog puppy", token: "dog|puppy", also: "dog|puppy" },
  { ko: "판다", en: "Panda", query: "giant panda", token: "panda" },
  { ko: "코알라", en: "Koala", query: "koala" },
  { ko: "캥거루", en: "Kangaroo", query: "kangaroo" },
  { ko: "펭귄", en: "Penguin", query: "penguin" },
  { ko: "호랑이", en: "Tiger", query: "tiger" },
  { ko: "사자", en: "Lion", query: "lion" },
  { ko: "코끼리", en: "Elephant", query: "elephant" },
  { ko: "기린", en: "Giraffe", query: "giraffe" },
  { ko: "여우", en: "Fox", query: "fox animal", token: "fox" },
  { ko: "토끼", en: "Rabbit", query: "rabbit" },
  { ko: "고래", en: "Whale", query: "whale" },
  { ko: "상어", en: "Shark", query: "shark" },
  { ko: "문어", en: "Octopus", query: "octopus" },
  { ko: "커피", en: "Coffee", query: "coffee cup", token: "coffee" },
  { ko: "김치", en: "Kimchi", query: "kimchi" },
  { ko: "비빔밥", en: "Bibimbap", query: "bibimbap" },
  { ko: "불고기", en: "Bulgogi", query: "bulgogi" },
  { ko: "떡볶이", en: "Tteokbokki", query: "tteokbokki" },
  { ko: "라면", en: "Ramen", query: "ramen noodles", token: "ramen" },
  { ko: "초밥", en: "Sushi", query: "sushi" },
  { ko: "피자", en: "Pizza", query: "pizza" },
  { ko: "햄버거", en: "Hamburger", query: "hamburger" },
  { ko: "맥주", en: "Beer", query: "beer glass", token: "beer" },
  { ko: "와인", en: "Wine", query: "wine glass", token: "wine" },
  { ko: "벚꽃", en: "Cherry blossom", query: "cherry blossom", token: "cherry" },
  { ko: "무지개", en: "Rainbow", query: "rainbow" },
  { ko: "폭포", en: "Waterfall", query: "waterfall" },
  { ko: "화산", en: "Volcano", query: "volcano" },
  { ko: "사막", en: "Desert", query: "desert dunes", token: "desert" },
  { ko: "에펠탑", en: "Eiffel Tower", query: "Eiffel Tower Paris", token: "eiffel" },
  { ko: "자유의 여신상", en: "Statue of Liberty", query: "Statue of Liberty", token: "liberty" },
  { ko: "만리장성", en: "Great Wall", query: "Great Wall of China", token: "great wall" },
  { ko: "피라미드", en: "Pyramid", query: "pyramid Egypt", token: "pyramid" },
  { ko: "타지마할", en: "Taj Mahal", query: "Taj Mahal", token: "taj mahal" },
  { ko: "콜로세움", en: "Colosseum", query: "Colosseum Rome", token: "colosseum" },
  { ko: "경복궁", en: "Gyeongbokgung", query: "Gyeongbokgung palace", token: "gyeongbokgung" },
  { ko: "한강", en: "Han River", query: "Han River Seoul", token: "han river" },
  { ko: "한복", en: "Hanbok", query: "hanbok" },
  { ko: "태권도", en: "Taekwondo", query: "taekwondo" },
  { ko: "축구", en: "Soccer", query: "soccer football", token: "soccer|football", also: "soccer|football" },
  { ko: "야구", en: "Baseball", query: "baseball" },
  { ko: "농구", en: "Basketball", query: "basketball" },
  { ko: "테니스", en: "Tennis", query: "tennis" },
  { ko: "골프", en: "Golf", query: "golf course", token: "golf" },
  { ko: "캠핑", en: "Camping", query: "camping tent", token: "camping|camp", also: "camping|camp|tent" },
  { ko: "낚시", en: "Fishing", query: "fishing" },
  { ko: "요가", en: "Yoga", query: "yoga" },
  { ko: "보름달", en: "Moon", query: "full moon", token: "moon" },
];
const ALL_ENTITIES: Place[] = [...TOPICS, ...PLACES];

export function isImageTopic(text: string): boolean {
  return text.trim().length >= 4 && !SKIP_RE.test(text.trim());
}

// 텍스트에 등장한 지명을 등장 순서대로(중복 제거) 찾는다.
function findPlaces(text: string): Place[] {
  const found: { place: Place; at: number }[] = [];
  const seen = new Set<string>();
  for (const place of ALL_ENTITIES) {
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
const EN_STOP = new Set(["The","This","That","What","When","Where","Which","January","February","March","April","May","June","July","August","September","October","November","December","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday","Korea","Korean","Japan","Japanese","Pro","Max","Ultra","Plus","Air","New","Best","Top"]);
// 사전에 없는 개체: 질문에 나온 영어 고유명사구와 답변에서 굵게 표시된
// 영어 용어만 후보로 삼는다(무작위 단어 검색으로 무관한 사진이 나오는 것 방지).
function extractEnglishEntities(question: string, answer?: string): Place[] {
  const sources = [question, ...(answer?.match(/\*\*([^*]{2,40})\*\*/g) ?? [])];
  const out: Place[] = []; const seen = new Set<string>();
  for (const src of sources) {
    const matches = src.match(/\b[A-Z][a-z]{2,}(?:\s+(?:[A-Z][a-z]{2,}|[0-9]+[A-Za-z]*|Pro|Max|Ultra|Air|Plus)){0,3}\b/g) ?? [];
    for (const m of matches) {
      const words = m.split(/\s+/);
      if (words.every((w) => EN_STOP.has(w))) continue;
      const key = m.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ko: m, en: m, query: m, token: words[0].toLowerCase() });
      if (out.length >= 3) return out;
    }
  }
  return out;
}

export function pickPlaces(question: string, answer?: string): Place[] {
  const merged: Place[] = []; const seen = new Set<string>();
  // 질문 개체(비교 대상 등)를 먼저, 답변 추천 개체를 뒤에 둔다.
  for (const p of [...findPlaces(question), ...(answer ? findPlaces(answer) : [])]) {
    if (!seen.has(p.en)) { seen.add(p.en); merged.push(p); }
  }
  // 일반 "노트북"은 구체 제품이 있으면 빼고, 구체 개체가 없을 때만 쓴다.
  const specific = merged.filter((p) => p.en !== "Laptop");
  const picked = (specific.length > 0 ? specific : merged).slice(0, 3);
  if (picked.length > 0) return picked;
  if (answer && answer.trim()) {
    const en = extractEnglishEntities(question, answer);
    if (en.length > 0) return en;
    return [];
  }
  const fromQuestion = extractEnglishEntities(question);
  if (fromQuestion.length > 0) return fromQuestion;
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
  /nasa|space|earth|astronaut|satellite|\biss\b|collage|portrait|selfie|screenshot|\bmap\b|flag|logo|diagram|chart|station|ticket|interior|aerial|city hall|elementary|school|aquarium|diver|studio|mall|branch|museum|people|\bman\b|\bwoman\b|face|bottom|mainboard|battery|charger|packaging|advertisement|poster|manual|box/i;
const SCENERY_RE =
  /castle|temple|shrine|street|canal|river|mountain|snow|festival|onsen|coast|lake|park|garden|town|village|bridge|beach|island|hanok|palace|tower|harbor|harbour|valley|forest|waterfall|laptop|notebook|computer|phone|console|car/i;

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
      if (!new RegExp(token).test(lower)) continue;
      if (place.also && !new RegExp(place.also).test(lower)) continue;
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
  "LG gram": "File:LG GRAM 15Z970 (1).jpg",
  "Samsung Notebook": "File:Samsung Notebook 9 With Pen.jpg",
  Cat: "File:Cat November 2010-1a.jpg",
  Panda: "File:Giant Panda in Beijing Zoo 1.JPG",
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

// Google Custom Search 이미지 검색. 환경 변수가 둘 다 있을 때만 동작하고,
// 형식이 이상하거나 호출이 실패하면 빈 배열을 돌려 Wikimedia로 폴백한다.
// 무료 한도는 하루 100건이라 개체마다 1회만 호출하고 결과는 캐시한다.
function googleSearchConfig(): { apiKey: string; cx: string } | null {
  const apiKey = process.env.GOOGLE_CUSTOM_SEARCH_API_KEY?.trim() ?? "";
  const cx = process.env.GOOGLE_CUSTOM_SEARCH_CX?.trim() ?? "";
  if (apiKey.length < 20 || !/^[\w:.-]{8,}$/.test(cx)) return null;
  return { apiKey, cx };
}

async function searchGooglePlace(
  place: Place,
  limit: number,
): Promise<FreeImage[]> {
  const config = googleSearchConfig();
  if (!config) return [];
  const url = new URL("https://www.googleapis.com/customsearch/v1");
  url.searchParams.set("key", config.apiKey);
  url.searchParams.set("cx", config.cx);
  url.searchParams.set("q", place.ko);
  url.searchParams.set("searchType", "image");
  url.searchParams.set("safe", "active");
  url.searchParams.set("num", "3");
  url.searchParams.set("hl", "ko");
  url.searchParams.set(
    "fields",
    "items(title,link,displayLink,image/thumbnailLink,image/contextLink,image/width,image/height)",
  );
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) {
      // 키·주소는 남기지 않고 상태 코드만 기록해 설정 문제를 진단한다.
      console.warn(`[images] Google Custom Search HTTP ${res.status}`);
      return [];
    }
    const data = (await res.json()) as {
      items?: {
        title?: unknown;
        link?: unknown;
        displayLink?: unknown;
        image?: {
          thumbnailLink?: unknown;
          contextLink?: unknown;
          width?: unknown;
          height?: unknown;
        };
      }[];
    };
    if (!data.items || data.items.length === 0) {
      console.warn("[images] Google Custom Search returned no items");
    }
    const out: FreeImage[] = [];
    const seen = new Set<string>();
    for (const item of data.items ?? []) {
      const title = typeof item.title === "string" ? item.title : "";
      const link = typeof item.link === "string" ? item.link : "";
      const thumb =
        typeof item.image?.thumbnailLink === "string"
          ? item.image.thumbnailLink
          : link;
      const pageUrl =
        typeof item.image?.contextLink === "string"
          ? item.image.contextLink
          : link;
      if (!thumb.startsWith("https://") || !pageUrl.startsWith("https://")) {
        continue;
      }
      if (REJECT_RE.test(title)) continue;
      if (seen.has(thumb)) continue;
      seen.add(thumb);
      out.push({
        thumbUrl: thumb,
        pageUrl,
        title: title.slice(0, 80),
        creator:
          typeof item.displayLink === "string"
            ? item.displayLink.slice(0, 60)
            : "",
        license: "",
        source: "Google 이미지 검색",
      });
      if (out.length >= limit) break;
    }
    return out;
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
  const google = googleSearchConfig() !== null;
  const key =
    (google ? "google|" : "commons|") +
    places.map((p) => p.en).join("|").toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.images;

  // 지명이 여럿이면 지명마다 1장, 하나면 그 지명에서 최대 3장.
  const perPlace = places.length === 1 ? 3 : 1;
  const results: FreeImage[][] = [];
  for (const place of places) {
    // Google 이미지 검색이 설정돼 있으면 먼저 쓰고, 비면 Commons로 폴백.
    let found = google ? await searchGooglePlace(place, perPlace) : [];
    if (found.length === 0) {
      // Commons에 갤럭시북 사진이 없어, 가장 가까운 삼성 노트북 대표 파일을 쓴다.
      found = place.en === "Samsung Notebook" ? await fallbackImage(place) : await searchPlace(place, perPlace);
      if (found.length === 0) found = await searchPlace(place, perPlace); // Commons 간헐적 빈 결과 재시도
      if (found.length === 0) found = await fallbackImage(place);
    }
    results.push(found);
  }
  const images = results.flat().slice(0, 3);
  if (images.length > 0) cache.set(key, { at: Date.now(), images });
  return images;
}
