import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import SolanaProviders from "./components/SolanaProviders";
import "@solana/wallet-adapter-react-ui/styles.css";
import "./globals.css";

const displaySans = Space_Grotesk({
  variable: "--font-display-sans",
  subsets: ["latin"],
});

const codeMono = JetBrains_Mono({
  variable: "--font-code-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Solana Token Launchpad",
  description: "Learning-focused Solana token launch pad with mint creation, metadata, distribution and launch planning UI.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${displaySans.variable} ${codeMono.variable} antialiased`}
      >
        <SolanaProviders>{children}</SolanaProviders>
      </body>
    </html>
  );
}
