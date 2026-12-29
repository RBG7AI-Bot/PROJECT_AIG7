import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "highlight.js/styles/github.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "PROJECT AIG7 — AI 챗봇",
  description: "꼼꼼이와 대화하는 한국어 AI 챗봇",
  manifest: "/manifest.webmanifest",
  applicationName: "꼼꼼이",
  appleWebApp: {
    capable: true,
    title: "꼼꼼이",
    statusBarStyle: "default",
  },
  icons: {
    icon: "/icon.svg",
    apple: "/apple-icon",
  },
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
  openGraph: {
    title: "PROJECT AIG7 — AI 챗봇",
    description: "꼼꼼이와 대화하는 한국어 AI 챗봇",
    locale: "ko_KR",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#0064e0",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
