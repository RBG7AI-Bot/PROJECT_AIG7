import { ImageResponse } from "next/og";

/**
 * PWA/홈 화면 아이콘: 동글동글한 꼼꼼이 슬라임을 PNG로 그린다.
 * maskable이면 안전 영역(가운데 80%) 안에 슬라임을 넣어 잘리지 않게 한다.
 */
export function slimeIconResponse(size: number, maskable = false) {
  const slime = Math.round(size * (maskable ? 0.72 : 0.94));
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: maskable ? "#ffffff" : "transparent",
        }}
      >
        <div
          style={{
            width: slime,
            height: slime,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: maskable ? "transparent" : "#ffffff",
            borderRadius: maskable ? 0 : "50%",
          }}
        >
          <svg
            width={Math.round(slime * 0.92)}
            height={Math.round(slime * 0.92)}
            viewBox="0 0 64 64"
          >
            <path
              d="M5.5 40C5.5 22 17 9 32 9c15 0 26.5 13 26.5 31 0 11-11 17.5-26.5 17.5C16.5 57.5 5.5 51 5.5 40z"
              fill="#c9e7f8" fillOpacity="0.88"
              stroke="#9ccbe8"
              strokeWidth="1.1"
            />
            <path
              d="M13 47c0-13 8-23 18.5-23C42 24 49 32.5 49 43c0 7.5-7 11.5-17 11.5C21 54.5 13 52.5 13 47z"
              fill="#8ec9ec"
              opacity="0.7"
            />
            <ellipse cx="19" cy="19" rx="7.5" ry="4" fill="#ffffff" opacity="0.85" />
            <circle cx="47" cy="27" r="2" fill="#ffffff" opacity="0.7" />
            <path
              d="M23 36v2.4M41 36v2.4"
              stroke="#2f6f9f"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <path
              d="M26 45q6 5 12 0"
              fill="none"
              stroke="#2f6f9f"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </div>
    ),
    { width: size, height: size },
  );
}
