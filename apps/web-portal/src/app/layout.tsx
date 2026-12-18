import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'LouiAI — Intelligent Banking-as-a-Service (iBaaS) Infrastructure',
  description:
    'Enterprise multi-tenant banking APIs, NVIDIA NeMo/NIM conversational AI, NVIDIA Riva multilingual voice banking, and intelligent payment orchestration.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>{children}</body>
    </html>
  );
}
