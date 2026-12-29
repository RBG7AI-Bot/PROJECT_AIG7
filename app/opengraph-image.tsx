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
          <path d="M7 50C7 29 17.5 13 32 13s25 16 25 37q0 5-6 5H13q-6 0-6-5z" fill="#a8d8f2" stroke="#7fb6d9" strokeWidth="2.2" />
          <ellipse cx="21" cy="22" rx="6" ry="3.4" fill="#ffffff" opacity="0.85" />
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
