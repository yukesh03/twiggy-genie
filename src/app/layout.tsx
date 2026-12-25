import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const bricolage = localFont({ src: "./fonts/bricolage-grotesque.woff2", variable: "--font-bricolage", weight: "200 800" });
const jakarta = localFont({ src: "./fonts/plus-jakarta-sans.woff2", variable: "--font-jakarta", weight: "200 800" });
const jetbrains = localFont({ src: "./fonts/jetbrains-mono.woff2", variable: "--font-jetbrains", weight: "100 800", preload: false });

export const metadata: Metadata = {
  icons: { icon: "/genie/genie.svg" },
  title: "Twiggy Genie — Safe AI Food Ordering over MCP",
  description:
    "Order food from any MCP-capable assistant or Twiggy Genie chat with code-enforced diet, allergen, budget, confirmation-ID, and prompt-injection guardrails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bricolage.variable} ${jakarta.variable} ${jetbrains.variable}`}
    >
      <body className="min-h-screen bg-canvas text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
