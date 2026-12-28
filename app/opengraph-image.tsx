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
          background: "#ffffff",
          color: "#17171c",
        }}
      >
        <div style={{ fontSize: 34, letterSpacing: 8, color: "#6b6b76" }}>
          AI CHATBOT
        </div>
        <div style={{ fontSize: 104, fontWeight: 800, color: "#4f46e5" }}>
          PROJECT AIG7
        </div>
      </div>
    ),
    size,
  );
}
