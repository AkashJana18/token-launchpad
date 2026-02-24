"use client";

import {
  AuthorityType,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
} from "@solana/spl-token";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  ChangeEvent,
  type ReactNode,
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ClusterName, useSolanaCluster } from "./components/SolanaProviders";

type StepId =
  | "token"
  | "metadata"
  | "distribution"
  | "liquidity"
  | "controls"
  | "review";

type HistoryEntry = {
  id: string;
  kind: "tx" | "address" | "note";
  label: string;
  value: string;
  cluster: ClusterName;
  createdAt: string;
};

type VestingConfig = {
  enabled: boolean;
  startDate: string;
  cliffDays: string;
  durationDays: string;
};

type DraftState = {
  tokenName: string;
  symbol: string;
  decimals: string;
  initialSupply: string;
  keepMintAuthority: boolean;
  keepFreezeAuthority: boolean;
  useToken2022: boolean;
  enableTransferFee: boolean;
  transferFeeBps: string;
  maxTransferFee: string;
  metadataName: string;
  metadataSymbol: string;
  metadataDescription: string;
  imageUrl: string;
  uploadedImageUrl: string;
  uploadProvider: "ipfs" | "arweave" | "centralized";
  metadataMutable: boolean;
  distributionInput: string;
  vesting: VestingConfig;
  dex: "raydium" | "orca";
  createPoolNow: boolean;
  tokenLiquidity: string;
  solLiquidity: string;
  lockLpTokens: boolean;
  simulatedBuySol: string;
  mintMoreAmount: string;
  freezeTargetAccount: string;
};

type ParsedAirdropRow = {
  wallet: string;
  amount: string;
  valid: boolean;
  error?: string;
};

const DRAFT_STORAGE_KEY = "solana-launchpad-draft-v1";
const HISTORY_STORAGE_KEY = "solana-launchpad-history-v1";

const wizardSteps: Array<{ id: StepId; title: string; subtitle: string }> = [
  { id: "token", title: "Token Config", subtitle: "Mint, supply, authorities" },
  { id: "metadata", title: "Metadata + Upload", subtitle: "Image + JSON config" },
  { id: "distribution", title: "Distribution", subtitle: "Airdrop + vesting" },
  { id: "liquidity", title: "Liquidity + Launch", subtitle: "Pool + price planning" },
  { id: "controls", title: "Mint Controls", subtitle: "Post-launch operations" },
  { id: "review", title: "Review + Execute", subtitle: "Preflight and actions" },
];

const commonNames = ["sol", "bitcoin", "usdc", "tether", "bonk", "doge"];
const commonSymbols = ["SOL", "BTC", "USDC", "USDT", "BONK", "DOGE"];

const initialDraft: DraftState = {
  tokenName: "",
  symbol: "",
  decimals: "9",
  initialSupply: "1000000",
  keepMintAuthority: true,
  keepFreezeAuthority: false,
  useToken2022: false,
  enableTransferFee: false,
  transferFeeBps: "100",
  maxTransferFee: "1000",
  metadataName: "",
  metadataSymbol: "",
  metadataDescription: "",
  imageUrl: "",
  uploadedImageUrl: "",
  uploadProvider: "ipfs",
  metadataMutable: true,
  distributionInput: "",
  vesting: {
    enabled: false,
    startDate: "",
    cliffDays: "30",
    durationDays: "180",
  },
  dex: "raydium",
  createPoolNow: false,
  tokenLiquidity: "100000",
  solLiquidity: "5",
  lockLpTokens: true,
  simulatedBuySol: "1",
  mintMoreAmount: "10000",
  freezeTargetAccount: "",
};

function nowIso() {
  return new Date().toISOString();
}

function explorerUrl(cluster: ClusterName, value: string, kind: "tx" | "address") {
  const base = kind === "tx" ? "https://explorer.solana.com/tx/" : "https://explorer.solana.com/address/";
  const suffix = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
  return `${base}${value}${suffix}`;
}

// Converts "1234.56" into a raw bigint amount for SPL minting based on decimals.
function parseTokenAmountToRaw(value: string, decimals: number): bigint | null {
  const normalized = value.trim();
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;

  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) return null;

  const paddedFraction = fraction.padEnd(decimals, "0");
  const raw = `${whole}${paddedFraction}`.replace(/^0+(?=\d)/, "");

  try {
    return BigInt(raw || "0");
  } catch {
    return null;
  }
}

function formatLamports(lamports: number) {
  return (lamports / LAMPORTS_PER_SOL).toFixed(6);
}

function safeNumber(value: string, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readCsvText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read CSV"));
    reader.readAsText(file);
  });
}

export default function Home() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { cluster, endpoint, setCluster } = useSolanaCluster();

  const [activeStep, setActiveStep] = useState<StepId>("token");
  const [draft, setDraft] = useState<DraftState>(initialDraft);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [mintAddress, setMintAddress] = useState<string>("");
  const [ownerTokenAccount, setOwnerTokenAccount] = useState<string>("");
  const [uploadedImagePreview, setUploadedImagePreview] = useState<string>("");
  const [rentLamports, setRentLamports] = useState<number>(0);
  const [uiMessage, setUiMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [busyKey, setBusyKey] = useState<string>("");
  const [preflightMessages, setPreflightMessages] = useState<
    Array<{ level: "info" | "warn" | "error"; message: string }>
  >([]);

  const deferredDistributionInput = useDeferredValue(draft.distributionInput);

  // Load persisted draft/history once so the user can continue from where they left off.
  useEffect(() => {
    try {
      const storedDraft = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      const storedHistory = window.localStorage.getItem(HISTORY_STORAGE_KEY);

      if (storedDraft) {
        const parsed = JSON.parse(storedDraft) as Partial<DraftState>;
        setDraft((prev) => ({ ...prev, ...parsed, vesting: { ...prev.vesting, ...parsed.vesting } }));
      }

      if (storedHistory) {
        setHistory(JSON.parse(storedHistory) as HistoryEntry[]);
      }
    } catch {
      // Keep the UI usable even if local storage contains malformed JSON.
    }
  }, []);

  // Persist draft and transaction history for "learning mode" debugging.
  useEffect(() => {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  }, [draft]);

  useEffect(() => {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const lamports = await getMinimumBalanceForRentExemptMint(connection);
        if (!cancelled) setRentLamports(lamports);
      } catch {
        if (!cancelled) setRentLamports(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [connection, cluster]);

  const parsedDecimals = useMemo(() => Math.max(0, Math.min(9, Number(draft.decimals) || 0)), [draft.decimals]);

  const parsedInitialSupplyRaw = useMemo(
    () => parseTokenAmountToRaw(draft.initialSupply, parsedDecimals),
    [draft.initialSupply, parsedDecimals]
  );

  const airdropRows = useMemo<ParsedAirdropRow[]>(() => {
    return deferredDistributionInput
      .split(/\r?\n/)
      .map((row) => row.trim())
      .filter(Boolean)
      .map((row) => {
        const [walletCell, amountCell] = row.split(/[,\s]+/).filter(Boolean);

        if (!walletCell || !amountCell) {
          return { wallet: walletCell ?? "", amount: amountCell ?? "", valid: false, error: "Expected wallet and amount" };
        }

        try {
          new PublicKey(walletCell);
        } catch {
          return { wallet: walletCell, amount: amountCell, valid: false, error: "Invalid wallet" };
        }

        if (!/^\d+(\.\d+)?$/.test(amountCell)) {
          return { wallet: walletCell, amount: amountCell, valid: false, error: "Invalid amount" };
        }

        return { wallet: walletCell, amount: amountCell, valid: true };
      });
  }, [deferredDistributionInput]);

  const airdropSummary = useMemo(() => {
    const validRows = airdropRows.filter((row) => row.valid);
    const invalidRows = airdropRows.filter((row) => !row.valid);
    const totalAmount = validRows.reduce((sum, row) => sum + safeNumber(row.amount), 0);

    return {
      recipients: validRows.length,
      invalidRows,
      totalAmount,
      estimatedAtaCreations: validRows.length,
      estimatedTransferTxs: Math.ceil(validRows.length / 6),
    };
  }, [airdropRows]);

  const metadataEffectiveName = draft.metadataName || draft.tokenName;
  const metadataEffectiveSymbol = draft.metadataSymbol || draft.symbol;

  const validationWarnings = useMemo(() => {
    const warnings: string[] = [];

    if (commonNames.includes(draft.tokenName.trim().toLowerCase())) {
      warnings.push("Token name is very common. Users may confuse it with established tokens.");
    }

    if (commonSymbols.includes(draft.symbol.trim().toUpperCase())) {
      warnings.push("Token symbol is very common. Symbol collisions are common on Solana.");
    }

    if (draft.keepMintAuthority) {
      warnings.push("Mint authority is kept. Holders may view this as inflation risk.");
    }

    if (draft.metadataMutable) {
      warnings.push("Metadata update authority is kept. Metadata remains editable.");
    }

    if (draft.useToken2022 && draft.enableTransferFee) {
      warnings.push("Transfer fee extension UI is enabled, but extension init instructions are stubbed in this learning build.");
    }

    return warnings;
  }, [draft]);

  const estimatedCosts = useMemo(() => {
    const ataRentLamports = 2_039_280; // Rough estimate for ATA rent; exact value depends on chain state.
    const baseTxCount = 2; // Mint create + ATA/mint-to path in a simple flow.
    const airdropTxCount = airdropSummary.estimatedTransferTxs;
    const txCount = baseTxCount + (airdropSummary.recipients > 0 ? airdropTxCount : 0);
    const txFeesLamports = txCount * 5_000;
    const ataLamports = airdropSummary.estimatedAtaCreations * ataRentLamports;
    const metadataLamports = draft.metadataMutable ? 1_500_000 : 1_300_000; // UI estimate placeholder.
    const totalLamports = rentLamports + txFeesLamports + ataLamports + metadataLamports;

    return {
      mintRentLamports: rentLamports,
      txFeesLamports,
      ataLamports,
      metadataLamports,
      totalLamports,
    };
  }, [airdropSummary, draft.metadataMutable, rentLamports]);

  const liquidityPreview = useMemo(() => {
    const tokenLiquidity = Math.max(0, safeNumber(draft.tokenLiquidity));
    const solLiquidity = Math.max(0, safeNumber(draft.solLiquidity));
    const simulatedBuySol = Math.max(0, safeNumber(draft.simulatedBuySol));
    const startingPriceFromPool = tokenLiquidity > 0 ? solLiquidity / tokenLiquidity : 0;
    const poolDepthSol = solLiquidity;
    const priceImpact = poolDepthSol > 0 ? Math.min(99, (simulatedBuySol / (poolDepthSol + simulatedBuySol)) * 100) : 0;

    return {
      startingPriceFromPool,
      priceImpact,
      requiredSol: solLiquidity + estimatedCosts.totalLamports / LAMPORTS_PER_SOL,
    };
  }, [draft.solLiquidity, draft.tokenLiquidity, draft.simulatedBuySol, estimatedCosts.totalLamports]);

  const metadataStatus = draft.metadataMutable ? "Editable" : "Locked";

  const appendHistory = (entry: Omit<HistoryEntry, "id" | "createdAt" | "cluster">) => {
    setHistory((prev) => [
      {
        ...entry,
        id: crypto.randomUUID(),
        createdAt: nowIso(),
        cluster,
      },
      ...prev,
    ]);
  };

  const patchDraft = <K extends keyof DraftState>(key: K, value: DraftState[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const patchVesting = <K extends keyof VestingConfig>(key: K, value: VestingConfig[K]) => {
    setDraft((prev) => ({ ...prev, vesting: { ...prev.vesting, [key]: value } }));
  };

  const onImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // We simulate an upload target for learning and keep a local preview.
    if (uploadedImagePreview) {
      URL.revokeObjectURL(uploadedImagePreview);
    }

    const localPreview = URL.createObjectURL(file);
    setUploadedImagePreview(localPreview);

    startTransition(() => {
      patchDraft("uploadedImageUrl", `${draft.uploadProvider}://learning-upload/${file.name}`);
      setUiMessage(`Prepared ${file.name} for ${draft.uploadProvider.toUpperCase()} upload (learning stub).`);
      setErrorMessage("");
    });
  };

  const importCsv = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await readCsvText(file);
      patchDraft("distributionInput", text);
      setUiMessage(`Imported ${file.name} into the airdrop list.`);
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "CSV import failed");
    }
  };

  const runPreflight = () => {
    const messages: Array<{ level: "info" | "warn" | "error"; message: string }> = [];

    if (!wallet.publicKey) {
      messages.push({ level: "error", message: "Connect a wallet before creating a token mint." });
    }

    if (!draft.tokenName.trim()) {
      messages.push({ level: "error", message: "Token name is required." });
    }

    if (!draft.symbol.trim()) {
      messages.push({ level: "error", message: "Token symbol is required." });
    }

    if (parsedInitialSupplyRaw === null) {
      messages.push({
        level: "error",
        message: "Initial supply is invalid for the selected decimals (too many fractional digits).",
      });
    }

    if (draft.useToken2022 && draft.enableTransferFee) {
      messages.push({
        level: "warn",
        message: "Transfer fee extension setup is not initialized on-chain in this learning build.",
      });
    }

    if (airdropSummary.invalidRows.length > 0) {
      messages.push({
        level: "warn",
        message: `${airdropSummary.invalidRows.length} airdrop rows are invalid and would be skipped.`,
      });
    }

    messages.push({
      level: "info",
      message: `Estimated base cost: ${formatLamports(estimatedCosts.totalLamports)} SOL (rent + ATAs + fees estimate).`,
    });

    messages.push({
      level: "info",
      message: "Client preflight completed. RPC transaction simulation can be added before submit for exact compute/fee checks.",
    });

    setPreflightMessages(messages);
    setUiMessage("Preflight checks updated.");
    setErrorMessage("");
  };

  const requestFaucet = async () => {
    if (!wallet.publicKey) {
      setErrorMessage("Connect a wallet to request devnet SOL.");
      return;
    }

    if (cluster !== "devnet") {
      setErrorMessage("Faucet helper is only enabled on devnet.");
      return;
    }

    try {
      setBusyKey("faucet");
      setErrorMessage("");
      setUiMessage("Requesting 1 SOL from the devnet faucet...");

      const signature = await connection.requestAirdrop(wallet.publicKey, LAMPORTS_PER_SOL);
      const latest = await connection.getLatestBlockhash();
      await connection.confirmTransaction({ signature, ...latest }, "confirmed");

      appendHistory({
        kind: "tx",
        label: "Devnet faucet airdrop",
        value: signature,
      });
      setUiMessage("Devnet faucet request confirmed.");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Faucet request failed");
    } finally {
      setBusyKey("");
    }
  };

  const createTokenMint = async () => {
    if (!wallet.publicKey) {
      setErrorMessage("Connect a wallet before creating a token.");
      return;
    }

    if (parsedInitialSupplyRaw === null) {
      setErrorMessage("Initial supply is invalid for the selected decimals.");
      return;
    }

    if (!wallet.sendTransaction) {
      setErrorMessage("Connected wallet does not support sendTransaction.");
      return;
    }

    try {
      setBusyKey("create");
      setErrorMessage("");
      setUiMessage("Building mint creation transaction...");

      const mintKeypair = Keypair.generate();
      const useToken2022Program = draft.useToken2022;
      const tokenProgramId = useToken2022Program ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
      const mintRent = await getMinimumBalanceForRentExemptMint(connection);
      const instructions: TransactionInstruction[] = [];

      instructions.push(
        SystemProgram.createAccount({
          fromPubkey: wallet.publicKey,
          newAccountPubkey: mintKeypair.publicKey,
          space: MINT_SIZE,
          lamports: mintRent,
          programId: tokenProgramId,
        })
      );

      instructions.push(
        createInitializeMint2Instruction(
          mintKeypair.publicKey,
          parsedDecimals,
          wallet.publicKey,
          draft.keepFreezeAuthority ? wallet.publicKey : null,
          tokenProgramId
        )
      );

      const ownerAta = getAssociatedTokenAddressSync(
        mintKeypair.publicKey,
        wallet.publicKey,
        false,
        tokenProgramId
      );

      instructions.push(
        createAssociatedTokenAccountInstruction(
          wallet.publicKey,
          ownerAta,
          wallet.publicKey,
          mintKeypair.publicKey,
          tokenProgramId
        )
      );

      if (parsedInitialSupplyRaw > 0n) {
        instructions.push(
          createMintToInstruction(
            mintKeypair.publicKey,
            ownerAta,
            wallet.publicKey,
            parsedInitialSupplyRaw,
            [],
            tokenProgramId
          )
        );
      }

      // "Revoke mint authority" in the wizard is handled immediately after initial minting.
      if (!draft.keepMintAuthority) {
        instructions.push(
          createSetAuthorityInstruction(
            mintKeypair.publicKey,
            wallet.publicKey,
            AuthorityType.MintTokens,
            null,
            [],
            tokenProgramId
          )
        );
      }

      const transaction = new Transaction().add(...instructions);
      const signature = await wallet.sendTransaction(transaction, connection, {
        signers: [mintKeypair],
      });

      const latest = await connection.getLatestBlockhash();
      await connection.confirmTransaction({ signature, ...latest }, "confirmed");

      const mintBase58 = mintKeypair.publicKey.toBase58();
      const ataBase58 = ownerAta.toBase58();

      setMintAddress(mintBase58);
      setOwnerTokenAccount(ataBase58);

      appendHistory({
        kind: "tx",
        label: useToken2022Program ? "Created Token-2022 mint" : "Created SPL token mint",
        value: signature,
      });
      appendHistory({
        kind: "address",
        label: "Mint address",
        value: mintBase58,
      });
      appendHistory({
        kind: "address",
        label: "Owner ATA",
        value: ataBase58,
      });

      if (draft.useToken2022 && draft.enableTransferFee) {
        appendHistory({
          kind: "note",
          label: "Transfer fee extension",
          value: "UI configured, but extension initialization is stubbed in this build.",
        });
      }

      setUiMessage("Token mint created successfully.");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Token creation failed");
    } finally {
      setBusyKey("");
    }
  };

  const revokeMintAuthorityAfterLaunch = async () => {
    if (!wallet.publicKey || !mintAddress) {
      setErrorMessage("Create a token first before revoking mint authority.");
      return;
    }

    try {
      setBusyKey("revoke-mint");
      setErrorMessage("");

      const tokenProgramId = draft.useToken2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
      const tx = new Transaction().add(
        createSetAuthorityInstruction(
          new PublicKey(mintAddress),
          wallet.publicKey,
          AuthorityType.MintTokens,
          null,
          [],
          tokenProgramId
        )
      );

      const signature = await wallet.sendTransaction(tx, connection);
      const latest = await connection.getLatestBlockhash();
      await connection.confirmTransaction({ signature, ...latest }, "confirmed");

      patchDraft("keepMintAuthority", false);
      appendHistory({
        kind: "tx",
        label: "Revoked mint authority",
        value: signature,
      });
      setUiMessage("Mint authority revoked.");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to revoke mint authority");
    } finally {
      setBusyKey("");
    }
  };

  const recordMetadataAction = () => {
    const metadataJson = {
      name: metadataEffectiveName,
      symbol: metadataEffectiveSymbol,
      description: draft.metadataDescription,
      image: draft.uploadedImageUrl || draft.imageUrl || uploadedImagePreview || "",
      properties: {
        files: [],
        category: "image",
      },
    };

    appendHistory({
      kind: "note",
      label: "Metaplex metadata (stub)",
      value: JSON.stringify(metadataJson),
    });
    setUiMessage("Metadata payload recorded to local history (on-chain Metaplex instruction is stubbed).");
    setErrorMessage("");
  };

  const verifyMetadataStatus = () => {
    appendHistory({
      kind: "note",
      label: "Metadata authority verification",
      value: draft.metadataMutable ? "Editable: update authority retained" : "Locked: update authority revoked",
    });
    setUiMessage(`Metadata status verified: ${metadataStatus}.`);
    setErrorMessage("");
  };

  const recordAirdropPlan = () => {
    appendHistory({
      kind: "note",
      label: "Airdrop plan",
      value: `${airdropSummary.recipients} recipients, total ${airdropSummary.totalAmount} tokens (execution stub)`,
    });
    setUiMessage("Airdrop plan saved. Transfer execution is stubbed for learning mode.");
    setErrorMessage("");
  };

  const recordVestingPlan = () => {
    appendHistory({
      kind: "note",
      label: "Vesting schedule",
      value: `${draft.vesting.enabled ? "Enabled" : "Disabled"} | start ${draft.vesting.startDate || "not set"} | cliff ${draft.vesting.cliffDays}d | duration ${draft.vesting.durationDays}d`,
    });
    setUiMessage("Vesting schedule recorded (PDA program implementation is a learning stub).");
    setErrorMessage("");
  };

  const recordLiquidityPlan = (action: "pool" | "liquidity") => {
    appendHistory({
      kind: "note",
      label: action === "pool" ? "Create pool (stub)" : "Add liquidity (stub)",
      value: `${draft.dex} | token ${draft.tokenLiquidity} | SOL ${draft.solLiquidity} | LP lock ${draft.lockLpTokens ? "yes" : "no"}`,
    });
    setUiMessage(action === "pool" ? "Pool creation stub recorded." : "Liquidity plan stub recorded.");
    setErrorMessage("");
  };

  const stepIndex = wizardSteps.findIndex((step) => step.id === activeStep);

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_10%_10%,rgba(20,241,149,0.15),transparent_35%),radial-gradient(circle_at_85%_15%,rgba(153,69,255,0.12),transparent_30%),radial-gradient(circle_at_70%_80%,rgba(0,194,255,0.12),transparent_32%),#070a12] text-slate-100">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
        <header className="rounded-3xl border border-white/10 bg-white/5 p-5 shadow-[0_0_0_1px_rgba(255,255,255,0.03),0_20px_50px_rgba(0,0,0,0.35)] backdrop-blur-xl">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs uppercase tracking-[0.28em] text-emerald-300/80">
                Solana Token Launchpad
              </p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight md:text-4xl">
                Modern token creation and launch workflow
              </h1>
              <p className="mt-2 max-w-3xl text-sm text-slate-300">
                Learning-first launchpad with real mint creation, wallet integration, fee estimates, network switching, and stubbed modules for metadata, vesting, and DEX launch flows.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:w-[30rem]">
              <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-slate-400">
                  Network
                </label>
                <select
                  value={cluster}
                  onChange={(event) => setCluster(event.target.value as ClusterName)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none ring-0 focus:border-emerald-300/60"
                >
                  <option value="devnet">Devnet</option>
                  <option value="testnet">Testnet</option>
                  <option value="mainnet-beta">Mainnet Beta</option>
                </select>
                <p className="mt-2 truncate text-xs text-slate-400">{endpoint}</p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-slate-400">
                  Wallet
                </label>
                <div className="wallet-button-shell [&_.wallet-adapter-button]:h-10 [&_.wallet-adapter-button]:w-full [&_.wallet-adapter-button]:justify-center [&_.wallet-adapter-button]:rounded-xl [&_.wallet-adapter-button]:border [&_.wallet-adapter-button]:border-emerald-300/30 [&_.wallet-adapter-button]:bg-emerald-300/10 [&_.wallet-adapter-button]:text-sm [&_.wallet-adapter-button]:font-medium [&_.wallet-adapter-button]:text-emerald-200 hover:[&_.wallet-adapter-button]:bg-emerald-300/20">
                  <WalletMultiButton />
                </div>
                {cluster === "devnet" && (
                  <button
                    onClick={requestFaucet}
                    disabled={busyKey === "faucet"}
                    className="mt-2 w-full rounded-xl border border-cyan-300/25 bg-cyan-300/10 px-3 py-2 text-xs font-medium text-cyan-200 transition hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {busyKey === "faucet" ? "Requesting..." : "Faucet Helper (1 DEVNET SOL)"}
                  </button>
                )}
              </div>
            </div>
          </div>

          {(uiMessage || errorMessage) && (
            <div className="mt-4 grid gap-2">
              {uiMessage && (
                <div className="rounded-xl border border-emerald-300/20 bg-emerald-300/10 px-3 py-2 text-sm text-emerald-100">
                  {uiMessage}
                </div>
              )}
              {errorMessage && (
                <div className="rounded-xl border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-sm text-rose-100">
                  {errorMessage}
                </div>
              )}
            </div>
          )}
        </header>

        <div className="grid gap-6 xl:grid-cols-[300px_minmax(0,1fr)_340px]">
          <aside className="rounded-3xl border border-white/10 bg-white/5 p-4 backdrop-blur-xl">
            <p className="mb-3 text-xs uppercase tracking-[0.24em] text-slate-400">Wizard</p>
            <div className="space-y-2">
              {wizardSteps.map((step, index) => {
                const isActive = step.id === activeStep;
                const isComplete = index < stepIndex;

                return (
                  <button
                    key={step.id}
                    onClick={() => setActiveStep(step.id)}
                    className={`w-full rounded-2xl border px-3 py-3 text-left transition ${
                      isActive
                        ? "border-emerald-300/40 bg-emerald-300/10"
                        : "border-white/10 bg-black/15 hover:border-white/20 hover:bg-white/5"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-100">{step.title}</p>
                        <p className="text-xs text-slate-400">{step.subtitle}</p>
                      </div>
                      <span
                        className={`grid h-7 w-7 place-items-center rounded-full text-xs font-semibold ${
                          isActive
                            ? "bg-emerald-300 text-slate-950"
                            : isComplete
                              ? "bg-cyan-300/20 text-cyan-200"
                              : "bg-white/10 text-slate-400"
                        }`}
                      >
                        {index + 1}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-3">
              <p className="text-xs uppercase tracking-[0.18em] text-slate-400">Validation Warnings</p>
              <ul className="mt-2 space-y-2 text-sm">
                {validationWarnings.length === 0 && (
                  <li className="rounded-lg border border-emerald-300/15 bg-emerald-300/5 px-2 py-1 text-emerald-200">
                    No major warning flags detected.
                  </li>
                )}
                {validationWarnings.map((warning) => (
                  <li
                    key={warning}
                    className="rounded-lg border border-amber-300/15 bg-amber-300/5 px-2 py-1 text-amber-100"
                  >
                    {warning}
                  </li>
                ))}
              </ul>
            </div>
          </aside>

          <section className="rounded-3xl border border-white/10 bg-white/5 p-4 md:p-5 backdrop-blur-xl">
            {activeStep === "token" && (
              <div className="space-y-5">
                <SectionTitle
                  title="Token Configuration Wizard"
                  subtitle="Configure mint parameters and authorities. The form is stored in local storage automatically."
                />

                <div className="grid gap-4 md:grid-cols-2">
                  <InputField
                    label="Token Name"
                    placeholder="Example: Neon Launch"
                    value={draft.tokenName}
                    onChange={(value) => patchDraft("tokenName", value)}
                  />
                  <InputField
                    label="Token Symbol"
                    placeholder="NEON"
                    value={draft.symbol}
                    onChange={(value) => patchDraft("symbol", value.toUpperCase())}
                  />
                  <InputField
                    label="Decimals"
                    type="number"
                    min={0}
                    max={9}
                    value={draft.decimals}
                    onChange={(value) => patchDraft("decimals", value)}
                  />
                  <InputField
                    label="Initial Supply"
                    placeholder="1000000"
                    value={draft.initialSupply}
                    onChange={(value) => patchDraft("initialSupply", value)}
                  />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <ToggleCard
                    title="Mint Authority"
                    description="Keep authority to mint more later, or revoke after initial supply mint."
                    enabled={draft.keepMintAuthority}
                    enabledLabel="Keep"
                    disabledLabel="Revoke after create"
                    onToggle={(enabled) => patchDraft("keepMintAuthority", enabled)}
                  />
                  <ToggleCard
                    title="Freeze Authority"
                    description="Optional anti-abuse control. Can freeze token accounts if kept."
                    enabled={draft.keepFreezeAuthority}
                    enabledLabel="Keep"
                    disabledLabel="Revoke at init"
                    onToggle={(enabled) => patchDraft("keepFreezeAuthority", enabled)}
                  />
                </div>

                <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-slate-100">Advanced Learning (Token-2022)</p>
                      <p className="text-xs text-slate-400">
                        Enable Token-2022 program and optional transfer fee configuration for learning UI. Transfer fee extension instructions are stubbed in this version.
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm">
                      <input
                        type="checkbox"
                        checked={draft.useToken2022}
                        onChange={(event) => patchDraft("useToken2022", event.target.checked)}
                        className="h-4 w-4 accent-emerald-300"
                      />
                      Use Token-2022
                    </label>
                  </div>

                  <div className="mt-4 grid gap-4 md:grid-cols-[auto_1fr_1fr]">
                    <label className="inline-flex items-center gap-2 text-sm text-slate-200">
                      <input
                        type="checkbox"
                        checked={draft.enableTransferFee}
                        onChange={(event) => patchDraft("enableTransferFee", event.target.checked)}
                        className="h-4 w-4 accent-cyan-300"
                        disabled={!draft.useToken2022}
                      />
                      Transfer Fee
                    </label>

                    <InputField
                      label="Fee (bps)"
                      type="number"
                      min={0}
                      max={10000}
                      value={draft.transferFeeBps}
                      onChange={(value) => patchDraft("transferFeeBps", value)}
                      disabled={!draft.useToken2022 || !draft.enableTransferFee}
                    />
                    <InputField
                      label="Max Fee (tokens)"
                      value={draft.maxTransferFee}
                      onChange={(value) => patchDraft("maxTransferFee", value)}
                      disabled={!draft.useToken2022 || !draft.enableTransferFee}
                    />
                  </div>
                </div>
              </div>
            )}

            {activeStep === "metadata" && (
              <div className="space-y-5">
                <SectionTitle
                  title="Metadata + Upload"
                  subtitle="Prepare image + JSON metadata payload. Metaplex metadata instruction is stubbed, but the UI validates editability vs lock."
                />

                <div className="grid gap-4 md:grid-cols-2">
                  <InputField
                    label="Metadata Name (optional override)"
                    placeholder={draft.tokenName || "Falls back to token name"}
                    value={draft.metadataName}
                    onChange={(value) => patchDraft("metadataName", value)}
                  />
                  <InputField
                    label="Metadata Symbol (optional override)"
                    placeholder={draft.symbol || "Falls back to token symbol"}
                    value={draft.metadataSymbol}
                    onChange={(value) => patchDraft("metadataSymbol", value.toUpperCase())}
                  />
                </div>

                <TextAreaField
                  label="Description"
                  placeholder="What is this token for?"
                  value={draft.metadataDescription}
                  onChange={(value) => patchDraft("metadataDescription", value)}
                />

                <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="grid gap-4">
                      <div className="grid gap-4 md:grid-cols-2">
                        <label className="text-sm">
                          <span className="mb-1 block text-xs uppercase tracking-[0.18em] text-slate-400">
                            Upload Provider
                          </span>
                          <select
                            value={draft.uploadProvider}
                            onChange={(event) =>
                              patchDraft("uploadProvider", event.target.value as DraftState["uploadProvider"])
                            }
                            className="w-full rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none focus:border-emerald-300/60"
                          >
                            <option value="ipfs">IPFS (learning)</option>
                            <option value="arweave">Arweave (learning)</option>
                            <option value="centralized">Centralized upload (learning)</option>
                          </select>
                        </label>

                        <label className="text-sm">
                          <span className="mb-1 block text-xs uppercase tracking-[0.18em] text-slate-400">
                            Image File
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={onImageUpload}
                            className="block w-full cursor-pointer rounded-xl border border-dashed border-white/15 bg-slate-950/50 px-3 py-2 text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-300/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-emerald-200"
                          />
                        </label>
                      </div>

                      <InputField
                        label="Direct Image URL (optional)"
                        placeholder="https://..."
                        value={draft.imageUrl}
                        onChange={(value) => patchDraft("imageUrl", value)}
                      />

                      <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="text-xs uppercase tracking-[0.18em] text-slate-400">
                            Metadata Update Authority
                          </span>
                          <StatusPill
                            text={metadataStatus}
                            tone={draft.metadataMutable ? "warn" : "success"}
                          />
                        </div>
                        <p className="mt-2 text-sm text-slate-300">
                          {draft.metadataMutable
                            ? "Editable: update authority retained. You can change metadata later."
                            : "Locked: update authority revoked. Metadata becomes immutable."}
                        </p>
                        <label className="mt-3 inline-flex items-center gap-2 text-sm text-slate-200">
                          <input
                            type="checkbox"
                            checked={draft.metadataMutable}
                            onChange={(event) => patchDraft("metadataMutable", event.target.checked)}
                            className="h-4 w-4 accent-amber-300"
                          />
                          Keep metadata update authority (editable metadata)
                        </label>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <ActionButton onClick={recordMetadataAction}>
                          Create Metaplex Metadata (Stub)
                        </ActionButton>
                        <GhostButton onClick={verifyMetadataStatus}>Verify Editable vs Locked</GhostButton>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <p className="text-xs uppercase tracking-[0.18em] text-slate-400">Preview</p>
                    <div className="mt-3 rounded-2xl border border-white/10 bg-gradient-to-b from-white/5 to-black/20 p-3">
                      <div className="aspect-square overflow-hidden rounded-xl border border-white/10 bg-black/30">
                        {(uploadedImagePreview || draft.imageUrl) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={uploadedImagePreview || draft.imageUrl}
                            alt="Token preview"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="grid h-full place-items-center text-center text-xs text-slate-400">
                            Upload an image or paste a URL
                          </div>
                        )}
                      </div>
                      <p className="mt-3 text-lg font-semibold text-slate-100">
                        {metadataEffectiveName || "Unnamed Token"}
                      </p>
                      <p className="text-xs uppercase tracking-[0.18em] text-emerald-300/80">
                        {metadataEffectiveSymbol || "SYMB"}
                      </p>
                      <p className="mt-2 line-clamp-4 text-sm text-slate-300">
                        {draft.metadataDescription || "Token description will appear here."}
                      </p>
                      {(draft.uploadedImageUrl || draft.imageUrl) && (
                        <p className="mt-2 break-all text-xs text-slate-400">
                          {draft.uploadedImageUrl || draft.imageUrl}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeStep === "distribution" && (
              <div className="space-y-5">
                <SectionTitle
                  title="Initial Distribution"
                  subtitle="Paste wallet + amount pairs or import CSV. Vesting is included as a learning schedule planner."
                />

                <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-100">Airdrop Tool</p>
                      <label className="cursor-pointer rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10">
                        Upload CSV
                        <input type="file" accept=".csv,text/csv" onChange={importCsv} className="hidden" />
                      </label>
                    </div>
                    <TextAreaField
                      label="Wallets + amounts (one per line)"
                      placeholder={"wallet_address,1000\nwallet_address,2500"}
                      value={draft.distributionInput}
                      onChange={(value) => patchDraft("distributionInput", value)}
                      rows={10}
                    />

                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <MetricCard label="Valid Recipients" value={String(airdropSummary.recipients)} />
                      <MetricCard label="Invalid Rows" value={String(airdropSummary.invalidRows.length)} tone="warn" />
                      <MetricCard label="Total Tokens" value={airdropSummary.totalAmount.toLocaleString()} />
                    </div>

                    {airdropSummary.invalidRows.length > 0 && (
                      <div className="mt-4 rounded-xl border border-amber-300/15 bg-amber-300/5 p-3">
                        <p className="text-xs uppercase tracking-[0.18em] text-amber-200">Invalid Rows Preview</p>
                        <ul className="mt-2 space-y-1 text-xs text-amber-100">
                          {airdropSummary.invalidRows.slice(0, 4).map((row, index) => (
                            <li key={`${row.wallet}-${index}`}>
                              {row.wallet || "(empty)"} / {row.amount || "(empty)"}: {row.error}
                            </li>
                          ))}
                          {airdropSummary.invalidRows.length > 4 && (
                            <li>+{airdropSummary.invalidRows.length - 4} more invalid rows</li>
                          )}
                        </ul>
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <ActionButton onClick={recordAirdropPlan}>Save Airdrop Plan</ActionButton>
                      <GhostButton
                        onClick={() => {
                          patchDraft("distributionInput", "");
                          setUiMessage("Airdrop list cleared.");
                          setErrorMessage("");
                        }}
                      >
                        Clear List
                      </GhostButton>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-100">Vesting / Lockups</p>
                      <label className="inline-flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={draft.vesting.enabled}
                          onChange={(event) => patchVesting("enabled", event.target.checked)}
                          className="h-4 w-4 accent-emerald-300"
                        />
                        Enable
                      </label>
                    </div>

                    <div className="mt-4 space-y-4">
                      <InputField
                        label="Start Date"
                        type="date"
                        value={draft.vesting.startDate}
                        onChange={(value) => patchVesting("startDate", value)}
                        disabled={!draft.vesting.enabled}
                      />
                      <InputField
                        label="Cliff (days)"
                        type="number"
                        min={0}
                        value={draft.vesting.cliffDays}
                        onChange={(value) => patchVesting("cliffDays", value)}
                        disabled={!draft.vesting.enabled}
                      />
                      <InputField
                        label="Linear Duration (days)"
                        type="number"
                        min={1}
                        value={draft.vesting.durationDays}
                        onChange={(value) => patchVesting("durationDays", value)}
                        disabled={!draft.vesting.enabled}
                      />
                      <div className="rounded-xl border border-cyan-300/10 bg-cyan-300/5 p-3 text-sm text-cyan-100">
                        Learnings: a real vesting flow usually uses a custom Solana program + PDA schedules, escrow ATAs, and claim instructions.
                      </div>
                      <ActionButton onClick={recordVestingPlan}>Save Vesting Plan (Stub)</ActionButton>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeStep === "liquidity" && (
              <div className="space-y-5">
                <SectionTitle
                  title="Liquidity + Launch"
                  subtitle="Plan DEX launch and liquidity with rough price impact and SOL requirement estimates."
                />

                <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <div className="grid gap-4 md:grid-cols-2">
                      <label className="text-sm">
                        <span className="mb-1 block text-xs uppercase tracking-[0.18em] text-slate-400">DEX</span>
                        <select
                          value={draft.dex}
                          onChange={(event) => patchDraft("dex", event.target.value as DraftState["dex"])}
                          className="w-full rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none focus:border-emerald-300/60"
                        >
                          <option value="raydium">Raydium</option>
                          <option value="orca">Orca</option>
                        </select>
                      </label>

                      <ToggleCard
                        title="Pool Creation"
                        description="Create pool immediately after mint flow (stub action)."
                        enabled={draft.createPoolNow}
                        enabledLabel="Create now"
                        disabledLabel="Later"
                        onToggle={(enabled) => patchDraft("createPoolNow", enabled)}
                        compact
                      />

                      <InputField
                        label="Token Liquidity Amount"
                        value={draft.tokenLiquidity}
                        onChange={(value) => patchDraft("tokenLiquidity", value)}
                      />
                      <InputField
                        label="SOL Liquidity Amount"
                        value={draft.solLiquidity}
                        onChange={(value) => patchDraft("solLiquidity", value)}
                      />
                      <InputField
                        label="Simulated Buy (SOL)"
                        value={draft.simulatedBuySol}
                        onChange={(value) => patchDraft("simulatedBuySol", value)}
                      />

                      <label className="inline-flex items-center gap-2 text-sm text-slate-200">
                        <input
                          type="checkbox"
                          checked={draft.lockLpTokens}
                          onChange={(event) => patchDraft("lockLpTokens", event.target.checked)}
                          className="h-4 w-4 accent-cyan-300"
                        />
                        Lock LP tokens after adding liquidity
                      </label>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      <ActionButton onClick={() => recordLiquidityPlan("pool")}>Create Pool (Stub)</ActionButton>
                      <GhostButton onClick={() => recordLiquidityPlan("liquidity")}>
                        Add Liquidity (Stub)
                      </GhostButton>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-semibold text-slate-100">Launch Preview</p>
                    <div className="mt-4 grid gap-3">
                      <MetricCard
                        label="Starting Price (SOL/token)"
                        value={liquidityPreview.startingPriceFromPool.toFixed(8)}
                      />
                      <MetricCard
                        label="Estimated Price Impact"
                        value={`${liquidityPreview.priceImpact.toFixed(2)}%`}
                        tone={liquidityPreview.priceImpact > 20 ? "warn" : "default"}
                      />
                      <MetricCard
                        label="Required SOL (Liquidity + Est. Costs)"
                        value={`${liquidityPreview.requiredSol.toFixed(4)} SOL`}
                      />
                    </div>
                    <p className="mt-4 text-xs text-slate-400">
                      Price impact is a simplified UI estimate, not a routing simulation. Use real DEX tooling before mainnet launch.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {activeStep === "controls" && (
              <div className="space-y-5">
                <SectionTitle
                  title="Minting Controls After Launch"
                  subtitle="Post-launch controls are shown clearly with authority checks. Mint revoke is implemented; freeze controls are UI stubs."
                />

                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-semibold text-slate-100">Mint More Tokens</p>
                    <p className="mt-1 text-xs text-slate-400">
                      This UI prepares the control, but on-chain mint-more execution is left as a learning extension in this build.
                    </p>
                    <div className="mt-4 space-y-3">
                      <InputField
                        label="Amount to mint"
                        value={draft.mintMoreAmount}
                        onChange={(value) => patchDraft("mintMoreAmount", value)}
                        disabled={!draft.keepMintAuthority}
                      />
                      <div className="flex flex-wrap gap-2">
                        <GhostButton
                          onClick={() => {
                            appendHistory({
                              kind: "note",
                              label: "Mint more (stub)",
                              value: `${draft.mintMoreAmount} tokens requested`,
                            });
                            setUiMessage("Mint-more action recorded as a stub.");
                            setErrorMessage("");
                          }}
                          disabled={!draft.keepMintAuthority}
                        >
                          Mint More (Stub)
                        </GhostButton>
                        <ActionButton
                          onClick={revokeMintAuthorityAfterLaunch}
                          disabled={!mintAddress || !draft.keepMintAuthority || busyKey === "revoke-mint"}
                        >
                          {busyKey === "revoke-mint" ? "Revoking..." : "Permanently Revoke Mint Authority"}
                        </ActionButton>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-semibold text-slate-100">Freeze / Unfreeze Accounts</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Available only if freeze authority was kept. Execution is stubbed for learning UI.
                    </p>
                    <div className="mt-4 space-y-3">
                      <InputField
                        label="Target Token Account"
                        placeholder="Token account public key"
                        value={draft.freezeTargetAccount}
                        onChange={(value) => patchDraft("freezeTargetAccount", value)}
                        disabled={!draft.keepFreezeAuthority}
                      />
                      <div className="flex flex-wrap gap-2">
                        <GhostButton
                          onClick={() => {
                            appendHistory({
                              kind: "note",
                              label: "Freeze account (stub)",
                              value: draft.freezeTargetAccount || "No target account set",
                            });
                            setUiMessage("Freeze action recorded as a stub.");
                            setErrorMessage("");
                          }}
                          disabled={!draft.keepFreezeAuthority}
                        >
                          Freeze (Stub)
                        </GhostButton>
                        <GhostButton
                          onClick={() => {
                            appendHistory({
                              kind: "note",
                              label: "Unfreeze account (stub)",
                              value: draft.freezeTargetAccount || "No target account set",
                            });
                            setUiMessage("Unfreeze action recorded as a stub.");
                            setErrorMessage("");
                          }}
                          disabled={!draft.keepFreezeAuthority}
                        >
                          Unfreeze (Stub)
                        </GhostButton>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeStep === "review" && (
              <div className="space-y-5">
                <SectionTitle
                  title="Safety, Simulation, and Execution"
                  subtitle="Review cost estimates, run preflight checks, and create the mint. Explorer links are stored in the history panel."
                />

                <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-semibold text-slate-100">Estimated SOL Cost</p>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <MetricCard label="Mint Rent" value={`${formatLamports(estimatedCosts.mintRentLamports)} SOL`} />
                      <MetricCard label="Tx Fees" value={`${formatLamports(estimatedCosts.txFeesLamports)} SOL`} />
                      <MetricCard label="ATA Creation" value={`${formatLamports(estimatedCosts.ataLamports)} SOL`} />
                      <MetricCard label="Metadata Est." value={`${formatLamports(estimatedCosts.metadataLamports)} SOL`} />
                      <MetricCard
                        label="Total Estimated"
                        value={`${formatLamports(estimatedCosts.totalLamports)} SOL`}
                        tone="success"
                      />
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      <ActionButton onClick={runPreflight}>Run Preflight Checks</ActionButton>
                      <GhostButton onClick={createTokenMint} disabled={busyKey === "create"}>
                        {busyKey === "create" ? "Creating..." : "Create Token Mint"}
                      </GhostButton>
                    </div>

                    <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-3">
                      <p className="text-xs uppercase tracking-[0.18em] text-slate-400">Preflight Results</p>
                      <ul className="mt-2 space-y-2 text-sm">
                        {preflightMessages.length === 0 && (
                          <li className="text-slate-400">Run preflight to populate validation and fee checks.</li>
                        )}
                        {preflightMessages.map((result, index) => (
                          <li
                            key={`${result.message}-${index}`}
                            className={`rounded-lg border px-2 py-1 ${
                              result.level === "error"
                                ? "border-rose-300/20 bg-rose-300/10 text-rose-100"
                                : result.level === "warn"
                                  ? "border-amber-300/20 bg-amber-300/10 text-amber-100"
                                  : "border-cyan-300/20 bg-cyan-300/10 text-cyan-100"
                            }`}
                          >
                            {result.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-semibold text-slate-100">Current Launch Summary</p>
                    <dl className="mt-4 space-y-3 text-sm">
                      <SummaryRow label="Token" value={`${draft.tokenName || "-"} (${draft.symbol || "-"})`} />
                      <SummaryRow label="Program" value={draft.useToken2022 ? "Token-2022" : "SPL Token"} />
                      <SummaryRow label="Decimals" value={String(parsedDecimals)} />
                      <SummaryRow label="Initial Supply" value={draft.initialSupply || "-"} />
                      <SummaryRow
                        label="Authorities"
                        value={`Mint: ${draft.keepMintAuthority ? "kept" : "revoked"} | Freeze: ${
                          draft.keepFreezeAuthority ? "kept" : "revoked"
                        }`}
                      />
                      <SummaryRow label="Metadata" value={`${metadataStatus} (${draft.uploadProvider})`} />
                      <SummaryRow label="Airdrop Rows" value={`${airdropSummary.recipients} valid / ${airdropSummary.invalidRows.length} invalid`} />
                      <SummaryRow label="Vesting" value={draft.vesting.enabled ? "Enabled (stub)" : "Disabled"} />
                      <SummaryRow label="DEX Launch" value={`${draft.dex} ${draft.createPoolNow ? "(create now)" : "(later)"}`} />
                    </dl>

                    {(mintAddress || ownerTokenAccount) && (
                      <div className="mt-4 rounded-xl border border-emerald-300/15 bg-emerald-300/5 p-3">
                        <p className="text-xs uppercase tracking-[0.18em] text-emerald-200">Latest Created Assets</p>
                        {mintAddress && (
                          <p className="mt-2 break-all text-xs text-slate-200">
                            Mint: {mintAddress}
                          </p>
                        )}
                        {ownerTokenAccount && (
                          <p className="mt-1 break-all text-xs text-slate-300">
                            Owner ATA: {ownerTokenAccount}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-wrap justify-between gap-3 border-t border-white/10 pt-4">
              <button
                onClick={() => setActiveStep(wizardSteps[Math.max(0, stepIndex - 1)].id)}
                disabled={stepIndex <= 0}
                className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Previous
              </button>

              <div className="flex flex-wrap gap-2">
                <GhostButton
                  onClick={() => {
                    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
                    setDraft(initialDraft);
                    setUiMessage("Draft reset to defaults.");
                    setErrorMessage("");
                  }}
                >
                  Reset Draft
                </GhostButton>
                <ActionButton
                  onClick={() => setActiveStep(wizardSteps[Math.min(wizardSteps.length - 1, stepIndex + 1)].id)}
                  disabled={stepIndex >= wizardSteps.length - 1}
                >
                  Next Step
                </ActionButton>
              </div>
            </div>
          </section>

          <aside className="rounded-3xl border border-white/10 bg-white/5 p-4 backdrop-blur-xl">
            <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Transaction History + Explorer</p>
            <p className="mt-2 text-xs text-slate-400">
              Stored locally to help you debug and learn transaction flow sequencing.
            </p>

            <div className="mt-4 grid gap-3">
              {history.length === 0 && (
                <div className="rounded-2xl border border-white/10 bg-black/15 p-3 text-sm text-slate-400">
                  No history yet. Run a faucet request, create a mint, or save a stub plan.
                </div>
              )}

              {history.map((entry) => (
                <div key={entry.id} className="rounded-2xl border border-white/10 bg-black/15 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-slate-100">{entry.label}</p>
                    <StatusPill
                      text={entry.kind === "note" ? "Note" : entry.kind === "tx" ? "Tx" : "Address"}
                      tone={entry.kind === "note" ? "default" : "success"}
                    />
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {new Date(entry.createdAt).toLocaleString()} · {entry.cluster}
                  </p>

                  {entry.kind === "note" ? (
                    <p className="mt-2 break-all text-xs text-slate-300">{entry.value}</p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      <p className="break-all text-xs text-slate-300">{entry.value}</p>
                      <a
                        href={explorerUrl(entry.cluster, entry.value, entry.kind)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex rounded-lg border border-cyan-300/20 bg-cyan-300/10 px-2 py-1 text-xs font-medium text-cyan-200 hover:bg-cyan-300/15"
                      >
                        Open in Explorer
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-4 flex gap-2">
              <GhostButton
                onClick={() => {
                  setHistory([]);
                  window.localStorage.removeItem(HISTORY_STORAGE_KEY);
                  setUiMessage("Local history cleared.");
                  setErrorMessage("");
                }}
              >
                Clear History
              </GhostButton>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-100 md:text-2xl">{title}</h2>
      <p className="mt-1 text-sm text-slate-400">{subtitle}</p>
    </div>
  );
}

function InputField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  min,
  max,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  return (
    <label className="text-sm">
      <span className="mb-1 block text-xs uppercase tracking-[0.18em] text-slate-400">{label}</span>
      <input
        type={type}
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-emerald-300/60 disabled:cursor-not-allowed disabled:opacity-60"
      />
    </label>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  placeholder,
  rows = 4,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs uppercase tracking-[0.18em] text-slate-400">{label}</span>
      <textarea
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-emerald-300/60"
      />
    </label>
  );
}

function ToggleCard({
  title,
  description,
  enabled,
  onToggle,
  enabledLabel,
  disabledLabel,
  compact = false,
}: {
  title: string;
  description: string;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  enabledLabel: string;
  disabledLabel: string;
  compact?: boolean;
}) {
  return (
    <div className={`rounded-2xl border border-white/10 bg-black/20 ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-100">{title}</p>
          <p className="mt-1 text-xs text-slate-400">{description}</p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => onToggle(event.target.checked)}
            className="h-4 w-4 accent-emerald-300"
          />
          {enabled ? enabledLabel : disabledLabel}
        </label>
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "warn" | "success";
}) {
  const toneClasses =
    tone === "warn"
      ? "border-amber-300/15 bg-amber-300/5"
      : tone === "success"
        ? "border-emerald-300/15 bg-emerald-300/5"
        : "border-white/10 bg-white/5";

  return (
    <div className={`rounded-xl border p-3 ${toneClasses}`}>
      <p className="text-xs uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className="mt-1 text-lg font-semibold text-slate-100">{value}</p>
    </div>
  );
}

function StatusPill({
  text,
  tone = "default",
}: {
  text: string;
  tone?: "default" | "warn" | "success";
}) {
  const classes =
    tone === "warn"
      ? "border-amber-300/20 bg-amber-300/10 text-amber-100"
      : tone === "success"
        ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-100"
        : "border-white/10 bg-white/5 text-slate-200";

  return <span className={`rounded-full border px-2 py-0.5 text-xs ${classes}`}>{text}</span>;
}

function ActionButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-xl border border-emerald-300/25 bg-emerald-300/10 px-4 py-2 text-sm font-medium text-emerald-100 transition hover:bg-emerald-300/20 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  );
}

function GhostButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-white/5 bg-white/5 px-3 py-2">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right text-slate-100">{value}</dd>
    </div>
  );
}
