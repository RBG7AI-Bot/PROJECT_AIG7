// BERT 계열(KoELECTRA) 한국어 감정 분석을 브라우저에서 직접 실행한다.
//
// - 모델: slwdcing/korean-sentiment-onnx-int8 (ElectraForSequenceClassification,
//   int8 양자화 ONNX, 약 126MB). Hugging Face Hub에서 받아 브라우저 캐시에
//   저장되므로 두 번째 방문부터는 다운로드 없이 바로 동작한다.
// - API 키가 필요 없고, 문장이 서버로 전송되지 않는다.
// - 로딩/추론이 실패하면 null을 돌려주고 채팅은 평소대로 진행된다.

export type SentimentLabel = "positive" | "negative" | "neutral";

export type Sentiment = {
  label: SentimentLabel;
  /** 모델이 고른 클래스의 확률 (0~1) */
  score: number;
};

type ClassifierOutput = Array<{ label: string; score: number }>;
type Classifier = (
  text: string,
  options: { top_k: number },
) => Promise<ClassifierOutput>;

const TRANSFORMERS_CDN: string =
  "https://unpkg.com/@huggingface/transformers@3.7.2/dist/transformers.min.js";
const MODEL_ID = "slwdcing/korean-sentiment-onnx-int8";
// 확신이 이 값보다 낮으면 중립으로 본다. (예: "밥 먹었어?" 같은 일상 문장)
const NEUTRAL_THRESHOLD = 0.85;

let classifierPromise: Promise<Classifier | null> | null = null;
let classifierReady = false;

async function loadClassifier(): Promise<Classifier | null> {
  try {
    const mod = (await import(
      /* webpackIgnore: true */ TRANSFORMERS_CDN
    )) as {
      pipeline: (
        task: string,
        model: string,
        options: Record<string, unknown>,
      ) => Promise<Classifier>;
      env: { allowLocalModels: boolean };
    };
    mod.env.allowLocalModels = false;
    // 모델 파일이 저장소 루트에 model_quantized.onnx 이름으로 있어
    // subfolder와 파일명을 직접 지정한다. 실패하면 dtype 방식으로 재시도.
    try {
      return await mod.pipeline("text-classification", MODEL_ID, {
        subfolder: "",
        model_file_name: "model_quantized",
        dtype: "fp32",
      });
    } catch {
      return await mod.pipeline("text-classification", MODEL_ID, {
        subfolder: "",
        dtype: "q8",
      });
    }
  } catch {
    return null;
  }
}

/** 모델을 미리 받아 둔다. 실패해도 조용히 넘어간다. */
export function preloadSentimentModel(): void {
  if (classifierPromise) return;
  // 데이터 절약 모드나 느린 연결에서는 큰 모델을 미리 받지 않는다.
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (
    connection?.saveData ||
    connection?.effectiveType === "2g" ||
    connection?.effectiveType === "slow-2g"
  ) {
    return;
  }
  classifierPromise = loadClassifier().then((classifier) => {
    classifierReady = classifier !== null;
    return classifier;
  });
}

export function isSentimentModelReady(): boolean {
  return classifierReady;
}

/**
 * 문장의 감정을 분석한다. 모델이 아직 준비되지 않았거나 실패하면 null.
 * waitForLoad가 true면 모델 로딩까지 기다린다(배지 표시용).
 */
export async function analyzeSentiment(
  text: string,
  options: { waitForLoad?: boolean; timeoutMs?: number } = {},
): Promise<Sentiment | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!classifierPromise) preloadSentimentModel();
  if (!classifierPromise) return null;
  if (!options.waitForLoad && !classifierReady) return null;

  try {
    const classifier = await classifierPromise;
    if (!classifier) return null;
    const run = classifier(trimmed.slice(0, 512), { top_k: 2 });
    const timeoutMs = options.timeoutMs ?? 10_000;
    const output = await Promise.race([
      run,
      new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), timeoutMs),
      ),
    ]);
    if (!output || output.length === 0) return null;

    // 이 모델은 LABEL_0=부정, LABEL_1=긍정으로 학습돼 있다.
    const top = [...output].sort((a, b) => b.score - a.score)[0];
    if (top.score < NEUTRAL_THRESHOLD) {
      return { label: "neutral", score: top.score };
    }
    return {
      label: top.label === "LABEL_1" ? "positive" : "negative",
      score: top.score,
    };
  } catch {
    return null;
  }
}
