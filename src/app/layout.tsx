import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import SolanaProviders from "./components/SolanaProviders";
import "@solana/wallet-adapter-react-ui/styles.css";
import "./globals.css";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Launchpad: create a Solana token",
  description:
    "Create a Solana token with a fixed supply, renounce minting rights and check it on-chain.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${geist.variable} ${geistMono.variable} antialiased`}>
        <SolanaProviders>{children}</SolanaProviders>
      </body>
    </html>
  );
}
