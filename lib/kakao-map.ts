// 장소·맛집·여행 답변에 카카오맵 검색 링크를 붙이기 위한 공용 로직.
// 웹 챗봇 버튼과 카카오톡 스킬 카드가 같은 추출 규칙을 쓴다.

export type MapPlace = { label: string; query: string };

export function kakaoMapUrl(query: string): string {
  return `https://map.kakao.com/?q=${encodeURIComponent(query)}`;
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

export function extractMapPlaces(utterance: string, answer: string): MapPlace[] {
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

