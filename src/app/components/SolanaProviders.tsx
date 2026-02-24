"use client";

import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import {
  PhantomWalletAdapter,
  SolflareWalletAdapter,
} from "@solana/wallet-adapter-wallets";
import { clusterApiUrl } from "@solana/web3.js";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type ClusterName = "devnet" | "testnet" | "mainnet-beta";

const SOLANA_CLUSTER_STORAGE_KEY = "solana-launchpad-cluster";
const SOLANA_RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL;

type SolanaClusterContextValue = {
  cluster: ClusterName;
  setCluster: (cluster: ClusterName) => void;
  endpoint: string;
};

const SolanaClusterContext = createContext<SolanaClusterContextValue | null>(
  null
);

function getInitialCluster(): ClusterName {
  if (typeof window === "undefined") {
    return "devnet";
  }

  const savedCluster = window.localStorage.getItem(SOLANA_CLUSTER_STORAGE_KEY);

  if (
    savedCluster === "devnet" ||
    savedCluster === "testnet" ||
    savedCluster === "mainnet-beta"
  ) {
    return savedCluster;
  }

  return "devnet";
}

export function useSolanaCluster() {
  const context = useContext(SolanaClusterContext);

  if (!context) {
    throw new Error("useSolanaCluster must be used within SolanaProviders");
  }

  return context;
}

export default function SolanaProviders({
  children,
}: Readonly<{ children: ReactNode }>) {
  const [cluster, setCluster] = useState<ClusterName>(getInitialCluster);

  useEffect(() => {
    window.localStorage.setItem(SOLANA_CLUSTER_STORAGE_KEY, cluster);
  }, [cluster]);

  const endpoint = useMemo(
    () => SOLANA_RPC_URL?.trim() || clusterApiUrl(cluster),
    [cluster]
  );

  // Wallet adapters are class instances; memoizing avoids re-instantiating on every render.
  const wallets = useMemo(
    () => [
      new PhantomWalletAdapter(),
      new SolflareWalletAdapter(),
    ],
    []
  );

  const contextValue = useMemo(
    () => ({
      cluster,
      setCluster,
      endpoint,
    }),
    [cluster, endpoint]
  );

  return (
    <SolanaClusterContext.Provider value={contextValue}>
      <ConnectionProvider endpoint={endpoint}>
        <WalletProvider wallets={wallets} autoConnect>
          <WalletModalProvider>{children}</WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </SolanaClusterContext.Provider>
  );
}
