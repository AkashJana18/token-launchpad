"use client";

import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useState, useSyncExternalStore } from "react";
import { loadTokens, saveTokens, type CreatedToken } from "@/lib/storage";
import CreateToken from "./components/CreateToken";
import LaunchPlanner from "./components/LaunchPlanner";
import MyTokens from "./components/MyTokens";
import { useSolanaCluster, type ClusterName } from "./components/SolanaProviders";

const views = [
  { id: "create", label: "Create" },
  { id: "tokens", label: "Your tokens" },
  { id: "plan", label: "Planner" },
] as const;

type View = (typeof views)[number]["id"];

const subscribe = () => () => {};

export default function Home() {
  // Drafts, tokens and the wallet only exist in the browser, so skip them on the server.
  const inBrowser = useSyncExternalStore(subscribe, () => true, () => false);
  return inBrowser ? <App /> : <div className="min-h-screen" />;
}

function App() {
  const { cluster, setCluster } = useSolanaCluster();
  const [view, setView] = useState<View>("create");
  const [tokens, setTokens] = useState<CreatedToken[]>(loadTokens);
  const [newestMint, setNewestMint] = useState("");

  const show = (next: View) => {
    setView(next);
    setNewestMint("");
    window.scrollTo({ top: 0 });
  };

  const addToken = (token: CreatedToken) => {
    const next = [token, ...tokens];
    setTokens(next);
    saveTokens(next);
    show("tokens");
    setNewestMint(token.mint);
  };

  return (
    <>
      <header className="sticky top-0 z-10 border-b border-line bg-bg">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-2 px-4 py-3 sm:gap-x-6 sm:px-6">
          <span className="flex items-center gap-2 text-base sm:gap-2.5 sm:text-[17px] font-semibold tracking-tight">
            <svg viewBox="0 0 24 24" aria-hidden className="size-6">
              <circle cx="12" cy="12" r="11" fill="var(--accent)" />
              <path d="M12 6v12M7.5 10.5 12 6l4.5 4.5" fill="none" stroke="var(--accent-ink)" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Launchpad
          </span>
          <nav className="order-last flex w-full gap-1 sm:order-none sm:w-auto">
            {views.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => show(item.id)}
                aria-current={view === item.id ? "page" : undefined}
                className="rounded-[10px] px-3 py-2 text-sm font-medium text-muted transition-colors hover:text-text aria-[current=page]:bg-raised aria-[current=page]:text-text"
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <select
              aria-label="Network"
              value={cluster}
              onChange={(event) => setCluster(event.target.value as ClusterName)}
              className="h-10 rounded-[10px] border border-line bg-panel px-1.5 text-sm sm:px-2.5 font-medium"
            >
              <option value="devnet">Devnet</option>
              <option value="testnet">Testnet</option>
              <option value="mainnet-beta">Mainnet</option>
            </select>
            <WalletMultiButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {view === "create" && <CreateToken onCreated={addToken} />}
        {view === "tokens" && <MyTokens tokens={tokens} newestMint={newestMint} onCreate={() => show("create")} />}
        {view === "plan" && <LaunchPlanner />}
      </main>
    </>
  );
}
