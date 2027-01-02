"use client";

import {
  type ComponentPropsWithoutRef,
  useEffect,
  useRef,
  useState,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import {
  DOC_ACCEPT,
  IMAGE_ACCEPT,
  MAX_ATTACHMENTS,
  processFiles,
  type Attachment,
} from "@/lib/attachments";
import { extractMapPlaces, kakaoMapUrl } from "@/lib/kakao-map";
import {
  analyzeSentiment,
  isSentimentModelReady,
  preloadSentimentModel,
  type Sentiment,
} from "@/lib/sentiment";

type Message = {
  role: "user" | "assistant";
  content: string;
  error?: boolean;
  stopped?: boolean;
  model?: string;
  rating?: "up" | "down";
  sentiment?: Sentiment | "pending";
  attachments?: Attachment[];
  /** 생성/편집된 이미지 (원본은 메모리, 기록에는 썸네일만) */
  imageDataUrl?: string;
  imageThumbUrl?: string;
  imagePrompt?: string;
  imageKind?: "generate" | "edit";
  imagePending?: boolean;
  /** 여행·장소 답변에 붙는 무료(CC) 이미지 */
  freeImages?: {
    thumbUrl: string;
    pageUrl: string;
    title: string;
    creator: string;
    license: string;
    source: string;
  }[];
};

const SENTIMENT_BADGE: Record<Sentiment["label"], string> = {
  positive: "😊 긍정",
  neutral: "😐 중립",
  negative: "😢 부정",
};

type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
};

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const STORAGE_KEY = "aig7-conversations-v1";
const INSTALL_DISMISSED_KEY = "aig7-install-dismissed";
const MODEL_KEY = "aig7-model";
// 기본 모델을 Gemini로 바꾼 뒤 한 번만 옛 기본값(GLM) 선택을 새 기본값으로 옮긴다.
const MODEL_DEFAULT_V2_KEY = "aig7-model-default-v2";
const OLD_DEFAULT_MODEL = "z-ai/glm-5.3:free";
const AUTOREAD_KEY = "aig7-autoread";
const THEME_KEY = "aig7-theme";
type ThemePref = "light" | "dark" | "system";
const NEW_TITLE = "새 대화";
const MAX_CONVERSATIONS = 30;
const MAX_INPUT_CHARS = 4000;

const EXAMPLES = [
  "이 챗봇으로 무엇을 할 수 있나요?",
  "간단한 자기소개 글을 써줘",
  "우주복 입은 고양이 그려줘",
  "'만나서 반갑습니다'를 영어로 번역해줘",
  "오늘 저녁 메뉴 세 가지 추천해줘",
  "재미있는 농담 하나 해줘",
  "이메일 문장을 정중하게 다듬어줘",
  "주말 여행 계획 짜는 걸 도와줘",
  "어려운 개념을 쉽게 설명해줘",
  "시 한 편 써줘",
  "사진을 올리면 무엇을 해줄 수 있어?",
  "할 일 목록 정리하는 법 알려줘",
];

const LAST_GREETING_KEY = "aig7-last-greeting";

const GENERAL_GREETINGS = [
  "무엇을 도와드릴까요?",
  "오늘은 어떤 이야기를 나눠볼까요?",
  "궁금한 게 있으면 뭐든 물어보세요!",
  "반가워요! 오늘 기분은 어때요?",
  "뭐부터 시작해볼까요?",
  "아이디어가 필요하면 제가 도와줄게요.",
  "오늘도 재미있는 대화 해봐요!",
  "질문, 글쓰기, 그림까지 다 돼요.",
];

const TIME_GREETINGS: Record<string, string[]> = {
  morning: [
    "좋은 아침이에요! 오늘 계획은 뭐예요?",
    "상쾌한 아침! 커피 한 잔 하며 시작해볼까요?",
  ],
  afternoon: [
    "좋은 오후예요! 잠깐 쉬면서 얘기해요.",
    "오후도 힘내요! 뭐 도와줄까요?",
  ],
  evening: [
    "좋은 저녁이에요! 오늘 하루 어땠어요?",
    "저녁 시간이에요. 맛있는 거 드셨나요?",
  ],
  night: [
    "늦은 밤이네요. 잠들기 전에 뭐 궁금해요?",
    "고요한 밤, 조용히 이야기 나눠봐요.",
  ],
};

function pickGreeting(): string {
  const hour = new Date().getHours();
  const slot =
    hour >= 5 && hour < 11
      ? "morning"
      : hour >= 11 && hour < 17
        ? "afternoon"
        : hour >= 17 && hour < 22
          ? "evening"
          : "night";
  // 시간대 인사를 조금 더 자주 보여주되 일반 인사도 섞는다.
  const pool = [...TIME_GREETINGS[slot], ...TIME_GREETINGS[slot], ...GENERAL_GREETINGS];
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_GREETING_KEY);
  } catch {}
  const candidates = pool.filter((g) => g !== last);
  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  try {
    localStorage.setItem(LAST_GREETING_KEY, picked);
  } catch {}
  return picked;
}

function pickExamples(): string[] {
  const shuffled = [...EXAMPLES];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, 2);
}

function createConversation(): Conversation {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: NEW_TITLE,
    messages: [],
    updatedAt: Date.now(),
  };
}

// 이중 제출로 저장된 "같은 질문 + 같은 답변" 연속 쌍은 한 번만 남긴다.
function dedupeMessagePairs(messages: Message[]): Message[] {
  const out: Message[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    const prevPrev = out[out.length - 2];
    const prevPrevPrev = out[out.length - 3];
    if (
      m.role === "assistant" &&
      prev?.role === "user" &&
      prevPrev?.role === "assistant" &&
      prevPrevPrev?.role === "user" &&
      prev.content === prevPrevPrev.content &&
      m.content === prevPrev.content &&
      Boolean(m.stopped) === Boolean(prevPrev.stopped) &&
      Boolean(m.error) === Boolean(prevPrev.error)
    ) {
      out.pop(); // 중복 질문 제거, 중복 답변은 넣지 않음
      continue;
    }
    out.push(m);
  }
  return out;
}

function loadState(): { conversations: Conversation[]; activeId: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
      conversations?: Conversation[];
      activeId?: string;
    } | null;
    const conversations = (saved?.conversations ?? [])
      .filter(
        (c) => c && typeof c.id === "string" && Array.isArray(c.messages),
      )
      .map((c) => ({
        ...c,
        // 분석 중 상태로 저장된 배지는 새로고침 후에도 남지 않게 지운다.
        messages: dedupeMessagePairs(
          c.messages.map((m) =>
            m.sentiment === "pending" ? { ...m, sentiment: undefined } : m,
          ),
        ),
      }));
    if (conversations.length > 0) {
      const found = conversations.some((c) => c.id === saved?.activeId);
      return {
        conversations,
        activeId: found ? (saved?.activeId as string) : conversations[0].id,
      };
    }
  } catch {
    // 저장소를 읽을 수 없거나 값이 깨졌으면 새 대화로 시작한다.
  }
  const first = createConversation();
  return { conversations: [first], activeId: first.id };
}

// 항상 화면에 떠 있는 슬라임 마스코트. 상태에 따라 표정이 바뀐다.
// 반투명 파란 돔 몸통 + 단순한 선 얼굴로 직접 그린 오리지널 캐릭터다.
type MascotMood =
  | "idle" // 차분한 미소
  | "sleepy" // 졸림
  | "curious" // 궁금함
  | "happy" // 기쁨 ^^ 볼터치
  | "thinking" // 집중 >_<
  | "dizzy" // 어지러움 (긴 대기)
  | "sad" // 공감, 눈물·땀방울
  | "error" // 오류, 소용돌이 눈
  | "speaking" // 음성 읽기, 입 움직임
  | "listening" // 받아쓰기, 귀 기울임
  | "excited" // 이미지 생성, 반짝이는 눈
  | "wink" // 윙크
  | "surprised" // 놀람 O 입
  | "determined" // 의욕
  | "embarrassed"; // 부끄러움

const MASCOT_TAPS: { mood: MascotMood; phrase: string }[] = [
  { mood: "happy", phrase: "안녕! 나는 꼼꼼이야." },
  { mood: "curious", phrase: "궁금한 거 있으면 물어봐!" },
  { mood: "wink", phrase: "헤헤, 간지러워!" },
  { mood: "surprised", phrase: "깜짝이야! 놀랐잖아." },
  { mood: "determined", phrase: "오늘도 열심히 도와줄게!" },
  { mood: "embarrassed", phrase: "그렇게 쳐다보면 부끄러워…" },
  { mood: "sleepy", phrase: "하암… 졸리지만 얘기는 좋아." },
  { mood: "excited", phrase: "그림도 그려줄 수 있어!" },
  { mood: "happy", phrase: "사진을 올려도 돼!" },
  { mood: "listening", phrase: "음성으로 말해도 알아들어." },
  { mood: "curious", phrase: "뭐부터 해볼까?" },
];

// 가만히 있을 때 가끔 바뀌는 표정들 (idle이 가장 자주)
const MASCOT_IDLE_VARIANTS: MascotMood[] = [
  "idle", "idle", "idle", "idle", "curious", "happy", "sleepy", "wink",
];

// 방문자 기기의 현지 시간에 맞춘 꼼꼼이의 시간대별 모습.
// moods는 가중치 배열이라 자주 나올 표정을 여러 번 적는다.
type MascotProp = "sun" | "moon" | "coffee" | "bowl" | "star" | "party";
type MascotTimeScene = {
  key: string;
  status: string;
  moods: MascotMood[];
  phrases: string[];
  prop: MascotProp;
};

function mascotTimeScene(now: Date): MascotTimeScene {
  const hour = now.getHours();
  // 정각 2분 동안은 시간대와 상관없이 축하 모드.
  if (now.getMinutes() < 2) {
    return {
      key: `hour-${hour}`,
      status: `${hour}시 정각! 땡땡!`,
      moods: ["excited", "excited", "happy", "wink"],
      phrases: [`${hour}시 정각이다! 땡땡!`, "정각 축하 점프!", "새로운 한 시간 시작!"],
      prop: "party",
    };
  }
  if (hour === 0)
    return { key: "midnight", status: "자정의 꼼꼼이", moods: ["curious", "curious", "surprised", "sleepy", "idle"], phrases: ["자정이다… 뭔가 반짝여.", "쉿, 자정의 비밀이야.", "오늘도 수고했어."], prop: "star" };
  if (hour < 5)
    return { key: "deep-night", status: "쿨쿨 졸린 새벽", moods: ["sleepy", "sleepy", "sleepy", "idle", "curious"], phrases: ["새벽엔 조용히… Zzz", "하암… 아직 안 자?", "꿈속에서도 말랑해."], prop: "moon" };
  if (hour < 7)
    return { key: "dawn", status: "기지개 켜는 아침", moods: ["sleepy", "happy", "happy", "determined", "idle"], phrases: ["기지개 쭉! 해가 떠올라.", "하암, 그래도 상쾌해!", "오늘은 어떤 하루일까?"], prop: "sun" };
  if (hour < 9)
    return { key: "morning", status: "상쾌한 아침", moods: ["happy", "happy", "determined", "idle", "wink"], phrases: ["좋은 아침! 말랑하게 시작하자.", "아침 햇살 충전 완료!", "오늘도 열심히 도와줄게!"], prop: "sun" };
  if (hour < 11)
    return { key: "forenoon", status: "열심히 도와줄 준비 완료", moods: ["determined", "determined", "curious", "idle", "happy"], phrases: ["집중 모드 켜는 중!", "오전엔 머리가 말랑말랑 잘 돌아가.", "뭐부터 해볼까?"], prop: "coffee" };
  if (hour < 14)
    return { key: "lunch", status: "배고픈 점심시간", moods: ["excited", "happy", "happy", "curious", "idle"], phrases: ["점심시간! 배에서 꼬르륵.", "오늘 점심 뭐 먹어?", "맛있는 거 먹고 힘내자!"], prop: "bowl" };
  if (hour < 17)
    return { key: "afternoon", status: "커피로 충전 중", moods: ["sleepy", "sleepy", "idle", "curious", "happy"], phrases: ["식곤증이… 커피 한 모금.", "오후엔 살짝 졸려.", "커피 마시고 다시 말랑!"], prop: "coffee" };
  if (hour < 19)
    return { key: "evening", status: "포근한 저녁", moods: ["happy", "wink", "idle", "happy", "curious"], phrases: ["노을처럼 말랑한 저녁이야.", "오늘 하루 어땠어?", "저녁엔 천천히 얘기하자."], prop: "sun" };
  if (hour < 22)
    return { key: "night", status: "별 보는 저녁", moods: ["curious", "happy", "idle", "wink", "happy"], phrases: ["별이 하나둘 켜지고 있어.", "저녁 얘기 나눠볼까?", "밤하늘도 말랑해 보여."], prop: "moon" };
  return { key: "late-night", status: "졸린 밤", moods: ["sleepy", "sleepy", "idle", "happy", "curious"], phrases: ["하암… 잘 시간이 가까워져.", "오늘도 고생했어.", "조금만 더 얘기하고 자자."], prop: "moon" };
}

function pickMascotMood(moods: MascotMood[]): MascotMood {
  return moods[Math.floor(Math.random() * moods.length)];
}

const MASCOT_HIDDEN_KEY = "aig7-mascot-hidden";

function MascotFace({ mood, prop }: { mood: MascotMood; prop?: MascotProp }) {
  const ink = "#2f6f9f";
  const eyes: Record<MascotMood, React.ReactNode> = {
    idle: <path className="mascot-eyes" d="M23 36v2.4M41 36v2.4" strokeWidth="4" />,
    sleepy: <path d="M19 38q4 3 8 0M37 38q4 3 8 0" strokeWidth="2.8" />,
    curious: (
      <>
        <circle cx="23" cy="36" r="2.6" fill={ink} stroke="none" />
        <circle cx="41" cy="36" r="2.6" fill={ink} stroke="none" />
        <path d="M18 30q5-3 9-1M37 29q4-2 9 1" strokeWidth="2.2" />
      </>
    ),
    happy: <path d="M18 39q5-7 10 0M36 39q5-7 10 0" strokeWidth="3.2" />,
    thinking: <path d="M18 34l9 4-9 4M46 34l-9 4 9 4" strokeWidth="2.8" />,
    dizzy: (
      <>
        <path d="M23 33a4.5 4.5 0 1 1-4.5 4.5A3 3 0 1 0 21.5 35" strokeWidth="2.2" />
        <path d="M41 33a4.5 4.5 0 1 1-4.5 4.5A3 3 0 1 0 39.5 35" strokeWidth="2.2" />
      </>
    ),
    sad: <path d="M18 36q5 5 10 1M46 36q-5 5-10 1" strokeWidth="2.8" />,
    error: (
      <>
        <path d="M23 33a4.5 4.5 0 1 1-4.5 4.5A3 3 0 1 0 21.5 35" strokeWidth="2.2" />
        <path d="M41 33a4.5 4.5 0 1 1-4.5 4.5A3 3 0 1 0 39.5 35" strokeWidth="2.2" />
      </>
    ),
    speaking: <path d="M18 39q5-7 10 0M36 39q5-7 10 0" strokeWidth="3.2" />,
    listening: (
      <>
        <circle cx="23" cy="36" r="2.8" fill={ink} stroke="none" />
        <circle cx="41" cy="36" r="2.8" fill={ink} stroke="none" />
      </>
    ),
    excited: (
      <>
        <path className="mascot-sparkle" d="M23 30l1.8 4.2L29 36l-4.2 1.8L23 42l-1.8-4.2L17 36l4.2-1.8z" fill="#ffd166" stroke="#e8a93d" strokeWidth="1.4" />
        <path className="mascot-sparkle delay" d="M41 30l1.8 4.2L47 36l-4.2 1.8L41 42l-1.8-4.2L35 36l4.2-1.8z" fill="#ffd166" stroke="#e8a93d" strokeWidth="1.4" />
      </>
    ),
    wink: (
      <>
        <path d="M18 38q5 3 10 0" strokeWidth="3" />
        <circle cx="41" cy="36" r="2.8" fill={ink} stroke="none" />
      </>
    ),
    surprised: (
      <>
        <circle cx="23" cy="36" r="3.6" strokeWidth="2.4" />
        <circle cx="41" cy="36" r="3.6" strokeWidth="2.4" />
        <path d="M18 29q5-3 9-1M37 28q4-2 9 1" strokeWidth="2.2" />
      </>
    ),
    determined: (
      <>
        <path d="M17 32l11 3M47 32l-11 3" strokeWidth="2.8" />
        <path d="M23 39v2M41 39v2" strokeWidth="3.6" />
      </>
    ),
    embarrassed: <path d="M18 39q5-6 10 0M36 39q5-6 10 0" strokeWidth="3" />,
  };
  const mouth: Record<MascotMood, React.ReactNode> = {
    idle: <path d="M26 45q6 5 12 0" strokeWidth="2.6" />,
    sleepy: <ellipse cx="32" cy="46" rx="3" ry="3.8" strokeWidth="2.2" />,
    curious: <circle cx="32" cy="46" r="2.4" strokeWidth="2.2" />,
    happy: <path d="M24 43q8 9 16 0q-8 3-16 0z" fill="#fff" strokeWidth="2.4" />,
    thinking: <path d="M27 47q2.5-2 5 0t5 0" strokeWidth="2.4" />,
    dizzy: <path d="M26 47q3-3 6 0t6 0" strokeWidth="2.4" />,
    sad: <path d="M26 49q6-5 12 0" strokeWidth="2.6" />,
    error: <path d="M25 48q3.5-3 7 0t7 0" strokeWidth="2.4" />,
    speaking: <ellipse className="mascot-mouth" cx="32" cy="46" rx="4" ry="5" fill="#fff" strokeWidth="2.2" />,
    listening: <path d="M27 45q5 4 10 0" strokeWidth="2.6" />,
    excited: <path d="M24 43q8 10 16 0q-8 3-16 0z" fill="#fff" strokeWidth="2.4" />,
    wink: <path d="M26 44q7 6 13 1" strokeWidth="2.6" />,
    surprised: <ellipse cx="32" cy="47" rx="3.4" ry="4.4" fill="#fff" strokeWidth="2.2" />,
    determined: <path d="M26 46h12" strokeWidth="2.8" />,
    embarrassed: <path d="M28 46q4 3 8 0" strokeWidth="2.4" />,
  };
  const blush = mood === "happy" || mood === "embarrassed" || mood === "speaking" || mood === "excited";
  return (
    <svg
      className="mascot-face"
      viewBox="0 0 64 64"
      fill="none"
      stroke={ink}
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="slime-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#eef7fe" />
          <stop offset="100%" stopColor="#c9e7f8" />
        </linearGradient>
      </defs>
      {/* 반투명 돔 몸통 */}
      <path
        d="M5.5 40C5.5 22 17 9 32 9c15 0 26.5 13 26.5 31 0 11-11 17.5-26.5 17.5C16.5 57.5 5.5 51 5.5 40z"
        fill="url(#slime-body)"
        stroke="#9ccbe8"
        strokeWidth="1.1"
      />
      {/* 안쪽에 비치는 진한 덩어리 */}
      <path
        d="M13 47c0-13 8-23 18.5-23C42 24 49 32.5 49 43c0 7.5-7 11.5-17 11.5C21 54.5 13 52.5 13 47z"
        fill="#8ec9ec"
        opacity="0.7"
        stroke="none"
      />
      {/* 반짝이는 하이라이트 */}
      <ellipse cx="19" cy="19" rx="7.5" ry="4" fill="#ffffff" opacity="0.85" stroke="none" transform="rotate(-18 20 20)" />
      <circle cx="47" cy="27" r="2" fill="#ffffff" opacity="0.7" stroke="none" />
      <g key={mood} className="mascot-expression">
        {eyes[mood]}
        {mouth[mood]}
        {blush && (
          <>
            <ellipse className="mascot-blush" cx="15" cy="44" rx="4.4" ry="2.6" />
            <ellipse className="mascot-blush" cx="49" cy="44" rx="4.4" ry="2.6" />
          </>
        )}
        {mood === "sad" && (
          <>
            <path className="mascot-tear" d="M14 40q3 4.5 0 7q-3-2.5 0-7z" fill="#bfe6fb" stroke="#7fb6d9" strokeWidth="1.6" />
            <path className="mascot-sweat" d="M52 22q3.4 5 0 7.6q-3.4-2.6 0-7.6z" fill="#dff2fd" stroke="#7fb6d9" strokeWidth="1.6" />
          </>
        )}
        {(mood === "dizzy" || mood === "error") && (
          <path className="mascot-sweat" d="M52 20q3.4 5 0 7.6q-3.4-2.6 0-7.6z" fill="#dff2fd" stroke="#7fb6d9" strokeWidth="1.6" />
        )}
        {mood === "sleepy" && (
          <g className="mascot-zzz" fill={ink} stroke="none" fontSize="9" fontWeight="700">
            <text x="48" y="18">z</text>
            <text x="54" y="11" fontSize="7">z</text>
          </g>
        )}
        {mood === "thinking" && (
          <g className="mascot-thought" strokeWidth="3.4">
            <path d="M50 16v.1" />
            <path d="M55 11v.1" />
            <path d="M59 6v.1" />
          </g>
        )}
        {mood === "listening" && (
          <g className="mascot-waves" stroke="#7fb6d9" strokeWidth="2.2">
            <path d="M4 32q-3 6 0 12" />
            <path d="M60 32q3 6 0 12" />
          </g>
        )}
        {mood === "excited" && (
          <g className="mascot-sparkle" fill="#ffd166" stroke="#e8a93d" strokeWidth="1.2">
            <path d="M10 16l1.2 2.8L14 20l-2.8 1.2L10 24l-1.2-2.8L6 20l2.8-1.2z" />
            <path d="M54 12l1 2.4L57.4 15.4 55 16.4 54 18.8l-1-2.4-2.4-1 2.4-1z" />
          </g>
        )}
      </g>
      {/* 시간대 소품: 해·달·커피·밥그릇·별·정각 축하 */}
      {prop === "sun" && (
        <g className="mascot-prop" stroke="#e8a93d" strokeWidth="2">
          <circle cx="53" cy="12" r="4.5" fill="#ffd166" />
          <path d="M53 4v2.4M53 17.6V20M45 12h2.4M58.6 12H61M47.4 6.4l1.7 1.7M56.9 15.9l1.7 1.7M58.6 6.4l-1.7 1.7M49.1 15.9l-1.7 1.7" />
        </g>
      )}
      {prop === "moon" && (
        <path className="mascot-prop" d="M56 5a7.5 7.5 0 1 0 3.5 13A9 9 0 0 1 56 5z" fill="#ffe9a8" stroke="#e8c15a" strokeWidth="1.8" />
      )}
      {prop === "star" && (
        <path className="mascot-prop mascot-sparkle" d="M54 4l1.7 4.3L60 10l-4.3 1.7L54 16l-1.7-4.3L48 10l4.3-1.7z" fill="#ffd166" stroke="#e8a93d" strokeWidth="1.4" />
      )}
      {prop === "coffee" && (
        <g className="mascot-prop" stroke="#8a5a3b" strokeWidth="2">
          <path d="M47 46h11l-1.2 8H48.2z" fill="#ffffff" />
          <path d="M58 48h1.6a2.6 2.6 0 0 1 0 5.2H57" fill="none" />
          <path className="mascot-steam" d="M50.5 42q1.4-2 0-4M54.5 42q1.4-2 0-4" stroke="#b08968" strokeWidth="1.8" />
        </g>
      )}
      {prop === "bowl" && (
        <g className="mascot-prop" stroke="#c45b4a" strokeWidth="2">
          <path d="M45 48h16a8 8 0 0 1-16 0z" fill="#ffb59e" />
          <path d="M47 45q6-4 12 0" fill="#ffffff" />
          <path className="mascot-steam" d="M50 41q1.4-2 0-4M55 41q1.4-2 0-4" stroke="#d99a86" strokeWidth="1.8" />
        </g>
      )}
      {prop === "party" && (
        <g className="mascot-prop" strokeWidth="2.2">
          <path d="M8 12l3 3M14 6l1 4M56 8l-3 3M50 4l-1 4" stroke="#fa383e" />
          <circle cx="10" cy="22" r="1.8" fill="#42b72a" stroke="none" />
          <circle cx="55" cy="20" r="1.8" fill="#0064e0" stroke="none" />
          <circle cx="32" cy="4" r="1.8" fill="#ffd166" stroke="none" />
        </g>
      )}
    </svg>
  );
}

function FloatingMascot({
  mood,
  status,
  hidden,
  onToggleHidden,
}: {
  mood: MascotMood;
  status: string;
  hidden: boolean;
  onToggleHidden: (next: boolean) => void;
}) {
  const [phrase, setPhrase] = useState("");
  const [jumpKey, setJumpKey] = useState(0);
  const [bigJump, setBigJump] = useState(false);
  const [idleVariant, setIdleVariant] = useState<MascotMood>("idle");
  const [tapMood, setTapMood] = useState<MascotMood | null>(null);
  const [longWait, setLongWait] = useState(false);
  // 서버/클라이언트 시간 차이로 인한 hydration 불일치를 피하려고
  // 첫 렌더에서는 비워 두고 마운트 후 기기 시간으로 채운다.
  const [timeScene, setTimeScene] = useState<MascotTimeScene | null>(null);
  const celebratedHourRef = useRef<string>("");
  const phraseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 기기 현지 시간을 주기적으로 확인해 시간대가 바뀌면 모습도 바꾼다.
  useEffect(() => {
    const update = () => setTimeScene(mascotTimeScene(new Date()));
    update();
    const id = setInterval(update, 20000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  // 시간대가 바뀌면 그 시간대 표정으로 바로 갈아탄다.
  useEffect(() => {
    if (timeScene) setIdleVariant(pickMascotMood(timeScene.moods));
  }, [timeScene?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // 정각이 되면 한 번만 축하 점프 + 한마디 (다른 상태 중이면 방해하지 않는다).
  useEffect(() => {
    if (!timeScene || !timeScene.key.startsWith("hour-")) return;
    if (celebratedHourRef.current === timeScene.key) return;
    celebratedHourRef.current = timeScene.key;
    if (mood !== "idle") return;
    setJumpKey((k) => k + 1);
    setBigJump(true);
    setPhrase(timeScene.phrases[0]);
    if (phraseTimerRef.current) clearTimeout(phraseTimerRef.current);
    phraseTimerRef.current = setTimeout(() => setPhrase(""), 3600);
  }, [timeScene, mood]);

  // 가만히 있을 때 가끔 표정이 바뀐다. 시간대 표정이 주로 나오고,
  // 가끔은 기본 표정 풀에서도 하나 섞인다.
  useEffect(() => {
    if (mood !== "idle") return;
    const id = setInterval(() => {
      setIdleVariant(
        timeScene && Math.random() < 0.78
          ? pickMascotMood(timeScene.moods)
          : MASCOT_IDLE_VARIANTS[
              Math.floor(Math.random() * MASCOT_IDLE_VARIANTS.length)
            ],
      );
    }, 6500);
    return () => clearInterval(id);
  }, [mood, timeScene]);

  // 답변이 오래 걸리면 어지러운 표정으로 바뀐다.
  useEffect(() => {
    if (mood !== "thinking") {
      setLongWait(false);
      return;
    }
    const id = setTimeout(() => setLongWait(true), 9000);
    return () => clearTimeout(id);
  }, [mood]);

  const displayMood: MascotMood =
    tapMood ??
    (mood === "thinking" && longWait
      ? "dizzy"
      : mood === "idle"
        ? idleVariant
        : mood);
  useEffect(
    () => () => {
      if (phraseTimerRef.current) clearTimeout(phraseTimerRef.current);
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    },
    [],
  );

  function onTap() {
    // 짧게 누르면 랜덤 표정으로 점프하면서 한마디 한다.
    // 빠르게 두 번 누르면 크게 점프한다.
    const now = Date.now();
    const isDouble = now - lastTapRef.current < 380;
    lastTapRef.current = now;
    setJumpKey((k) => k + 1);
    setBigJump(isDouble);
    const tap = isDouble
      ? { mood: "excited" as MascotMood, phrase: "와아! 높이 뛰었다!" }
      : timeScene && Math.random() < 0.5
        ? {
            mood: pickMascotMood(timeScene.moods),
            phrase:
              timeScene.phrases[
                Math.floor(Math.random() * timeScene.phrases.length)
              ],
          }
        : MASCOT_TAPS[Math.floor(Math.random() * MASCOT_TAPS.length)];
    setTapMood(tap.mood);
    setPhrase(tap.phrase);
    if (phraseTimerRef.current) clearTimeout(phraseTimerRef.current);
    phraseTimerRef.current = setTimeout(() => setPhrase(""), 2600);
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    tapTimerRef.current = setTimeout(() => setTapMood(null), 2600);
  }

  const toggleHidden = onToggleHidden;

  if (hidden) {
    return (
      <button
        type="button"
        className="mascot-restore"
        onClick={() => toggleHidden(false)}
        aria-label="꼼꼼이 마스코트 다시 보이기"
      >
        <MascotFace mood="idle" />
      </button>
    );
  }

  return (
    <div className="mascot-wrap">
      <button
        type="button"
        className="mascot-button"
        onClick={onTap}
        aria-label="꼼꼼이 마스코트. 누르면 인사해요"
      >
        <span
          key={jumpKey}
          data-mood={displayMood}
          className={`mascot-bob${jumpKey ? (bigJump ? " big-jump" : " jump") : ""}`}
        >
          <MascotFace mood={displayMood} prop={mood === "idle" ? timeScene?.prop : undefined} />
        </span>
      </button>
      <span className="mascot-name">
        <span className="mascot-dot" aria-hidden="true" />
        <strong>꼼꼼이</strong>
        <span className="mascot-sep" aria-hidden="true">·</span>
        <span className="mascot-status" role="status">
          {phrase || (mood === "idle" && timeScene ? timeScene.status : status)}
        </span>
      </span>
    </div>
  );
}


// 모델 id를 친근한 이름 + 설명으로 바꿔 보여준다.
function friendlyModel(id: string): { name: string; desc: string } {
  const lower = id.toLowerCase();
  if (lower.includes("glm-5.3") && lower.startsWith("ollama"))
    return { name: "Ollama GLM", desc: "클라우드" };
  if (lower.includes("glm")) return { name: "GLM 5.3", desc: "무료" };
  if (id === "openrouter/free") return { name: "자동 선택", desc: "무료" };
  if (lower.startsWith("gemini"))
    return { name: lower.includes("pro") ? "Gemini Pro" : "Gemini Flash", desc: "무료 · 빠름" };
  if (lower.startsWith("muse/")) return { name: "Muse Spark", desc: "유료" };
  if (lower.startsWith("groq")) return { name: "Groq GPT-OSS", desc: "빠름" };
  if (lower.startsWith("cloudflare")) return { name: "Cloudflare Llama", desc: "무료 한도" };
  if (lower.startsWith("ollama")) return { name: "Ollama", desc: "클라우드" };
  if (lower.includes("gemma")) return { name: "Gemma", desc: "무료 · 이미지" };
  if (lower.includes("nemotron")) return { name: "Nemotron", desc: "무료" };
  const base = id.split("/").pop()?.replace(/:free$/, "") ?? id;
  return { name: base, desc: lower.endsWith(":free") ? "무료" : "" };
}

// 추천 문구 카드용 라인 아이콘. 문구 내용에 맞춰 골라 보여준다.
function ExampleIcon({ text }: { text: string }) {
  const paths: Record<string, React.ReactNode> = {
    chat: <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5Z" />,
    pen: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>,
    image: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="10" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></>,
    utensils: <><path d="M7 3v7M4 3v4a3 3 0 0 0 6 0V3M7 13v8" /><path d="M17 3c-1.7 1.5-2.5 4-2.5 6.5 0 2 .8 3.5 2.5 3.5V21" /></>,
    smile: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a5 5 0 0 0 7 0" /><path d="M9 9.5h.01M15 9.5h.01" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    map: <><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" /><path d="M9 4v14M15 6v14" /></>,
    bulb: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 1 3.5 10.9c-.7.5-1 1.2-1 2.1h-5c0-.9-.3-1.6-1-2.1A6 6 0 0 1 12 3Z" /></>,
    book: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5Z" /><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" /></>,
    camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4Z" /><circle cx="12" cy="13" r="3.5" /></>,
    list: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m4 6 1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></>,
  };
  const kind = text.includes("그려") ? "image"
    : text.includes("번역") ? "globe"
    : text.includes("메뉴") ? "utensils"
    : text.includes("농담") ? "smile"
    : text.includes("이메일") ? "mail"
    : text.includes("여행") ? "map"
    : text.includes("개념") ? "bulb"
    : text.includes("시 ") ? "book"
    : text.includes("사진") ? "camera"
    : text.includes("목록") ? "list"
    : text.includes("자기소개") ? "pen"
    : "chat";
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[kind]}
    </svg>
  );
}

// 음성 버튼용 라인드로잉 아이콘. 채우지 않고 얇은 선으로만 그린다.
function MicIcon() {
  return (
    <svg
      className="voice-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21" />
      <path d="M8.5 21h7" />
    </svg>
  );
}

function SpeakerIcon({ speaking }: { speaking?: boolean }) {
  return (
    <svg
      className={`voice-icon${speaking ? " speaking" : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" />
      {speaking ? (
        <>
          <path className="voice-wave wave-1" d="M15.5 9.5a4 4 0 0 1 0 5" />
          <path className="voice-wave wave-2" d="M18 7a7.5 7.5 0 0 1 0 10" />
        </>
      ) : (
        <path d="M15.5 9.5a4 4 0 0 1 0 5" />
      )}
    </svg>
  );
}

function StopIcon() {
  return (
    <svg
      className="voice-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="7" y="7" width="10" height="10" rx="2" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg
      className="voice-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 15V4" />
      <path d="m8 7 4-4 4 4" />
      <path d="M5 12H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

// 공유: 카카오톡(복사+앱 열기 시도), URL 복사, 다른 앱(Web Share) 메뉴를 제공한다.
// 카카오 SDK 키 없이 동작한다. 정식 카카오 공유(친구 선택)는 카카오 앱 키가 필요하다.
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function siteUrl(): string {
  return typeof window !== "undefined" ? window.location.origin + "/" : "";
}

async function shareText(
  text: string,
  title: string,
): Promise<"shared" | "copied" | "cancelled" | "failed"> {
  const url = siteUrl();
  if (typeof navigator !== "undefined" && "share" in navigator) {
    try {
      await navigator.share({ title, text, url });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return "cancelled";
      }
    }
  }
  return (await copyTextToClipboard(`${text}\n\n${url}`)) ? "copied" : "failed";
}

// 카카오 설정(로그인 가능 여부·JS 키·로그인 사용자)은 한 번만 받아 캐시한다.
interface KakaoConfig {
  loginConfigured: boolean;
  shareConfigured: boolean;
  javascriptKey: string | null;
  user: { nickname: string } | null;
}
let kakaoConfigPromise: Promise<KakaoConfig | null> | null = null;
function loadKakaoConfig(): Promise<KakaoConfig | null> {
  kakaoConfigPromise ??= fetch("/api/kakao/config")
    .then((r) => (r.ok ? (r.json() as Promise<KakaoConfig>) : null))
    .catch(() => null);
  return kakaoConfigPromise;
}

declare global {
  interface Window {
    Kakao?: {
      init: (key: string) => void;
      isInitialized: () => boolean;
      Share: {
        sendDefault: (settings: Record<string, unknown>) => void;
      };
    };
  }
}

let kakaoSdkPromise: Promise<boolean> | null = null;
function loadKakaoSdk(javascriptKey: string): Promise<boolean> {
  kakaoSdkPromise ??= new Promise<boolean>((resolve) => {
    const done = () => {
      try {
        if (!window.Kakao) return resolve(false);
        if (!window.Kakao.isInitialized()) window.Kakao.init(javascriptKey);
        resolve(true);
      } catch {
        resolve(false);
      }
    };
    if (window.Kakao) return done();
    const script = document.createElement("script");
    script.src = "https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js";
    script.async = true;
    script.onload = done;
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
  return kakaoSdkPromise;
}

// JS 키가 등록돼 있으면 정식 카카오톡 공유(친구 선택 창)를 쓰고,
// 없거나 실패하면 false를 돌려 기존 복사 방식으로 넘어간다.
async function tryKakaoSdkShare(text: string, url: string): Promise<boolean> {
  try {
    const config = await loadKakaoConfig();
    if (!config?.javascriptKey) return false;
    if (!(await loadKakaoSdk(config.javascriptKey))) return false;
    const excerpt = text.length > 180 ? `${text.slice(0, 180)}…` : text;
    window.Kakao?.Share.sendDefault({
      objectType: "text",
      text: excerpt,
      link: { mobileWebUrl: url, webUrl: url },
      buttonTitle: "꼼꼼이 열기",
    });
    return true;
  } catch {
    return false;
  }
}

function ShareMenu({
  getText,
  title,
  onToast,
  onClose,
}: {
  getText: () => string;
  title: string;
  onToast: (message: string) => void;
  onClose: () => void;
}) {
  const url = siteUrl();

  async function shareKakao() {
    if (await tryKakaoSdkShare(getText(), url)) {
      onClose();
      return;
    }
    const ok = await copyTextToClipboard(`${getText()}\n\n${url}`);
    onClose();
    if (!ok) {
      onToast("공유하지 못했어요");
      return;
    }
    onToast("복사됐어요. 카카오톡 대화창에 붙여넣어 주세요");
    // 모바일에서는 카카오톡 앱 열기를 시도한다 (데스크톱에서는 복사만).
    if (/Android|iPhone|iPad/i.test(navigator.userAgent)) {
      window.setTimeout(() => {
        window.location.href = "kakaotalk://";
      }, 350);
    }
  }

  async function copyUrl() {
    const ok = await copyTextToClipboard(url);
    onClose();
    onToast(ok ? "URL이 복사됐어요" : "URL을 복사하지 못했어요");
  }

  async function shareOther() {
    onClose();
    const result = await shareText(getText(), title);
    if (result === "copied") onToast("복사됐어요");
    else if (result === "failed") onToast("공유하지 못했어요");
  }

  return (
    <div className="share-menu-backdrop" onClick={onClose}>
      <div
        className="share-menu"
        role="dialog"
        aria-modal="true"
        aria-label="공유 방법 선택"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="share-menu-title">공유하기</div>
        <button type="button" className="share-menu-item" onClick={() => void shareKakao()}>
          <span className="share-menu-icon kakao" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2 6.6 2 11c0 2.9 1.9 5.4 4.7 6.8L5.6 21l3.9-2.1c.8.2 1.6.3 2.5.3 5.5 0 10-3.6 10-8S17.5 3 12 3Z"/></svg>
          </span>
          <span>카카오톡으로 공유</span>
        </button>
        <button type="button" className="share-menu-item" onClick={() => void copyUrl()}>
          <span className="share-menu-icon link" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 14a5 5 0 0 0 7.1 0l2.4-2.4a5 5 0 0 0-7.1-7.1L11 5.9"/><path d="M14 10a5 5 0 0 0-7.1 0L4.5 12.4a5 5 0 0 0 7.1 7.1L13 18.1"/></svg>
          </span>
          <span>URL 복사</span>
        </button>
        <button type="button" className="share-menu-item" onClick={() => void shareOther()}>
          <span className="share-menu-icon other" aria-hidden="true">
            <ShareIcon />
          </span>
          <span>다른 앱으로 공유</span>
        </button>
        <button type="button" className="share-menu-cancel" onClick={onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}

function ShareButton({
  getText,
  title,
  onToast,
}: {
  getText: () => string;
  title: string;
  onToast: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="text-button voice-button"
        onClick={() => setOpen(true)}
        aria-label="답변 공유하기"
        aria-haspopup="dialog"
      >
        <ShareIcon /> 공유
      </button>
      {open && (
        <ShareMenu getText={getText} title={title} onToast={onToast} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function CopyButton({ getText, label }: { getText: () => string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(getText());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 클립보드 권한이 없으면 아무것도 하지 않는다.
    }
  }

  return (
    <button type="button" className="text-button" onClick={() => void copy()}>
      {copied ? "복사됨" : label}
    </button>
  );
}

function CodeBlock({
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const ref = useRef<HTMLPreElement>(null);
  return (
    <div className="code-block">
      <CopyButton label="코드 복사" getText={() => ref.current?.innerText ?? ""} />
      <pre ref={ref} {...props} />
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  pre: CodeBlock,
  a: ({ node: _node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" />
  ),
};

// data URL 이미지를 긴 변 maxDim 이하 JPEG로 줄인다. 실패하면 원본을 돌려준다.
async function resizeDataUrl(
  dataUrl: string,
  maxDim: number,
  quality = 0.85,
): Promise<string> {
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode"));
      img.src = dataUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    if (scale >= 1 && maxDim >= 512) return dataUrl;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return dataUrl;
  }
}

// "고양이 그려줘" 같은 이미지 생성 의도를 감지한다.
const IMAGE_INTENT_RE =
  /(그려\s*줘|그려주세요|그림을?\s*(그려|만들어)|이미지를?\s*(그려|만들어|생성)|사진을?\s*만들어\s*줘)/;

const IMAGE_SETUP_GUIDE =
  "이미지 생성·편집은 Cloudflare Workers AI 키가 등록돼 있어야 사용할 수 있어요.\n\n" +
  "Cloudflare 대시보드 > Workers AI > Use REST API에서 토큰을 만들고, " +
  "Vercel 환경 변수에 CLOUDFLARE_ACCOUNT_ID와 CLOUDFLARE_API_TOKEN을 등록한 뒤 재배포해주세요. " +
  "하루 무료 한도 안에서 쓸 수 있어요.";

// 마크다운·코드·이모지를 걷어내 음성으로 읽기 좋게 만든다.
function toSpeechText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " 코드 블록은 화면에서 확인해주세요. ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^[#>*\-+]\s*/gm, "")
    .replace(/[*_~#>|]/g, "")
    .replace(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
}

// 긴 답변은 문장 단위로 나눠 읽는다. (브라우저 TTS 길이 제한 회피)
function speechChunks(text: string): string[] {
  const sentences = text.match(/[^.!?。…]+[.!?。…]*/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + sentence).length > 180 && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

export default function Home() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState("");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mascotHidden, setMascotHidden] = useState(false);
  // 다크모드: 라이트/다크/시스템. 첫 페인트 적용은 layout 인라인 스크립트가 한다.
  const [themePref, setThemePref] = useState<ThemePref>("system");

  useEffect(() => {
    const pref = document.documentElement.dataset.themePref;
    if (pref === "light" || pref === "dark" || pref === "system") {
      setThemePref(pref);
    }
  }, []);

  useEffect(() => {
    if (themePref !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themePref]);

  function applyTheme(pref: ThemePref) {
    const dark =
      pref === "dark" ||
      (pref === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    const el = document.documentElement;
    el.dataset.theme = dark ? "dark" : "light";
    el.dataset.themePref = pref;
    el.style.colorScheme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#18191a" : "#0064e0");
  }

  function changeTheme(pref: ThemePref) {
    setThemePref(pref);
    try {
      localStorage.setItem(THEME_KEY, pref);
    } catch {}
    applyTheme(pref);
  }

  useEffect(() => {
    try {
      setMascotHidden(localStorage.getItem(MASCOT_HIDDEN_KEY) === "1");
      // 예전 드래그 위치는 더 이상 쓰지 않는다.
      localStorage.removeItem("aig7-mascot-pos-v2");
      localStorage.removeItem("aig7-mascot-pos");
    } catch {}
  }, []);

  function toggleMascotHidden(next: boolean) {
    setMascotHidden(next);
    try {
      localStorage.setItem(MASCOT_HIDDEN_KEY, next ? "1" : "0");
    } catch {}
  }
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [greeting, setGreeting] = useState("무엇을 도와드릴까요?");
  const [examples, setExamples] = useState<string[]>(EXAMPLES.slice(0, 2));
  const customGreetingRef = useRef<string | null>(null);
  const [search, setSearch] = useState("");
  const [pinnedOpen, setPinnedOpen] = useState(true);
  // PWA 설치: 브라우저가 주는 설치 프롬프트를 잡아두고, iOS는 안내 문구로 대신한다.
  const installPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(true);
  const [installHint, setInstallHint] = useState("");
  const [sortNewest, setSortNewest] = useState(true);
  const sidebarTouchXRef = useRef<number | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const toastTimerRef = useRef<number | null>(null);

  function showToast(message: string) {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(""), 2000);
  }
  // 카카오 로그인: 키가 등록되기 전에는 버튼을 눌러도 설정 안내만 나온다.
  const [kakaoUser, setKakaoUser] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const kakao = params.get("kakao");
    if (kakao) {
      params.delete("kakao");
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (query ? `?${query}` : ""),
      );
      if (kakao === "login") showToast("카카오 로그인 됐어요");
      else if (kakao === "setup")
        showToast("카카오 로그인은 아직 설정 전이에요");
      else if (kakao === "error") showToast("카카오 로그인에 실패했어요");
    }
    void loadKakaoConfig().then((config) => {
      setKakaoUser(config?.user?.nickname ?? null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function kakaoLogout() {
    await fetch("/api/kakao/logout", { method: "POST" }).catch(() => null);
    kakaoConfigPromise = null;
    setKakaoUser(null);
    showToast("로그아웃 됐어요");
  }

  const [ttsSupported, setTtsSupported] = useState(false);
  const [autoRead, setAutoRead] = useState(false);
  const autoReadRef = useRef(false);
  const dictationBaseRef = useRef("");
  const [micSupported, setMicSupported] = useState(false);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [imageConfigured, setImageConfigured] = useState(false);
  const [imageMode, setImageMode] = useState<"generate" | "edit" | null>(null);
  const [attachError, setAttachError] = useState("");
  const [attaching, setAttaching] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // 사용자가 위로 스크롤해 이전 내용을 읽는 중이면 자동 스크롤하지 않는다.
  const stickToBottomRef = useRef(true);
  // 이중 제출(Enter+폼 제출, 빠른 연타) 방지: 동기 잠금 + 동일 내용 시간 창
  const sendingRef = useRef(false);
  const lastSendRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });

  const active = conversations.find((c) => c.id === activeId);
  const messages = active?.messages ?? [];
  const ready = active !== undefined;
  const lastSentiment = [...messages]
    .reverse()
    .find((m) => m.role === "user" && m.sentiment && m.sentiment !== "pending")
    ?.sentiment;
  const lastMessage = messages[messages.length - 1];
  const mascotMood: MascotMood = speakingKey
    ? "speaking"
    : listening
      ? "listening"
      : lastMessage?.imagePending
        ? "excited"
        : loading
          ? "thinking"
          : lastMessage?.error
            ? "error"
      : lastSentiment && lastSentiment !== "pending"
        ? lastSentiment.label === "positive"
          ? "happy"
          : lastSentiment.label === "negative"
            ? "sad"
            : "idle"
        : "idle";
  // Claude 앱처럼 평소에는 한 줄 알약, 포커스/첨부/여러 줄이면 두 줄로 펼친다.
  const composerExpanded =
    composerFocused ||
    pending.length > 0 ||
    plusOpen ||
    modelOpen ||
    listening ||
    imageMode !== null ||
    input.includes("\n") ||
    input.length > 60;

  // 익명 방문 통계: 무작위 ID만 보내고, 한 세션에 한 번만 센다.
  useEffect(() => {
    try {
      if (sessionStorage.getItem("aig7-visit-counted")) return;
      sessionStorage.setItem("aig7-visit-counted", "1");
      let id = localStorage.getItem("aig7-visitor-id");
      if (!id) {
        id =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem("aig7-visitor-id", id);
      }
      const payload = JSON.stringify({ id });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(
          "/api/visit",
          new Blob([payload], { type: "application/json" }),
        );
      } else {
        void fetch("/api/visit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    } catch {}
  }, []);

  // PWA: 서비스 워커 등록 + 설치 가능 상태 감지
  useEffect(() => {
    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    try {
      setInstallDismissed(
        localStorage.getItem(INSTALL_DISMISSED_KEY) === "1",
      );
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone ===
          true;
      setIsStandalone(standalone);
      setIsIOS(/iphone|ipad|ipod/i.test(navigator.userAgent));
    } catch {}
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      installPromptRef.current = event as BeforeInstallPromptEvent;
      setCanInstall(true);
    };
    const onInstalled = () => {
      installPromptRef.current = null;
      setCanInstall(false);
      setIsStandalone(true);
      setInstallHint("");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function handleInstall() {
    const promptEvent = installPromptRef.current;
    if (promptEvent) {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => null);
      if (choice?.outcome === "accepted") {
        installPromptRef.current = null;
        setCanInstall(false);
        setInstallHint("");
      }
      return;
    }
    setInstallHint(
      isIOS
        ? "사파리 아래 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택해 주세요."
        : "브라우저 메뉴에서 ‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택해 주세요.",
    );
  }

  function dismissInstall() {
    setInstallDismissed(true);
    setInstallHint("");
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, "1");
    } catch {}
  }

  // localStorage는 브라우저에만 있으므로 첫 렌더 이후에 읽는다.
  useEffect(() => {
    const state = loadState();
    setConversations(state.conversations);
    setActiveId(state.activeId);
    // 관리자 인사말이 오기 전까지는 랜덤 인사를 보여준다.
    if (!customGreetingRef.current) setGreeting(pickGreeting());
    setExamples(pickExamples());
  }, []);

  useEffect(() => {
    fetch("/api/models")
      .then((res) => res.json())
      .then(
        (data: {
          models: string[];
          greeting?: string;
          imageConfigured?: boolean;
        }) => {
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(MODEL_KEY);
        } catch {}
        if (data.greeting) {
          // 관리자 페이지에서 정한 인사말이 있으면 랜덤보다 우선한다.
          customGreetingRef.current = data.greeting;
          setGreeting(data.greeting);
        }
          setImageConfigured(Boolean(data.imageConfigured));
        setModels(data.models);
        // 옛 기본값(GLM)이 저장돼 있으면 한 번만 새 기본값(Gemini)으로 옮긴다.
        // 그 뒤에 사용자가 직접 GLM을 다시 고르면 그 선택을 존중한다.
        try {
          if (
            saved === OLD_DEFAULT_MODEL &&
            data.models[0] &&
            data.models[0] !== OLD_DEFAULT_MODEL &&
            !localStorage.getItem(MODEL_DEFAULT_V2_KEY)
          ) {
            saved = data.models[0];
            localStorage.setItem(MODEL_KEY, saved);
          }
          localStorage.setItem(MODEL_DEFAULT_V2_KEY, "1");
        } catch {}
        setModel(
          saved && data.models.includes(saved) ? saved : data.models[0],
        );
      })
      // 목록을 못 받으면 선택 상자 없이 서버 기본 모델을 쓴다.
      .catch(() => {});
  }, []);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setMicSupported(
      Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition),
    );
    setTtsSupported("speechSynthesis" in window);
    try {
      const saved = localStorage.getItem(AUTOREAD_KEY) === "1";
      setAutoRead(saved);
      autoReadRef.current = saved;
    } catch {}
    return () => window.speechSynthesis?.cancel();
  }, []);

  function stopSpeaking() {
    window.speechSynthesis?.cancel();
    setSpeakingKey(null);
  }

  function speak(text: string, key: string) {
    if (!("speechSynthesis" in window)) {
      setAttachError("이 브라우저는 음성 읽기를 지원하지 않아요.");
      return;
    }
    if (speakingKey === key) {
      stopSpeaking();
      return;
    }
    window.speechSynthesis.cancel();
    const chunks = speechChunks(toSpeechText(text));
    if (chunks.length === 0) return;
    const voices = window.speechSynthesis.getVoices();
    const korean =
      voices.find((v) => v.lang.toLowerCase().startsWith("ko")) ?? null;
    setSpeakingKey(key);
    chunks.forEach((chunk, i) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.lang = "ko-KR";
      if (korean) utterance.voice = korean;
      if (i === chunks.length - 1) {
        utterance.onend = () => setSpeakingKey(null);
        utterance.onerror = () => setSpeakingKey(null);
      }
      window.speechSynthesis.speak(utterance);
    });
  }

  const [conversationShareOpen, setConversationShareOpen] = useState(false);

  function conversationShareText() {
    const lines = messages
      .filter((m) => m.content && !m.error)
      .map((m) => `${m.role === "user" ? "나" : "꼼꼼이"}: ${m.content}`);
    const title = active?.title || "PROJECT AIG7 대화";
    return `${title}\n\n${lines.join("\n\n")}`;
  }

  function shareConversation() {
    if (messages.filter((m) => m.content && !m.error).length === 0) {
      showToast("공유할 대화가 없어요");
      return;
    }
    setConversationShareOpen(true);
  }

  function toggleAutoRead() {
    if (!ttsSupported) {
      setAttachError("이 브라우저는 음성 읽기를 지원하지 않아요.");
      return;
    }
    const next = !autoRead;
    setAutoRead(next);
    autoReadRef.current = next;
    try {
      localStorage.setItem(AUTOREAD_KEY, next ? "1" : "0");
    } catch {}
    if (!next) stopSpeaking();
  }

  function startDictation() {
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      | (new () => {
          lang: string;
          interimResults: boolean;
          onresult:
            | ((e: {
                results: ArrayLike<
                  ArrayLike<{ transcript: string }> & { isFinal: boolean }
                >;
              }) => void)
            | null;
          onend: (() => void) | null;
          onerror: (() => void) | null;
          start: () => void;
        })
      | undefined;
    if (!Ctor || listening) return;
    const recognition = new Ctor();
    recognition.lang = "ko-KR";
    recognition.interimResults = true;
    dictationBaseRef.current = input ? `${input} ` : "";
    recognition.onresult = (e) => {
      let transcript = "";
      for (let i = 0; i < e.results.length; i++) {
        transcript += e.results[i]?.[0]?.transcript ?? "";
      }
      if (transcript) setInput(dictationBaseRef.current + transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    setListening(true);
    recognition.start();
  }

  // 감정 분석 모델(BERT)을 한가할 때 미리 받아 둔다. 실패해도 채팅은 그대로.
  useEffect(() => {
    const timer = setTimeout(preloadSentimentModel, 2500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!ready || loading) return;
    // 기록에는 이미지 원본 대신 썸네일만 남긴다. 문서 텍스트는 후속 질문을 위해
    // 남기되, 용량이 넘치면 텍스트 → 썸네일 → 오래된 대화 순으로 덜어낸다.
    const slim = (keepText: boolean, keepThumb: boolean) =>
      conversations.map((c) => ({
        ...c,
        messages: c.messages.map((m) => ({
          ...m,
          imageDataUrl: undefined,
          imageThumbUrl: keepThumb ? m.imageThumbUrl : undefined,
          imagePending: undefined,
          attachments: m.attachments?.map((a) => ({
            id: a.id,
            kind: a.kind,
            name: a.name,
            mime: a.mime,
            thumbUrl: keepThumb ? a.thumbUrl : undefined,
            text: keepText ? a.text : undefined,
            truncated: a.truncated,
          })),
        })),
      }));
    const attempts = [
      slim(true, true),
      slim(false, true),
      slim(false, false),
      slim(false, false).slice(0, 5),
    ];
    for (const attempt of attempts) {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ conversations: attempt, activeId }),
        );
        return;
      } catch {
        // 다음 단계로 덜어내며 다시 시도한다.
      }
    }
    // 그래도 저장하지 못해도 대화는 계속할 수 있다.
  }, [conversations, activeId, ready, loading]);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!composerExpanded) {
      el.style.height = "24px";
      el.scrollTop = 0;
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input, composerExpanded]);

  // 모바일 키보드가 올라와도 입력창이 키보드 위에 붙도록 실제 보이는 높이를 쓴다.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const apply = () => {
      // iOS 키보드가 올라오면 visualViewport 높이가 크게 줄어든다.
      // 키보드가 없을 때(데스크톱 포함)는 --app-height를 건드리지 않아
      // 스크롤 중 레이아웃 높이가 바뀌며 잔상이 생기지 않게 한다.
      const keyboard = window.innerHeight - vv.height > 120;
      setKeyboardOpen(keyboard);
      if (keyboard) {
        document.documentElement.style.setProperty(
          "--app-height",
          `${vv.height}px`,
        );
        const el = listRef.current;
        if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
      } else {
        document.documentElement.style.removeProperty("--app-height");
      }
    };
    apply();
    vv.addEventListener("resize", apply);
    return () => {
      vv.removeEventListener("resize", apply);
      document.documentElement.style.removeProperty("--app-height");
    };
  }, []);

  function updateConversation(
    id: string,
    update: (c: Conversation) => Conversation,
  ) {
    setConversations((prev) => prev.map((c) => (c.id === id ? update(c) : c)));
  }

  async function requestReply(
    id: string,
    history: Message[],
    sentiment?: Sentiment | null,
  ) {
    const controller = new AbortController();
    abortRef.current = controller;
    stickToBottomRef.current = true;
    setLoading(true);
    updateConversation(id, (c) => ({
      ...c,
      messages: [...history, { role: "assistant", content: "" }],
      updatedAt: Date.now(),
    }));

    // 마지막 메시지(작성 중인 답변)만 갱신한다.
    const patchReply = (patch: Partial<Message>) =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === c.messages.length - 1 ? { ...m, ...patch } : m,
        ),
      }));

    let reply = "";
    const lastUser = [...history].reverse().find((m) => m.role === "user");
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: model || undefined,
          sentiment: sentiment ?? undefined,
          messages: history
            .filter((m) => !m.error)
            .map((m) => ({
              role: m.role,
              content: m.content,
              // 이미지는 축소본(없으면 썸네일), 문서는 추출 텍스트를 보낸다.
              attachments: m.attachments?.map((a) => ({
                kind: a.kind,
                name: a.name,
                dataUrl: a.dataUrl ?? a.thumbUrl,
                text: a.text,
                truncated: a.truncated,
              })),
            })),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error ?? "서버 응답을 받지 못했어요.");
      }

      patchReply({ model: res.headers.get("X-Model") ?? undefined });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        patchReply({ content: reply });
      }

      if (!reply.trim()) {
        throw new Error("AI 답변을 받지 못했어요. 다시 시도해주세요.");
      }
      // 이미지는 답변 속 추천 지명을 기준으로 붙인다. 질문만으로 검색하면
      // 무관한 사진이 나올 수 있어 답변 완성 뒤에 요청한다(실패해도 무시).
      if (lastUser?.content) {
        void fetch("/api/images", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q: lastUser.content, answer: reply }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (Array.isArray(data?.images) && data.images.length > 0) {
              patchReply({ freeImages: data.images });
            }
          })
          .catch(() => {});
      }
      if (autoReadRef.current) speak(reply, `${id}-auto`);
    } catch (err) {
      if (controller.signal.aborted) {
        patchReply({ content: reply, stopped: true });
      } else {
        // fetch의 네트워크 오류(TypeError)는 브라우저의 영어 문구라 바꿔서 보여준다.
        const reason =
          err instanceof TypeError
            ? "네트워크 연결을 확인하고 다시 시도해주세요."
            : err instanceof Error
              ? err.message
              : "잠시 후 다시 시도해주세요.";
        patchReply({
          error: true,
          content: reply
            ? `${reply}\n\n(답변을 받는 중에 문제가 생겼어요.)`
            : `죄송해요, 문제가 생겼어요. ${reason}`,
        });
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
      textareaRef.current?.focus();
    }
  }

  function showImageSetupGuide() {
    if (!active || loading) return;
    updateConversation(active.id, (c) => ({
      ...c,
      messages: [
        ...c.messages,
        { role: "assistant", content: IMAGE_SETUP_GUIDE },
      ],
      updatedAt: Date.now(),
    }));
  }

  // 이미지 생성/편집 요청. 결과 이미지를 어시스턴트 말풍선에 넣는다.
  async function requestImage(
    id: string,
    history: Message[],
    mode: "generate" | "edit",
    prompt: string,
    source?: Attachment,
  ) {
    const controller = new AbortController();
    abortRef.current = controller;
    stickToBottomRef.current = true;
    setLoading(true);
    updateConversation(id, (c) => ({
      ...c,
      messages: [
        ...history,
        {
          role: "assistant",
          content: "",
          imagePending: true,
          imagePrompt: prompt,
          imageKind: mode,
        },
      ],
      updatedAt: Date.now(),
    }));
    const patchReply = (patch: Partial<Message>) =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === c.messages.length - 1 ? { ...m, ...patch } : m,
        ),
      }));
    try {
      // 편집 모델은 입력 이미지가 512x512보다 작아야 한다.
      const imageDataUrl =
        mode === "edit" && source
          ? await resizeDataUrl(source.dataUrl ?? source.thumbUrl ?? "", 512)
          : undefined;
      const res = await fetch("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, prompt, imageDataUrl }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => null)) as {
        imageDataUrl?: string;
        model?: string;
        error?: string;
        configured?: boolean;
      } | null;
      if (!res.ok || !data?.imageDataUrl) {
        if (data?.configured === false) setImageConfigured(false);
        throw new Error(data?.error ?? "이미지를 만들지 못했어요.");
      }
      const thumb = await resizeDataUrl(data.imageDataUrl, 320, 0.8);
      patchReply({
        content:
          mode === "generate"
            ? "이미지를 만들었어요 🎨"
            : "이미지를 편집했어요 🪄",
        imageDataUrl: data.imageDataUrl,
        imageThumbUrl: thumb,
        imagePending: false,
        model: data.model,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        patchReply({
          content: "이미지 만들기를 중지했어요.",
          imagePending: false,
          stopped: true,
        });
      } else {
        patchReply({
          error: true,
          imagePending: false,
          content:
            err instanceof TypeError
              ? "네트워크 연결을 확인하고 다시 시도해주세요."
              : err instanceof Error
                ? err.message
                : "이미지를 만들지 못했어요.",
        });
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
      textareaRef.current?.focus();
    }
  }

  // 생성된 이미지를 다시 편집 대상으로 올린다.
  async function editGeneratedImage(message: Message) {
    const dataUrl = message.imageDataUrl ?? message.imageThumbUrl;
    if (!dataUrl || loading) return;
    const small = await resizeDataUrl(dataUrl, 512);
    setPending([
      {
        id: `gen-${Date.now().toString(36)}`,
        kind: "image",
        name: "생성한 이미지",
        mime: "image/jpeg",
        dataUrl: small,
        thumbUrl: message.imageThumbUrl ?? small,
      },
    ]);
    setImageMode("edit");
    textareaRef.current?.focus();
  }

  function selectModel(next: string) {
    setModel(next);
    try {
      localStorage.setItem(MODEL_KEY, next);
    } catch {}
  }

  async function rate(index: number, rating: "up" | "down") {
    if (!active) return;
    const id = active.id;
    const setRating = (value?: "up" | "down") =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === index ? { ...m, rating: value } : m,
        ),
      }));
    setRating(rating);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, model: active.messages[index].model }),
      });
      // 저장에 실패하면 다시 누를 수 있게 되돌린다.
      if (!res.ok) setRating(undefined);
    } catch {
      setRating(undefined);
    }
  }

  async function addFiles(fileList: FileList | File[] | null) {
    const files = fileList ? [...fileList] : [];
    if (files.length === 0 || attaching) return;
    setAttaching(true);
    setAttachError("");
    try {
      const { added, errors } = await processFiles(files, pending.length);
      if (added.length > 0) setPending((prev) => [...prev, ...added]);
      if (errors.length > 0) setAttachError(errors.join(" "));
    } finally {
      setAttaching(false);
    }
  }

  async function send(text: string, attachments: Attachment[] = pending) {
    const content = text.trim();
    if ((!content && attachments.length === 0) || loading || !active) return;
    const sendKey = `${active.id}\n${content}\n${attachments.map((a) => a.id).join(",")}`;
    const now = Date.now();
    if (
      sendingRef.current ||
      (lastSendRef.current.key === sendKey && now - lastSendRef.current.at < 3000)
    ) {
      return;
    }
    sendingRef.current = true;
    lastSendRef.current = { key: sendKey, at: now };
    try {
      await sendInner(content, attachments);
    } finally {
      sendingRef.current = false;
    }
  }

  async function sendInner(content: string, attachments: Attachment[]) {
    if (!active) return;

    const id = active.id;
    const history: Message[] = [
      ...active.messages,
      {
        role: "user",
        content,
        sentiment: content ? "pending" : undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
      },
    ];
    const userIndex = history.length - 1;
    if (active.messages.length === 0) {
      const base = content || attachments[0]?.name || NEW_TITLE;
      const title = base.length > 24 ? `${base.slice(0, 24)}…` : base;
      updateConversation(id, (c) => ({ ...c, title }));
    }
    setInput("");
    setPending([]);
    setAttachError("");

    // 이미지 모드이거나 "그려줘" 의도면 채팅 대신 이미지 생성/편집으로 보낸다.
    const sourceImage = attachments.find((a) => a.kind === "image");
    const mode =
      imageMode ??
      (!sourceImage && content && IMAGE_INTENT_RE.test(content)
        ? "generate"
        : null);
    if (mode) {
      setImageMode(null);
      if (!imageConfigured) {
        updateConversation(id, (c) => ({
          ...c,
          messages: [
            ...history,
            { role: "assistant", content: IMAGE_SETUP_GUIDE },
          ],
          updatedAt: Date.now(),
        }));
        return;
      }
      if (mode === "edit" && !sourceImage) {
        updateConversation(id, (c) => ({
          ...c,
          messages: [
            ...history,
            {
              role: "assistant",
              content:
                "편집할 이미지를 먼저 첨부해주세요. + 버튼에서 사진을 올린 뒤 다시 시도해주세요.",
            },
          ],
          updatedAt: Date.now(),
        }));
        return;
      }
      void requestImage(
        id,
        history,
        mode,
        content || "이 이미지를 멋지게 바꿔줘",
        sourceImage,
      );
      return;
    }

    // BERT 감정 분석: 모델이 준비돼 있으면 답변 톤에 반영할 수 있게
    // 짧게 기다리고, 아직이면 채팅을 막지 않고 배지만 나중에 채운다.
    let sentiment: Sentiment | null = null;
    if (content && isSentimentModelReady()) {
      sentiment = await analyzeSentiment(content, { timeoutMs: 1500 });
    }
    const applySentiment = (result: Sentiment | null) =>
      updateConversation(id, (c) => ({
        ...c,
        messages: c.messages.map((m, i) =>
          i === userIndex ? { ...m, sentiment: result ?? undefined } : m,
        ),
      }));
    if (sentiment) {
      // requestReply가 history로 화면을 다시 그리므로 거기에도 반영한다.
      history[userIndex] = { ...history[userIndex], sentiment };
    } else if (content) {
      void analyzeSentiment(content, { waitForLoad: true }).then(
        applySentiment,
      );
    }
    void requestReply(id, history, sentiment);
  }

  function retry() {
    if (loading || !active) return;
    // 실패한 답변을 빼고 같은 질문을 다시 보낸다.
    void requestReply(active.id, active.messages.slice(0, -1));
  }

  function startNewChat() {
    if (loading) return;
    setImageMode(null);
    setSidebarOpen(false);
    if (!customGreetingRef.current) setGreeting(pickGreeting());
    setExamples(pickExamples());
    if (active && active.messages.length === 0) return;
    const next = createConversation();
    setConversations((prev) => [next, ...prev].slice(0, MAX_CONVERSATIONS));
    setActiveId(next.id);
    textareaRef.current?.focus();
  }

  function selectChat(id: string) {
    if (loading) return;
    stopSpeaking();
    stickToBottomRef.current = true;
    setActiveId(id);
    setSidebarOpen(false);
  }

  function deleteChat(target: Conversation) {
    if (loading) return;
    if (!window.confirm(`'${target.title}' 대화를 삭제할까요?`)) return;
    const rest = conversations.filter((c) => c.id !== target.id);
    const next = rest.length > 0 ? rest : [createConversation()];
    setConversations(next);
    if (target.id === activeId) setActiveId(next[0].id);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  }

  return (
    <div className={`app-layout${sidebarOpen ? " sidebar-open" : ""}`}>
      {sidebarOpen && (
        <button
          type="button"
          className="sidebar-scrim"
          aria-label="대화 목록 닫기"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        id="chat-sidebar"
        className={`sidebar${sidebarOpen ? " open" : ""}`}
        aria-label="대화 목록"
        aria-hidden={!sidebarOpen}
        onTouchStart={(e) => {
          sidebarTouchXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = sidebarTouchXRef.current;
          sidebarTouchXRef.current = null;
          const endX = e.changedTouches[0]?.clientX;
          if (startX != null && endX != null && startX - endX > 64) {
            setSidebarOpen(false);
          }
        }}
      >
        <div className="sidebar-brand">PROJECT AIG7</div>

        <div className="sidebar-search sidebar-search-top">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="검색"
            aria-label="대화 검색"
            name="aig7-chat-search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>

        <button
          type="button"
          className="sidebar-section sidebar-section-toggle"
          onClick={() => setPinnedOpen((open) => !open)}
          aria-expanded={pinnedOpen}
        >
          <span>고정됨</span>
          <span className={`sidebar-chevron${pinnedOpen ? " open" : ""}`} aria-hidden="true">
            ⌃
          </span>
        </button>
        {pinnedOpen && (
          <div className="sidebar-pinned">
            <button
              type="button"
              className="sidebar-pinned-item"
              onClick={() => toggleMascotHidden(!mascotHidden)}
              aria-pressed={!mascotHidden}
            >
              <span className="sidebar-pinned-icon slime" aria-hidden="true">
                <MascotFace mood="idle" />
              </span>
              <span>꼼꼼이 마스코트 {mascotHidden ? "보이기" : "숨기기"}</span>
            </button>
            <button
              type="button"
              className="sidebar-pinned-item"
              onClick={shareConversation}
              disabled={messages.length === 0}
            >
              <span className="sidebar-pinned-icon" aria-hidden="true">
                <ShareIcon />
              </span>
              <span>대화 공유</span>
            </button>
            {kakaoUser ? (
              <button
                type="button"
                className="sidebar-pinned-item"
                onClick={() => void kakaoLogout()}
              >
                <span className="sidebar-pinned-icon kakao-login-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2 6.6 2 11c0 2.9 1.9 5.4 4.7 6.8L5.6 21l3.9-2.1c.8.2 1.6.3 2.5.3 5.5 0 10-3.6 10-8S17.5 3 12 3Z"/></svg>
                </span>
                <span>{kakaoUser}님 · 로그아웃</span>
              </button>
            ) : (
              <a className="sidebar-pinned-item" href="/api/kakao/login">
                <span className="sidebar-pinned-icon kakao-login-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2 6.6 2 11c0 2.9 1.9 5.4 4.7 6.8L5.6 21l3.9-2.1c.8.2 1.6.3 2.5.3 5.5 0 10-3.6 10-8S17.5 3 12 3Z"/></svg>
                </span>
                <span>카카오 로그인</span>
              </a>
            )}
            <div className="sidebar-theme" role="group" aria-label="화면 테마">
              <span className="sidebar-pinned-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
                </svg>
              </span>
              <span className="sidebar-theme-label">테마</span>
              <div className="theme-segmented">
                {(
                  [
                    ["light", "라이트"],
                    ["dark", "다크"],
                    ["system", "시스템"],
                  ] as [ThemePref, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={themePref === value ? "active" : ""}
                    aria-pressed={themePref === value}
                    onClick={() => changeTheme(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {!isStandalone && !installDismissed && (
              <>
                <div className="sidebar-install-row">
                  <button
                    type="button"
                    className="sidebar-pinned-item sidebar-install"
                    onClick={handleInstall}
                  >
                    <span className="sidebar-pinned-icon" aria-hidden="true">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3v12" />
                        <path d="m7 11 5 5 5-5" />
                        <path d="M4 21h16" />
                      </svg>
                    </span>
                    <span>앱으로 설치{canInstall ? "" : ""}</span>
                  </button>
                  <button
                    type="button"
                    className="sidebar-install-dismiss"
                    onClick={dismissInstall}
                    aria-label="앱 설치 안내 닫기"
                  >
                    ×
                  </button>
                </div>
                {installHint && (
                  <p className="sidebar-install-hint">{installHint}</p>
                )}
              </>
            )}
          </div>
        )}

        <div className="sidebar-section sidebar-recent-head">
          <span>최근 항목</span>
          <button
            type="button"
            className="sidebar-sort"
            onClick={() => setSortNewest((v) => !v)}
            aria-label={sortNewest ? "오래된 순으로 정렬" : "최신 순으로 정렬"}
            title={sortNewest ? "최신 순" : "오래된 순"}
          >
            ⇅
          </button>
        </div>
        <ul className="sidebar-list">
          {[...conversations]
            .sort((a, b) =>
              sortNewest ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt,
            )
            .filter((c) =>
              c.title.toLowerCase().includes(search.trim().toLowerCase()),
            )
            .map((c) => (
              <li key={c.id} className={c.id === activeId ? "active" : ""}>
                <button
                  type="button"
                  className="chat-title"
                  onClick={() => selectChat(c.id)}
                  disabled={loading}
                  aria-current={c.id === activeId}
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  className="chat-delete"
                  onClick={() => deleteChat(c)}
                  disabled={loading}
                  aria-label={`${c.title} 삭제`}
                >
                  ×
                </button>
              </li>
            ))}
          {conversations.filter((c) =>
            c.title.toLowerCase().includes(search.trim().toLowerCase()),
          ).length === 0 && (
            <li className="sidebar-empty">검색 결과가 없어요</li>
          )}
        </ul>

        <div className="sidebar-bottom">
          <span className="sidebar-avatar" aria-hidden="true">
            <MascotFace mood="happy" />
          </span>
          <a
            className="sidebar-admin-icon"
            href="/admin"
            aria-label="관리자 페이지"
          >
            <span aria-hidden="true">▦</span>
          </a>
          <button
            type="button"
            className="sidebar-new"
            onClick={startNewChat}
            disabled={loading}
            aria-label="새 대화 시작"
          >
            ✎
          </button>
        </div>
        <p className="sidebar-note">
          대화 목록은 이 브라우저에 저장되며, 서비스 운영을 위해 대화 내용과
          익명 방문 통계가 서버에 기록될 수 있습니다.
        </p>
      </aside>

      <main className={`chat-shell${keyboardOpen ? " keyboard-open" : ""}`}>
        <header className="chat-header">
          <button
            type="button"
            className="circle-button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-expanded={sidebarOpen}
            aria-controls="chat-sidebar"
            aria-label="대화 목록 열기/닫기"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <FloatingMascot
            mood={mascotMood}
            status={
              speakingKey
                ? "읽어주는 중…"
                : listening
                  ? "듣는 중…"
                  : lastMessage?.imagePending
                    ? "그림 그리는 중…"
                    : loading
                      ? "답변 쓰는 중…"
                      : lastMessage?.error
                        ? "앗, 문제가 생겼어요"
                        : lastSentiment && lastSentiment !== "pending" && lastSentiment.label === "positive"
                          ? "기분 좋은 대화예요"
                          : lastSentiment && lastSentiment !== "pending" && lastSentiment.label === "negative"
                            ? "마음이 쓰여요"
                            : "대화 준비 완료"
            }
            hidden={mascotHidden}
            onToggleHidden={toggleMascotHidden}
          />
          <span className="header-right">
            <span className="header-status" role="status">
              {loading ? "답변 작성 중" : ""}
            </span>
            <button
              type="button"
              className="circle-button"
              onClick={startNewChat}
              disabled={loading}
              aria-label="새 대화"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
          </span>
        </header>

        {/* 스트리밍 중에는 스크린리더가 조각마다 읽지 않도록 알림을 끈다. */}
        <div
          className="message-list"
          ref={listRef}
          aria-live={loading ? "off" : "polite"}
          aria-busy={loading}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottomRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {ready && messages.length === 0 && (
            <div className="empty-state">
              <h2>{greeting}</h2>
              <p>아래에서 골라 시작하거나 직접 입력해 주세요.</p>
              <div className="examples">
                {examples.map((example) => (
                  <button
                    type="button"
                    key={example}
                    onClick={() => send(example, [])}
                  >
                    <span className="example-icon" aria-hidden="true">
                      <ExampleIcon text={example} />
                    </span>
                    <span className="example-text">{example}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => {
            const isLast = i === messages.length - 1;
            const writing = loading && isLast && m.role === "assistant";
            // 장소 답변에는 카카오맵 버튼을 붙인다(직전 사용자 질문 기준).
            const prevUser = [...messages.slice(0, i)]
              .reverse()
              .find((p) => p.role === "user");
            const mapPlaces =
              m.role === "assistant" && m.content && !m.error && !writing
                ? extractMapPlaces(prevUser?.content ?? "", m.content)
                : [];
            return (
              <div key={i} className={`message-row ${m.role}`}>
                {m.role === "assistant" && (
                  <span className="message-avatar" aria-hidden="true">
                    <MascotFace mood="idle" />
                  </span>
                )}
                <div
                  className={`bubble${m.error ? " error" : ""}${
                    m.role === "assistant" ? " markdown" : ""
                  }`}
                >
                  {m.role === "user" ? (
                    <>
                      {m.attachments && m.attachments.length > 0 && (
                        <span className="bubble-attachments">
                          {m.attachments.map((a) =>
                            a.kind === "image" && (a.thumbUrl ?? a.dataUrl) ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                key={a.id}
                                src={a.thumbUrl ?? a.dataUrl}
                                alt={a.name}
                                className="bubble-image"
                              />
                            ) : (
                              <span key={a.id} className="file-chip in-bubble">
                                {a.kind === "image" ? "🖼" : "📄"} {a.name}
                              </span>
                            ),
                          )}
                        </span>
                      )}
                      {m.content}
                    </>
                  ) : m.imagePending ? (
                    <span className="image-generating" role="status">
                      <span className="typing" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                      {m.imageKind === "edit"
                        ? "이미지 편집 중…"
                        : "이미지 만드는 중…"}
                    </span>
                  ) : writing && !m.content ? (
                    <span className="typing" aria-label="답변 작성 중">
                      <span />
                      <span />
                      <span />
                    </span>
                  ) : (
                    <>
                      {(m.imageDataUrl ?? m.imageThumbUrl) && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={m.imageDataUrl ?? m.imageThumbUrl}
                          alt={m.imagePrompt ?? "생성된 이미지"}
                          className="generated-image"
                        />
                      )}
                      {m.freeImages && m.freeImages.length > 0 && (
                        <span className="free-images">
                          <span className="free-images-grid">
                            {m.freeImages.map((img) => (
                              <a
                                key={img.pageUrl}
                                href={img.pageUrl}
                                target="_blank"
                                rel="noreferrer noopener"
                                title={img.title || "이미지 출처"}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={img.thumbUrl}
                                  alt={img.title || "관련 이미지"}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                />
                                <span className="free-images-source">
                                  {img.source || "Commons"}
                                </span>
                              </a>
                            ))}
                          </span>
                          <span className="free-images-credit">
                            관련 이미지 · {m.freeImages[0]?.source || "Wikimedia Commons"}
                            {m.freeImages[0]?.creator
                              ? ` · ${m.freeImages
                                  .map((i) => i.creator)
                                  .filter(Boolean)
                                  .slice(0, 2)
                                  .join(", ")}`
                              : ""}
                          </span>
                        </span>
                      )}
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      rehypePlugins={[rehypeHighlight]}
                      components={MARKDOWN_COMPONENTS}
                    >
                        {m.content}
                      </ReactMarkdown>
                      {mapPlaces.length > 0 && (
                        <span className="kakao-map-links">
                          {mapPlaces.map((place) => (
                            <a
                              key={place.query}
                              className="kakao-map-button"
                              href={kakaoMapUrl(place.query)}
                              target="_blank"
                              rel="noreferrer noopener"
                              aria-label={`카카오맵에서 ${place.label} 보기`}
                            >
                              📍 {place.label} · 카카오맵
                            </a>
                          ))}
                        </span>
                      )}
                    </>
                  )}
                  {m.stopped && <p className="note">답변이 중지되었습니다.</p>}
                </div>
                {m.role === "user" && m.sentiment === "pending" && (
                  <span className="sentiment-badge pending">
                    💭 감정 분석 중…
                  </span>
                )}
                {m.role === "user" &&
                  m.sentiment &&
                  m.sentiment !== "pending" && (
                    <span
                      className={`sentiment-badge ${m.sentiment.label}`}
                      title="BERT 감정 분석 결과예요"
                    >
                      {SENTIMENT_BADGE[m.sentiment.label]}{" "}
                      {Math.round(m.sentiment.score * 100)}%
                    </span>
                  )}
                {m.role === "assistant" && !writing && (
                  <div className="message-actions">
                    {m.content && !m.error && (
                      <CopyButton label="복사" getText={() => m.content} />
                    )}
                    {m.content && !m.error && (
                      <ShareButton
                        getText={() => m.content}
                        title="PROJECT AIG7 꼼꼼이 답변"
                        onToast={showToast}
                      />
                    )}
                    {m.content && !m.error && ttsSupported && (
                      <button
                        type="button"
                        className={`text-button voice-button${
                          speakingKey === `${activeId}-${i}` ? " speaking" : ""
                        }`}
                        onClick={() => speak(m.content, `${activeId}-${i}`)}
                        aria-label={
                          speakingKey === `${activeId}-${i}`
                            ? "음성 읽기 중지"
                            : "답변 음성으로 듣기"
                        }
                      >
                        {speakingKey === `${activeId}-${i}` ? (
                          <>
                            <StopIcon /> 중지
                          </>
                        ) : (
                          <>
                            <SpeakerIcon /> 듣기
                          </>
                        )}
                      </button>
                    )}
                    {m.model &&
                      !m.error &&
                      (["up", "down"] as const).map((value) => (
                        <button
                          type="button"
                          key={value}
                          className="text-button rating"
                          onClick={() => void rate(i, value)}
                          disabled={m.rating !== undefined}
                          aria-pressed={m.rating === value}
                          aria-label={value === "up" ? "좋아요" : "싫어요"}
                        >
                          {value === "up" ? "👍" : "👎"}
                        </button>
                      ))}
                    {(m.imageDataUrl ?? m.imageThumbUrl) && !m.error && (
                      <>
                        <a
                          className="text-button"
                          href={m.imageDataUrl ?? m.imageThumbUrl}
                          download="project-aig7-image.jpg"
                        >
                          다운로드
                        </a>
                        <button
                          type="button"
                          className="text-button"
                          disabled={loading}
                          onClick={() => void editGeneratedImage(m)}
                        >
                          이 이미지 편집
                        </button>
                        {m.imagePrompt && (
                          <button
                            type="button"
                            className="text-button"
                            disabled={loading}
                            onClick={() =>
                              active &&
                              void requestImage(
                                active.id,
                                active.messages,
                                "generate",
                                m.imagePrompt ?? "",
                              )
                            }
                          >
                            다시 만들기
                          </button>
                        )}
                      </>
                    )}
                    {m.model && <span className="model-name">{m.model}</span>}
                    {isLast && (m.error || m.stopped) && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={retry}
                        disabled={loading}
                      >
                        다시 시도
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="composer-wrap">
          {(pending.length > 0 || attachError || attaching) && (
            <div className="attach-preview">
              {pending.map((a) => (
                <span key={a.id} className="attach-chip">
                  {a.kind === "image" && a.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.thumbUrl} alt={a.name} />
                  ) : (
                    <span aria-hidden="true">📄</span>
                  )}
                  <span className="attach-name">
                    {a.name}
                    {a.truncated ? " (앞부분만)" : ""}
                  </span>
                  {a.kind === "image" && (
                    <button
                      type="button"
                      className="chip-edit"
                      aria-label={`${a.name} 편집하기`}
                      onClick={() => {
                        setImageMode("edit");
                        textareaRef.current?.focus();
                      }}
                    >
                      🪄 편집
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`${a.name} 첨부 취소`}
                    onClick={() =>
                      setPending((prev) => prev.filter((x) => x.id !== a.id))
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              {attaching && <span className="attach-status">파일 읽는 중…</span>}
              {attachError && (
                <span className="attach-error" role="alert">
                  {attachError}
                </span>
              )}
            </div>
          )}
          <input
            ref={imageInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            hidden
            aria-label="사진 또는 이미지 업로드"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            capture="environment"
            hidden
            aria-label="카메라로 찍기"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={docInputRef}
            type="file"
            accept={DOC_ACCEPT}
            multiple
            hidden
            aria-label="문서 업로드"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          {imageMode && (
            <div className="image-mode-banner" role="status">
              <span>
                {imageMode === "generate"
                  ? "🎨 이미지 만들기 모드 — 만들고 싶은 그림을 설명해주세요"
                  : "🪄 이미지 편집 모드 — 어떻게 바꿀지 설명해주세요"}
              </span>
              {imageMode === "edit" && (
                <span className="image-presets">
                  {[
                    "수채화 스타일로 바꿔줘",
                    "애니메이션 스타일로 바꿔줘",
                    "배경을 바닷가로 바꿔줘",
                    "밤 풍경으로 바꿔줘",
                  ].map((preset) => (
                    <button
                      type="button"
                      key={preset}
                      onClick={() => setInput(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </span>
              )}
              <button
                type="button"
                aria-label="이미지 모드 취소"
                onClick={() => setImageMode(null)}
              >
                ×
              </button>
            </div>
          )}
        <form
          autoComplete="off"
          className={`composer ${composerExpanded ? "expanded" : "collapsed"}`}
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          onFocus={() => setComposerFocused(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setComposerFocused(false);
            }
          }}
          onClick={(e) => {
            // 접힌 알약의 빈 곳을 눌러도 입력이 시작되게 한다.
            if (
              !composerExpanded &&
              !(e.target as HTMLElement).closest("button")
            ) {
              textareaRef.current?.focus();
            }
          }}
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              if (e.clipboardData.files.length > 0) {
                e.preventDefault();
                void addFiles(e.clipboardData.files);
              }
            }}
            placeholder={
              imageMode === "generate"
                ? "만들고 싶은 이미지를 설명해주세요"
                : imageMode === "edit"
                  ? "어떻게 바꿀지 설명해주세요"
                  : pending.length > 0
                    ? "첨부에 대해 물어보세요 (비워도 돼요)"
                    : composerExpanded
                      ? "메시지를 입력하세요"
                      : "꼼꼼이에게 질문하기"
            }
            rows={1}
            maxLength={MAX_INPUT_CHARS}
            aria-label="메시지 입력"
            name="aig7-chat-message"
            id="aig7-chat-message"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="send"
            data-form-type="other"
            data-lpignore="true"
          />
          <div className="composer-toolbar">
          <div className="plus-wrap">
            <button
              type="button"
              className="plus-button"
              onClick={() => setPlusOpen((open) => !open)}
              aria-expanded={plusOpen}
              aria-label="추가 메뉴"
            >
              +
            </button>
            {plusOpen && (
              <div className="plus-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending.length >= MAX_ATTACHMENTS}
                  onClick={() => {
                    setPlusOpen(false);
                    imageInputRef.current?.click();
                  }}
                >
                  🖼 사진/이미지 업로드
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending.length >= MAX_ATTACHMENTS}
                  onClick={() => {
                    setPlusOpen(false);
                    cameraInputRef.current?.click();
                  }}
                >
                  📷 카메라로 찍기
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending.length >= MAX_ATTACHMENTS}
                  onClick={() => {
                    setPlusOpen(false);
                    docInputRef.current?.click();
                  }}
                >
                  📄 문서 업로드
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    if (!imageConfigured) showImageSetupGuide();
                    else {
                      setImageMode("generate");
                      textareaRef.current?.focus();
                    }
                  }}
                >
                  🎨 이미지 만들기
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    if (!imageConfigured) showImageSetupGuide();
                    else if (pending.some((a) => a.kind === "image")) {
                      setImageMode("edit");
                      textareaRef.current?.focus();
                    } else {
                      setImageMode("edit");
                      imageInputRef.current?.click();
                    }
                  }}
                >
                  🪄 이미지 편집하기
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={autoRead}
                  onClick={() => {
                    setPlusOpen(false);
                    toggleAutoRead();
                  }}
                >
                  <SpeakerIcon speaking={autoRead} /> 답변 자동 읽기{" "}
                  {autoRead ? "끄기" : "켜기"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    startNewChat();
                  }}
                >
                  ✎ 새 대화 시작
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    setSidebarOpen(true);
                  }}
                >
                  ☰ 대화 목록 보기
                </button>
              </div>
            )}
          </div>

            <div className="model-wrap">
              {models.length > 1 ? (
                <>
                  <button
                    type="button"
                    className="model-pill"
                    aria-haspopup="listbox"
                    aria-expanded={modelOpen}
                    aria-label="모델 선택"
                    disabled={loading}
                    onClick={() => setModelOpen((open) => !open)}
                  >
                    ✦ {friendlyModel(model).name}
                    {friendlyModel(model).desc && (
                      <span className="model-desc">{friendlyModel(model).desc}</span>
                    )}
                    <span aria-hidden="true">⌄</span>
                  </button>
                  {modelOpen && (
                    <>
                      <button
                        type="button"
                        className="model-backdrop"
                        aria-label="모델 목록 닫기"
                        onClick={() => setModelOpen(false)}
                      />
                      <div className="model-sheet" role="listbox" aria-label="모델 목록">
                        {models.map((id) => {
                          const f = friendlyModel(id);
                          const selected = id === model;
                          return (
                            <button
                              type="button"
                              key={id}
                              role="option"
                              aria-selected={selected}
                              className={`model-option${selected ? " selected" : ""}`}
                              onClick={() => {
                                selectModel(id);
                                setModelOpen(false);
                              }}
                            >
                              <span className="model-option-main">
                                <span className="model-option-name">
                                  {f.name}
                                  {f.desc && <span className="model-desc">{f.desc}</span>}
                                </span>
                                <span className="model-option-id">{id}</span>
                              </span>
                              {selected && <span aria-hidden="true">✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </>
              ) : (
                <span className="model-pill static">✦ PROJECT AIG7</span>
              )}
            </div>
            <span className="composer-spacer" />
          {micSupported && !loading && (
            <button
              type="button"
              className={`mic-button${listening ? " listening" : ""}`}
              onClick={startDictation}
              aria-label={listening ? "음성 입력 중" : "음성으로 입력"}
            >
              <MicIcon />
            </button>
          )}
          {loading ? (
            <button
              key="stop"
              type="button"
              className="send-button stop"
              onClick={() => abortRef.current?.abort()}
              aria-label="답변 중지"
            >
              ■
            </button>
          ) : (
            <button
              key="send"
              type="submit"
              className={`send-button${
                !composerExpanded &&
                micSupported &&
                input.trim().length === 0 &&
                pending.length === 0
                  ? " send-hidden"
                  : ""
              }`}
              disabled={
                !ready ||
                attaching ||
                (input.trim().length === 0 && pending.length === 0)
              }
              aria-label="보내기"
            >
              ↑
            </button>
          )}
          </div>
        </form>
        </div>

        {conversationShareOpen && (
          <ShareMenu
            getText={conversationShareText}
            title={active?.title || "PROJECT AIG7 대화"}
            onToast={showToast}
            onClose={() => setConversationShareOpen(false)}
          />
        )}
        {toast && (
          <div className="share-toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}

        <footer className="chat-footer">
          AI 답변은 부정확할 수 있습니다. 중요한 내용은 꼭 확인하세요. 서비스
          운영을 위해 대화 내용과 익명 방문 통계가 기록될 수 있습니다.
        </footer>
      </main>
    </div>
  );
}
