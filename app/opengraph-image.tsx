import { ImageResponse } from "next/og";

export const alt = "PROJECT AIG7 AI Chatbot";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// 한글 글꼴을 따로 싣지 않도록 영문만 사용한다.
export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#f0f2f5",
          color: "#1c2b33",
        }}
      >
        <svg width="180" height="180" viewBox="0 0 64 64">
          <path d="M5.5 40C5.5 22 17 9 32 9c15 0 26.5 13 26.5 31 0 11-11 17.5-26.5 17.5C16.5 57.5 5.5 51 5.5 40z" fill="#c9e7f8" fillOpacity="0.88" stroke="#9ccbe8" strokeWidth="1.1" />
          <path d="M13 47c0-13 8-23 18.5-23C42 24 49 32.5 49 43c0 7.5-7 11.5-17 11.5C21 54.5 13 52.5 13 47z" fill="#8ec9ec" opacity="0.7" />
          <ellipse cx="19" cy="19" rx="7.5" ry="4" fill="#ffffff" opacity="0.85" />
          <path d="M23 36v2.4M41 36v2.4" stroke="#2f6f9f" strokeWidth="4" strokeLinecap="round" />
          <path d="M26 45q6 5 12 0" fill="none" stroke="#2f6f9f" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
        <div style={{ fontSize: 34, letterSpacing: 8, color: "#65676b" }}>
          AI CHATBOT
        </div>
        <div style={{ fontSize: 104, fontWeight: 800, color: "#0064e0" }}>
          PROJECT AIG7
        </div>
      </div>
    ),
    size,
  );
}
