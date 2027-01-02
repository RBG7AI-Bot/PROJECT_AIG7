# PROJECT AIG7

Gemini를 기본 모델로 쓰는 AI 챗봇 웹앱입니다. Next.js(App Router, TypeScript)로 만들었고, Vercel에 배포됩니다.

API 키가 아직 설정되지 않은 상태에서는 **데모 모드**로 동작해 안내 답변을 돌려줍니다. 키를 설정하면 실제 AI 답변이 시작됩니다.

## 로컬에서 실행하기

```bash
npm install
cp .env.example .env.local   # .env.local 에 실제 키 입력
npm run dev
```

브라우저에서 http://localhost:3000 을 열면 됩니다.

## 환경 변수

| 이름 | 설명 | 기본값 |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | OpenRouter API 키. https://openrouter.ai/keys 에서 발급 | (없으면 데모 모드) |
| `OPENROUTER_MODEL` | 사용할 모델 ID | `z-ai/glm-5.3:free` (실패 시 `openrouter/free`로 자동 재시도) |
| `OPENROUTER_MODELS` | 화면에서 고를 수 있는 모델 목록, 쉼표 구분 (선택) | 무료 모델 4개 |
| `RATE_LIMIT_PER_MINUTE` | IP별 분당 요청 수 | `10` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | 횟수 제한과 평가 집계 저장 (선택) | (없으면 메모리와 로그) |
| `NAVER_CLIENT_ID` | 네이버 검색 API Client ID (선택). 네이버 클라우드 플랫폼 콘솔 > NAVER API HUB에서 발급 | (없으면 검색 없이 답변) |
| `NAVER_CLIENT_SECRET` | 네이버 검색 API Client Secret (선택) | (없으면 검색 없이 답변) |
| `OLLAMA_API_KEY` | Ollama 클라우드 API 키 (선택). https://ollama.com/settings/keys 에서 발급 | (없으면 Ollama 모델이 목록에 안 나옴) |
| `OLLAMA_MODEL` | 사용할 Ollama 클라우드 모델 ID (선택) | `glm-5.3-flash` |
| `GROQ_API_KEY` | Groq API 키 (선택). https://console.groq.com/keys 에서 발급 | (없으면 Groq 모델이 목록에 안 나옴) |
| `GROQ_MODEL` | 사용할 Groq 모델 ID (선택) | `openai/gpt-oss-120b` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID (선택). 대시보드 Workers AI > Use REST API에서 확인 | (없으면 Cloudflare 모델이 목록에 안 나옴) |
| `CLOUDFLARE_API_TOKEN` | Workers AI API 토큰 (선택). 같은 화면에서 "Create a Workers AI API Token"으로 발급 | (없으면 Cloudflare 모델이 목록에 안 나옴) |
| `CLOUDFLARE_MODEL` | 사용할 Workers AI 모델 ID (선택) | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `GEMINI_API_KEY` | Google Gemini API 키 (선택). https://aistudio.google.com/apikey 에서 발급 | (없으면 Gemini 모델이 목록에 안 나옴) |
| `GEMINI_MODEL` | 사용할 Gemini 모델 ID (선택) | `gemini-3.5-flash-lite` (무료 티어 있음) |
| `MUSE_API_KEY` | Meta Muse API 키 (선택, 유료). https://dev.meta.ai/ 에서 발급 | (없으면 목록에 표시 안 함) |
| `MUSE_MODEL` | 사용할 Muse 모델 ID (선택) | `muse-spark-1.3` |

네이버 키 두 개를 모두 등록하면, 챗봇이 답변 전에 네이버 웹문서·뉴스·블로그를 검색해 그 결과를 근거로 답하고 출처 링크를 표시합니다. 키가 없거나 검색이 실패하면 기존처럼 검색 없이 답합니다.

`OLLAMA_API_KEY`를 등록하면 모델 선택 목록에 `ollama/<모델>`이 나타납니다. 그 모델을 직접 고를 때만 Ollama 클라우드(https://ollama.com/v1)를 호출하고, 기본 모델은 무료 Gemini 모델이라 고르지 않으면 Ollama 요금이 나가지 않습니다. Ollama 호출이 실패하면 Gemini → Groq → OpenRouter 무료 순으로 자동 전환됩니다. Ollama 클라우드는 사용량에 따라 요금이 부과될 수 있으니 ollama.com의 요금 안내를 확인하세요.

`MUSE_API_KEY`를 등록하면 모델 선택 목록에 `muse/<모델>`이 나타납니다. 직접 고를 때만 Meta API(https://api.meta.ai/v1)를 호출하고, 다른 모델이 실패했을 때 대신 쓰지 않습니다. 이미지가 있으면 기존 비전 모델이 답합니다. 사이트를 여는 누구나 고를 수 있고 요금은 키 소유자에게 나오므로, Meta 쪽 사용 한도를 먼저 정하세요. 관리자 페이지에서 Muse를 기본 모델로 저장하면 모든 대화에 요금이 나갑니다.

`GROQ_API_KEY`를 등록하면 `groq/openai/gpt-oss-120b`이, `CLOUDFLARE_ACCOUNT_ID`와 `CLOUDFLARE_API_TOKEN`을 모두 등록하면 `cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast`가 모델 선택 목록에 나타납니다. Groq는 Gemini가 실패했을 때 폴백으로도 호출되고, Cloudflare는 직접 고르거나 앞 제공자들이 실패했을 때 호출됩니다. 실패하면 OpenRouter 무료 모델로 자동 전환됩니다. Groq와 Cloudflare Workers AI 모두 무료 사용량이 있지만 한도를 넘으면 요금이 부과될 수 있으니 각 서비스의 요금 안내를 확인하세요.

입력창의 + 버튼으로 사진/이미지, 카메라 촬영, 문서(txt·md·csv·json·pdf·docx)를 첨부할 수 있습니다. 한 번에 4개까지, 문서는 10MB까지이며 이미지는 전송 전에 브라우저에서 축소됩니다. 기본 모델(Gemini)이 이미지를 볼 수 있어 먼저 시도하고, 실패하면 무료 비전 모델(google/gemma-4-31b-it:free 등)로 자동 전환되고, 답변 아래에 실제 사용한 모델이 표시됩니다. 파일 자체는 서버에 저장되지 않고, 관리자 로그에는 첨부 종류와 파일 이름만 기록됩니다.

`GEMINI_API_KEY`를 등록하면 `gemini/gemini-3.5-flash-lite`가 기본 모델이 됩니다. 실패하면 Groq → Cloudflare → OpenRouter 무료 순으로 자동 전환됩니다. 관리자 페이지에서 기본 모델을 다시 저장하면 그 선택이 우선합니다. 무료 티어에서는 입력 내용이 Google 제품 개선에 사용될 수 있습니다.

Cloudflare 값 두 개를 등록하면 이미지 생성·편집도 함께 켜집니다. + 메뉴의 "이미지 만들기"나 "고양이 그려줘" 같은 요청으로 FLUX.1 schnell 이미지를 만들고, 첨부·생성한 이미지는 FLUX.2 klein 4B로 스타일 변환·배경 교체 같은 편집을 할 수 있습니다. 하루 10,000 Neurons 무료 한도를 채팅 모델과 공유하며, 방문자별 분당 5회로 제한됩니다. 키가 없으면 설정 안내만 표시됩니다.

답변 아래 🔊 듣기 버튼으로 브라우저 음성(한국어)으로 답변을 들을 수 있고, + 메뉴에서 자동 읽기를 켤 수 있습니다. 마이크 버튼은 한국어 음성 받아쓰기입니다. 모두 브라우저 기능이라 키가 필요 없습니다.

키는 코드나 저장소에 절대 넣지 마세요. 로컬에서는 `.env.local`, 배포 환경에서는 Vercel 환경 변수로만 관리합니다.

## Vercel 배포

이 저장소는 Vercel 프로젝트 `project_aig7`에 연결되어 있어, `main` 브랜치에 push하면 자동으로 배포됩니다.

실제 AI 답변을 켜려면:

1. Vercel 대시보드에서 프로젝트 `project_aig7` 열기
2. **Settings > Environment Variables** 에서 `OPENROUTER_API_KEY` 등록 (Production 포함)
3. 필요하면 `OPENROUTER_MODEL`도 등록
4. **Deployments** 탭에서 최신 배포를 **Redeploy** 하거나, 새 커밋을 push

## 구조

- `app/page.tsx` — 채팅 화면 (메시지 목록, 입력, 로딩/오류 상태)
- `app/api/chat/route.ts` — OpenRouter 호출 API 라우트 (`POST /api/chat`, 스트리밍 응답)
- `app/api/models`, `app/api/feedback` — 모델 목록, 좋아요/싫어요 집계
- `lib/server.ts` — 모델 목록, 요청 횟수 제한, Redis 호출
- `lib/naver-search.ts` — 네이버 검색 API(NAVER API HUB) 연동 (서버 전용, 키 없으면 비활성)
- `app/globals.css` — 스타일
- `app/layout.tsx` — 루트 레이아웃과 메타데이터

## VS Code에서 이어서 작업하기

1. VS Code에서 이 저장소를 clone 하거나, 이미 받아둔 폴더에서 `git pull` 하기
2. 터미널에서 `npm install` 후 `npm run dev` 로 로컬 실행 확인
3. Copilot Chat(`Ctrl+Alt+I`, Mac은 `Cmd+Alt+I`)을 열어 코드 설명, 기능 추가, 버그 수정을 요청하기
4. 변경 사항을 커밋하고 push하면 Vercel이 자동으로 다시 배포합니다

대화 목록은 브라우저(localStorage)에 저장됩니다.

## 관리자 페이지 (/admin)

사용량 통계, 대화 기록, 기본 모델·인사말·시스템 프롬프트 설정을 볼 수 있습니다.

1. Vercel 환경 변수에 `ADMIN_PASSWORD`(Production)를 등록하고 재배포합니다. 등록 전에는 설정 안내만 표시되고 데이터는 노출되지 않습니다.
2. 통계·로그·설정 저장을 위해 Vercel Storage/Marketplace에서 Redis를 연결합니다(`REDIS_URL` 자동 생성 시 그대로 동작, `KV_REST_API_URL`/`KV_REST_API_TOKEN` 또는 `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` 직접 등록도 지원). 연결 전에는 기록이 쌓이지 않습니다.
3. 저장소가 연결되면 채팅 요청이 기록되며, 채팅 화면에도 운영 목적 기록 안내가 표시됩니다.
