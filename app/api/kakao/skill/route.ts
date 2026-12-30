import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";

// 카카오 i 오픈빌더 스킬 서버.
// - 요청: userRequest.utterance / userRequest.callbackUrl 을 읽는다.
// - callbackUrl이 있으면 useCallback:true를 먼저 돌려주고(오픈빌더 5초 제한 회피),
//   답변 완성 후 callbackUrl로 최종 simpleText를 POST한다(콜백 유효시간 1분).
// - callbackUrl이 없으면 답변을 기다려 바로 simpleText로 응답한다.
// 답변 생성은 기존 /api/chat 로직(모델 폴백·관리자 설정·로그)을 그대로 재사용한다.

export const maxDuration = 60;

type KakaoSkillRequest = {
  userRequest?: {
    utterance?: string;
    callbackUrl?: string;
    user?: {
      id?: string;
      properties?: {
        botUserKey?: string;
        plusfriendUserKey?: string;
        appUserId?: string;
      };
    };
  };
  action?: { params?: Record<string, string> };
} | null;

const MAX_SIMPLE_TEXT = 1000;
const MAX_OUTPUTS = 3;

type MapPlace = { label: string; query: string };

function kakaoMapUrl(query: string): string {
  return `https://map.kakao.com/?q=${encodeURIComponent(query)}`;
}

function simpleTextResponse(text: string, mapPlaces: MapPlace[] = []) {
  const clean = toPlainText(text) || "답변을 만들지 못했어요. 다시 물어봐 주세요.";
  // 지도 카드(textCard)가 말풍선 1개를 쓰므로 텍스트는 최대 2개로 줄인다.
  const maxChunks = mapPlaces.length > 0 ? MAX_OUTPUTS - 1 : MAX_OUTPUTS;
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > 0 && chunks.length < maxChunks) {
    if (rest.length <= MAX_SIMPLE_TEXT) {
      chunks.push(rest);
      break;
    }
    // 문장/줄 경계에서 자른다.
    let cut = rest.lastIndexOf("\n", MAX_SIMPLE_TEXT);
    if (cut < MAX_SIMPLE_TEXT * 0.5) cut = MAX_SIMPLE_TEXT;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest.length > 0 && chunks.length === maxChunks) {
    // 남은 내용은 웹 챗봇에서 이어 보도록 안내한다.
    const note = "\n\n…길어서 여기까지만 보여드려요. 전체 답변은 웹 챗봇에서 확인해 주세요.";
    chunks[maxChunks - 1] =
      chunks[maxChunks - 1].slice(0, MAX_SIMPLE_TEXT - note.length) + note;
  }
  const outputs: Array<Record<string, unknown>> = chunks.map((chunk) => ({
    simpleText: { text: chunk.slice(0, MAX_SIMPLE_TEXT) },
  }));
  if (mapPlaces.length > 0) {
    // 카카오맵 검색 링크를 webLink 버튼 카드로 붙인다.
    // textCard: 제목 50자, 제목+설명 400자, 세로 버튼 최대 3개.
    outputs.push({
      textCard: {
        title: "카카오맵에서 보기",
        description: mapPlaces
          .map((place) => `🗺 ${place.label}`)
          .join("\n")
          .slice(0, 340),
        buttons: mapPlaces.slice(0, 3).map((place) => ({
          action: "webLink",
          label: `🗺 ${place.label}`.slice(0, 20),
          webLinkUrl: kakaoMapUrl(place.query),
        })),
        buttonLayout: "vertical",
      },
    });
  }
  return {
    version: "2.0",
    template: { outputs },
  };
}

// 장소·맛집·여행 질문이면 카카오맵 검색어를 뽑는다. 아니면 빈 배열.
// 답변 속 굵은 글씨/목록의 장소명을 우선하고, 질문의 지역명을 앞에 붙여
// 동명 지점 오검색을 줄인다. 확실하지 않으면 질문 자체를 검색어로 쓴다.
const PLACE_INTENT =
  /맛집|카페|식당|음식점|베이커리|술집|여행|관광|숙소|호텔|펜션|게스트하우스|위치|주소|지도|길찾기|가는\s*(길|법)|주차장?|놀거리|볼거리|데이트|산책|등산|해변|해수욕장|시장|공원|박물관|미술관|전시회|공연장|공항|터미널|근처|주변|어디(에|야|임|인가|있)/;
const GENERIC_BOLD =
  /결론|주의|추천|장점|단점|가격|위치|주소|영업시간|메뉴|특징|요약|참고|팁|정보|소개|설명|이유|방법|시간|비용|예약|주차|분위기|대표|인기|후기|평점|거리|교통|준비물|일정|코스$|원$|시$|분$/;

function cleanPlaceName(raw: string): string {
  return raw
    .replace(/[*_`#[\]()]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:\d+[.)]\s*)/, "")
    .replace(/[:：]$/, "")
    .trim();
}

function extractMapPlaces(utterance: string, answer: string): MapPlace[] {
  const question = utterance.trim();
  if (/어디서\s*(사|구매|다운|구할)/.test(question)) return [];
  const intent = PLACE_INTENT.test(question) || /(?:주소|위치|지도)\s*[:：]/.test(answer);
  if (!intent) return [];

  // 질문에서 지역/장소 맥락 추출 (예: "강남역 맛집" → 지역 "강남역")
  let area = "";
  let questionQuery = "";
  const category = question.match(
    /^(.{2,30}?)(?:에서|에|의)?\s*(맛집|카페|식당|음식점|숙소|호텔|펜션|관광지|놀거리|볼거리|데이트\s*코스|산책로|시장|공원)/,
  );
  const locate = question.match(
    /^(.{2,30}?)(?:의|은|는|이|가)?\s*(위치|주소|지도|가는\s*길|가는법|길찾기)/,
  );
  const where = question.match(/^(.{2,30}?)(?:은|는|이|가)?\s+어디/);
  const trip = question.match(/^(.{2,20}?)(?:으로|로|에)?\s*여행/);
  if (category) {
    area = cleanPlaceName(category[1]);
    questionQuery = `${area} ${category[2]}`;
  } else if (locate) {
    area = cleanPlaceName(locate[1]);
    questionQuery = area;
  } else if (where && !/^(그|이|저|여기|저기)$/.test(cleanPlaceName(where[1]))) {
    area = cleanPlaceName(where[1]);
    questionQuery = area;
  } else if (trip && !/^(국내|해외|가족|혼자|커플|친구)/.test(cleanPlaceName(trip[1]))) {
    area = cleanPlaceName(trip[1]);
    questionQuery = area;
  } else if (/지도/.test(question)) {
    questionQuery = cleanPlaceName(
      question.replace(/지도.*$/, "").replace(/(보여줘|찾아줘|알려줘)$/, ""),
    );
    area = questionQuery;
  }

  const places: MapPlace[] = [];
  const seen = new Set<string>();
  const add = (labelRaw: string) => {
    const label = cleanPlaceName(labelRaw);
    if (label.length < 2 || label.length > 30) return;
    if (GENERIC_BOLD.test(label)) return;
    const key = label.replace(/\s/g, "");
    if (seen.has(key)) return;
    seen.add(key);
    const query =
      area && !label.includes(area) && label !== questionQuery
        ? `${area} ${label}`
        : label;
    places.push({ label, query });
  };

  // 답변 속 장소명: 굵은 글씨 우선, 그다음 목록 항목
  for (const match of answer.matchAll(/\*\*([^*]{2,30})\*\*/g)) {
    if (places.length >= 3) break;
    add(match[1]);
  }
  if (places.length === 0) {
    for (const line of answer.split("\n")) {
      if (places.length >= 3) break;
      const item = line.match(/^\s*(?:[-•]|\d+[.)])\s*([^:：\-–—]{2,30})[:：\-–—]/);
      if (item) add(item[1]);
    }
  }
  // 답변에서 못 뽑으면 질문 검색어로 지도 링크 하나를 붙인다.
  if (places.length === 0 && questionQuery.length >= 2) {
    places.push({ label: questionQuery, query: questionQuery });
  }
  return places.slice(0, 3);
}

// 카카오톡 simpleText는 마크다운을 렌더링하지 않으므로 서식을 걷어낸다.
function toPlainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (block) =>
      block.replace(/```\w*\n?/g, "").trim(),
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "") // 표 구분선
    .replace(/^\s*\|(.+)\|\s*$/gm, (_m, row: string) =>
      row
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(" · "),
    )
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// 콜백 URL은 https 공개 주소만 허용한다(내부망/메타데이터 SSRF 방지).
function validCallbackUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      host.includes(":")
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}


// 허용 목록: KAKAO_ALLOWED_USER_KEYS에 botUserKey를 쉼표/공백/줄바꿈으로 나열하면
// 그 사용자만 챗봇을 쓸 수 있다. 비어 있으면 누구나 사용 가능(초기 설정용).
// 본인 키 확인: 카카오톡에서 "내 사용자 키"라고 보내면 본인에게만 키를 알려준다.
function userKeys(body: KakaoSkillRequest): string[] {
  const user = body?.userRequest?.user;
  return [
    user?.properties?.botUserKey,
    user?.id,
    user?.properties?.plusfriendUserKey,
    user?.properties?.appUserId,
  ].filter((v): v is string => Boolean(v?.trim())).map((v) => v.trim());
}

function isAllowed(body: KakaoSkillRequest): boolean {
  const raw = process.env.KAKAO_ALLOWED_USER_KEYS?.trim();
  if (!raw) return true;
  const allowed = new Set(raw.split(/[\s,]+/).filter(Boolean));
  return userKeys(body).some((key) => allowed.has(key));
}

async function generateReply(
  request: Request,
  utterance: string,
  kakaoUserId: string | undefined,
): Promise<string> {
  const origin = new URL(request.url).origin;
  // 카카오 사용자별로 /api/chat 속도 제한 버킷을 나눈다(원문 ID는 보내지 않음).
  const bucket = createHash("sha256")
    .update(kakaoUserId || "anonymous")
    .digest("hex")
    .slice(0, 16);
  const startedAt = Date.now();
  const res = await fetch(`${origin}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": `kakao-${bucket}`,
    },
    body: JSON.stringify({
      messages: [{ role: "user", content: utterance }],
      // 카카오톡은 빠른 Groq 우선·짧은 답변 모드로 호출한다.
      fast: true,
    }),
    signal: AbortSignal.timeout(45_000),
    cache: "no-store",
  });
  console.info(
    "카카오 스킬 답변",
    res.headers.get("x-model") || "unknown",
    `${Date.now() - startedAt}ms`,
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(data?.error || `chat ${res.status}`);
  }
  return res.text();
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "PROJECT AIG7 Kakao skill",
    usage: "POST Kakao i Open Builder skill payload to this URL",
  });
}

export async function POST(request: Request) {
  // 선택적 공유 비밀키. KAKAO_SKILL_SECRET를 등록하면 오픈빌더 스킬 헤더
  // (x-kakao-skill-secret)에 같은 값을 넣어야 호출할 수 있다. 미등록 시 공개.
  const secret = process.env.KAKAO_SKILL_SECRET?.trim();
  if (secret && request.headers.get("x-kakao-skill-secret") !== secret) {
    return NextResponse.json(
      simpleTextResponse("인증에 실패했어요."),
      { status: 401 },
    );
  }

  let body: KakaoSkillRequest;
  try {
    body = (await request.json()) as KakaoSkillRequest;
  } catch {
    return NextResponse.json(simpleTextResponse("요청 형식이 올바르지 않아요."));
  }

  const utterance = String(body?.userRequest?.utterance ?? "").trim();
  if (!utterance) {
    return NextResponse.json(
      simpleTextResponse("안녕하세요! 꼼꼼이예요. 궁금한 걸 물어봐 주세요."),
    );
  }
  // 본인 키 확인 명령은 허용 목록과 무관하게 본인에게만 답한다.
  if (/^(내\s*(사용자\s*)?키|botUserKey)$/i.test(utterance)) {
    const key = userKeys(body)[0];
    return NextResponse.json(
      simpleTextResponse(
        key
          ? `내 사용자 키예요. 관리자에게만 개인적으로 전해 주세요.\n\n${key}`
          : "사용자 키를 확인할 수 없어요.",
      ),
    );
  }
  if (!isAllowed(body)) {
    return NextResponse.json(
      simpleTextResponse(
        "이 챗봇은 허용된 분만 사용할 수 있어요. 사용을 원하시면 관리자에게 문의해 주세요. (본인 확인용 키는 '내 사용자 키'라고 보내면 확인할 수 있어요.)",
      ),
    );
  }
  if (utterance.length > 4000) {
    return NextResponse.json(
      simpleTextResponse("질문이 너무 길어요. 4000자 이하로 줄여 주세요."),
    );
  }

  const callbackUrl = validCallbackUrl(body?.userRequest?.callbackUrl);
  const userId = body?.userRequest?.user?.id;

  if (callbackUrl) {
    // 먼저 콜백 사용을 알리고, 답변은 완성되는 대로 콜백으로 보낸다.
    after(async () => {
      let payload: ReturnType<typeof simpleTextResponse>;
      try {
        const reply = await generateReply(request, utterance, userId);
        payload = simpleTextResponse(reply, extractMapPlaces(utterance, reply));
      } catch (err) {
        console.warn(
          "카카오 스킬 답변 실패",
          err instanceof Error ? err.message : "unknown",
        );
        payload = simpleTextResponse(
          "지금은 답변을 만들 수 없어요. 잠시 후 다시 물어봐 주세요.",
        );
      }
      try {
        await fetch(callbackUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (err) {
        console.warn(
          "카카오 콜백 전송 실패",
          err instanceof Error ? err.name : "unknown",
        );
      }
    });
    return NextResponse.json({ version: "2.0", useCallback: true });
  }

  try {
    const reply = await generateReply(request, utterance, userId);
    return NextResponse.json(
      simpleTextResponse(reply, extractMapPlaces(utterance, reply)),
    );
  } catch (err) {
    console.warn(
      "카카오 스킬 답변 실패",
      err instanceof Error ? err.message : "unknown",
    );
    return NextResponse.json(
      simpleTextResponse("지금은 답변을 만들 수 없어요. 잠시 후 다시 물어봐 주세요."),
    );
  }
}
