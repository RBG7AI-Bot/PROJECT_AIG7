// 첨부 파일(이미지·카메라 사진·문서)을 브라우저에서 처리한다.
//
// - 이미지는 캔버스로 줄여서(긴 변 1568px, JPEG) 전송 크기를 제한하고,
//   대화 기록(localStorage)에는 작은 썸네일만 남긴다. 원본 메타데이터(EXIF 등)는
//   캔버스를 거치면서 자연히 제거된다.
// - 문서는 텍스트만 추출해 프롬프트에 넣는다. txt/md/csv/json은 바로 읽고,
//   pdf는 pdf.js(CDN, 필요할 때만 로딩), docx는 zip 안의 document.xml을 직접 읽는다.
// - 파일 자체는 서버에 저장하지 않는다.

export type AttachmentKind = "image" | "document";

export type Attachment = {
  id: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  /** 이미지: 모델에 보낼 축소본 data URL */
  dataUrl?: string;
  /** 이미지: 화면 표시·기록 저장용 썸네일 data URL */
  thumbUrl?: string;
  /** 문서: 추출한 텍스트 */
  text?: string;
  /** 문서 텍스트가 잘렸는지 */
  truncated?: boolean;
};

export const MAX_ATTACHMENTS = 4;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 카메라 원본 허용, 전송 전에 축소
export const MAX_DOC_BYTES = 10 * 1024 * 1024;
export const MAX_DOC_CHARS = 30_000;
const MAX_IMAGE_DIM = 1568;
const MAX_THUMB_DIM = 320;
const MAX_DATA_URL_CHARS = 2_600_000; // 서버 제한과 맞춘다

export const IMAGE_ACCEPT = "image/*";
export const DOC_ACCEPT =
  ".txt,.md,.markdown,.csv,.json,.log,.pdf,.docx,text/plain,text/markdown,text/csv,application/json,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const TEXT_EXTS = new Set(["txt", "md", "markdown", "csv", "json", "log"]);

function extOf(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)}MB`;
}

// ---- 이미지 ----

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file);
    } catch {
      // HEIC 등 일부 형식은 아래 <img> 경로로 다시 시도한다.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode"));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawScaled(
  source: ImageBitmap | HTMLImageElement,
  maxDim: number,
  quality: number,
): string {
  const width = "naturalWidth" in source ? source.naturalWidth : source.width;
  const height =
    "naturalHeight" in source ? source.naturalHeight : source.height;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  // 투명 PNG를 JPEG로 바꿀 때 검게 나오지 않게 흰 배경을 깐다.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

async function processImage(file: File): Promise<Attachment> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `'${file.name}'은(는) ${formatMb(MAX_IMAGE_BYTES)}를 넘어요. 더 작은 사진을 올려주세요.`,
    );
  }
  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await loadBitmap(file);
  } catch {
    throw new Error(
      `'${file.name}' 이미지를 읽지 못했어요. JPG나 PNG 형식으로 올려주세요.`,
    );
  }
  try {
    let dataUrl = drawScaled(source, MAX_IMAGE_DIM, 0.85);
    // 그래도 크면 품질과 크기를 단계적으로 낮춘다.
    for (const [dim, quality] of [
      [1280, 0.75],
      [1024, 0.65],
      [768, 0.55],
    ] as const) {
      if (dataUrl.length <= MAX_DATA_URL_CHARS) break;
      dataUrl = drawScaled(source, dim, quality);
    }
    if (dataUrl.length > MAX_DATA_URL_CHARS) {
      throw new Error(`'${file.name}' 이미지가 너무 커서 보낼 수 없어요.`);
    }
    return {
      id: makeId(),
      kind: "image",
      name: file.name || "사진.jpg",
      mime: "image/jpeg",
      dataUrl,
      thumbUrl: drawScaled(source, MAX_THUMB_DIM, 0.7),
    };
  } finally {
    if ("close" in source) source.close();
  }
}

// ---- 문서 ----

function decodeText(buffer: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  // 깨진 문자(�)가 많으면 한국어 윈도우 인코딩(EUC-KR)으로 다시 읽는다.
  const broken = (utf8.match(/�/g) ?? []).length;
  if (broken > 10 && broken > utf8.length / 100) {
    try {
      return new TextDecoder("euc-kr").decode(buffer);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

type PdfJs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: ArrayBuffer }) => {
    promise: Promise<{
      numPages: number;
      getPage: (n: number) => Promise<{
        getTextContent: () => Promise<{
          items: Array<{ str?: string; hasEOL?: boolean }>;
        }>;
      }>;
    }>;
  };
};

const PDFJS_CDN: string =
  "https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.min.mjs";
const PDFJS_WORKER: string =
  "https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";

async function extractPdfText(file: File): Promise<string> {
  const pdfjs = (await import(
    /* webpackIgnore: true */ PDFJS_CDN
  )) as PdfJs;
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() })
    .promise;
  const pages: string[] = [];
  let total = 0;
  for (let n = 1; n <= Math.min(doc.numPages, 100); n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : " "))
      .join("")
      .trim();
    pages.push(text);
    total += text.length;
    if (total > MAX_DOC_CHARS) break;
  }
  return pages.join("\n\n");
}

// docx는 zip 파일이다. 중앙 디렉터리에서 word/document.xml을 찾아 풀어낸다.
async function extractDocxText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  // End of Central Directory 레코드를 뒤에서 찾는다.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error("zip");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    if (name === "word/document.xml") {
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = bytes.subarray(start, start + compressedSize);
      let xmlBytes: Uint8Array;
      if (method === 0) {
        xmlBytes = compressed;
      } else if (method === 8) {
        const stream = new Blob([compressed as BlobPart])
          .stream()
          .pipeThrough(new DecompressionStream("deflate-raw"));
        xmlBytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        throw new Error("zip method");
      }
      const xml = decoder.decode(xmlBytes);
      return xml
        .replace(/<w:tab[^>]*\/>/g, "\t")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("document.xml 없음");
}

async function processDocument(file: File): Promise<Attachment> {
  if (file.size > MAX_DOC_BYTES) {
    throw new Error(
      `'${file.name}'은(는) ${formatMb(MAX_DOC_BYTES)}를 넘어요. 더 작은 파일을 올려주세요.`,
    );
  }
  const ext = extOf(file.name);
  let text: string;
  try {
    if (TEXT_EXTS.has(ext)) {
      text = decodeText(await file.arrayBuffer());
    } else if (ext === "pdf") {
      text = await extractPdfText(file);
    } else if (ext === "docx") {
      text = await extractDocxText(file);
    } else {
      throw new Error(
        `'${file.name}' 형식은 아직 지원하지 않아요. txt, md, csv, json, pdf, docx 파일을 올려주세요.`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("지원하지 않아요")) {
      throw err;
    }
    throw new Error(`'${file.name}' 문서에서 글자를 읽지 못했어요.`);
  }
  text = text.trim();
  if (!text) {
    throw new Error(
      `'${file.name}'에서 읽을 수 있는 글자가 없어요. 스캔한 PDF라면 사진으로 올려주세요.`,
    );
  }
  const truncated = text.length > MAX_DOC_CHARS;
  return {
    id: makeId(),
    kind: "document",
    name: file.name,
    mime: file.type || "application/octet-stream",
    text: truncated ? text.slice(0, MAX_DOC_CHARS) : text,
    truncated,
  };
}

// 파일 목록을 처리한다. 실패한 파일은 오류 문구로 모아 돌려준다.
export async function processFiles(
  files: File[],
  existingCount: number,
): Promise<{ added: Attachment[]; errors: string[] }> {
  const added: Attachment[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (existingCount + added.length >= MAX_ATTACHMENTS) {
      errors.push(`파일은 한 번에 ${MAX_ATTACHMENTS}개까지 첨부할 수 있어요.`);
      break;
    }
    try {
      const isImage =
        file.type.startsWith("image/") ||
        ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(
          extOf(file.name),
        );
      added.push(
        isImage ? await processImage(file) : await processDocument(file),
      );
    } catch (err) {
      errors.push(
        err instanceof Error ? err.message : `'${file.name}'을(를) 읽지 못했어요.`,
      );
    }
  }
  return { added, errors };
}
