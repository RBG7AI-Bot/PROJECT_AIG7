import type { Metadata } from "next";
import type { ReactNode } from "react";
import "highlight.js/styles/github.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "PROJECT AIG7 — AI 챗봇",
  description: "OpenRouter 기반 AI 챗봇 웹앱",
  openGraph: {
    title: "PROJECT AIG7 — AI 챗봇",
    description: "OpenRouter 기반 AI 챗봇 웹앱",
    locale: "ko_KR",
    type: "website",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
