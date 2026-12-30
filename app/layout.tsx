import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "highlight.js/styles/github.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "PROJECT AIG7 — AI 챗봇",
  description: "꼼꼼이와 대화하는 한국어 AI 챗봇",
  manifest: "/manifest.webmanifest?v=3",
  applicationName: "꼼꼼이",
  appleWebApp: {
    capable: true,
    title: "꼼꼼이",
    statusBarStyle: "default",
  },
  icons: {
    icon: "/icon.svg?v=3",
    shortcut: "/icon.svg?v=3",
    apple: "/apple-icon?v=3",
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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0064e0" },
    { media: "(prefers-color-scheme: dark)", color: "#18191a" },
  ],
};

// 다크모드: 첫 페인트 전에 저장된 선택(라이트/다크/시스템)을 적용해 깜빡임을 막는다.
const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem("aig7-theme");if(p!=="light"&&p!=="dark"&&p!=="system")p="system";var dark=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var el=document.documentElement;el.dataset.theme=dark?"dark":"light";el.dataset.themePref=p;el.style.colorScheme=dark?"dark":"light";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",dark?"#18191a":"#0064e0");}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
