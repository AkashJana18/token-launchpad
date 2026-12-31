import type { ClusterName } from "../app/components/SolanaProviders";
import type { TokenStandard } from "./token";

export type Draft = {
  name: string;
  symbol: string;
  description: string;
  imageUrl: string;
  detailsUrl: string;
  decimals: string;
  supply: string;
  standard: TokenStandard;
  keepMintAuthority: boolean;
  keepFreezeAuthority: boolean;
  lockMetadata: boolean;
};

export type CreatedToken = {
  mint: string;
  name: string;
  symbol: string;
  standard: TokenStandard;
  cluster: ClusterName;
  signature: string;
  createdAt: string;
};

export const emptyDraft: Draft = {
  name: "",
  symbol: "",
  description: "",
  imageUrl: "",
  detailsUrl: "",
  decimals: "6",
  supply: "1000000000",
  standard: "token-2022",
  keepMintAuthority: false,
  keepFreezeAuthority: false,
  lockMetadata: false,
};

const DRAFT_KEY = "launchpad-draft-v2";
const TOKENS_KEY = "launchpad-tokens-v1";

function read<T>(key: string, fallback: T): T {
  try {
    const stored = window.localStorage.getItem(key);
    return stored ? (JSON.parse(stored) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const loadDraft = (): Draft => ({ ...emptyDraft, ...read<Partial<Draft>>(DRAFT_KEY, {}) });
export const loadTokens = () => read<CreatedToken[]>(TOKENS_KEY, []);

export function saveDraft(draft: Draft) {
  window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export function saveTokens(tokens: CreatedToken[]) {
  window.localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
}

export function explorerUrl(cluster: ClusterName, value: string, kind: "tx" | "address") {
  const suffix = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
  return `https://explorer.solana.com/${kind}/${value}${suffix}`;
}
