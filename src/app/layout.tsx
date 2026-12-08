import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { AppShell } from "@/components/shell";
import { TradeSheetHost } from "@/components/trade-sheet";
import { PredictSheetHost } from "@/components/predict-sheet";
import { ComposeSheetHost } from "@/components/compose-sheet";
import { InstallPrompt } from "@/components/install";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "RIFT: social trading on Solana",
  description: "Markets are better when opinions collide. Share conviction, back it with verified perps and predictions, and get paid when people copy you.",
  applicationName: "RIFT",
  appleWebApp: { capable: true, title: "RIFT", statusBarStyle: "black" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#07080a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
          <TradeSheetHost />
          <PredictSheetHost />
          <ComposeSheetHost />
          <Suspense fallback={null}>
            <InstallPrompt />
          </Suspense>
        </Providers>
      </body>
    </html>
  );
}
