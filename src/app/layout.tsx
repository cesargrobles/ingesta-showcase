import type { Metadata } from "next";
import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { es } from "@/i18n/es";
import "./globals.css";

// Atkinson Hyperlegible tells 0 from O and 1 from I and l apart, which is the
// job here: checking NIFs, order numbers and quantities against a scan.
const sans = Atkinson_Hyperlegible_Next({
  variable: "--font-sans",
  subsets: ["latin"],
  // No metric overrides exist for this family; skip the synthetic fallback.
  adjustFontFallback: false,
});

const mono = Atkinson_Hyperlegible_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  // No metric overrides exist for this family; skip the synthetic fallback.
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: { default: es.app.name, template: `%s · ${es.app.name}` },
  description: `${es.app.tagline} · ${es.app.company}`,
  // Internal tool: keep it out of search engines.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <TooltipProvider>{children}</TooltipProvider>
        {/* At the top, clear of the action buttons that sit at the bottom of the screens. */}
        <Toaster position="top-center" />
      </body>
    </html>
  );
}
