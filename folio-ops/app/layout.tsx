import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./ops.css";

export const metadata: Metadata = {
  title: "Folio Ops · 时光运营工作台",
  description: "从剧集选题到图文制作、授权和试聊复盘。",
};

const themeScript = `try { const t = localStorage.getItem('folio-ops:theme'); document.documentElement.classList.toggle('dark', t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)); } catch {}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
