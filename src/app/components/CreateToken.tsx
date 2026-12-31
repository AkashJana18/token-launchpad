"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Keypair, LAMPORTS_PER_SOL, Transaction } from "@solana/web3.js";
import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { emptyDraft, loadDraft, saveDraft, type CreatedToken, type Draft } from "@/lib/storage";
import {
  MAX_NAME_BYTES,
  MAX_SYMBOL_BYTES,
  MAX_URI_BYTES,
  buildCreateToken,
  byteLength,
  estimateCostLamports,
  parseTokenAmount,
  type TokenConfig,
} from "@/lib/token";
import { useSolanaCluster } from "./SolanaProviders";
import { Button, Field, Notice, Panel, Row, TextInput, Toggle, inputClass } from "./ui";

const FAMILIAR_SYMBOLS = ["SOL", "BTC", "ETH", "USDC", "USDT", "BONK", "DOGE"];

function isHttpUrl(value: string) {
  return /^https?:\/\/\S+$/.test(value);
}

function findErrors(draft: Draft) {
  const errors: Partial<Record<keyof Draft, string>> = {};
  const decimals = Number(draft.decimals);

  if (!draft.name.trim()) errors.name = "Give your token a name.";
  else if (byteLength(draft.name.trim()) > MAX_NAME_BYTES) errors.name = `Use ${MAX_NAME_BYTES} characters or fewer.`;

  if (!draft.symbol.trim()) errors.symbol = "Add a ticker.";
  else if (byteLength(draft.symbol.trim()) > MAX_SYMBOL_BYTES) errors.symbol = `Use ${MAX_SYMBOL_BYTES} characters or fewer.`;

  if (!/^\d$/.test(draft.decimals)) errors.decimals = "Use a whole number from 0 to 9.";
  else {
    const supply = parseTokenAmount(draft.supply, decimals);
    if (supply === null) errors.supply = "Enter a plain number. Very large supplies need fewer decimals.";
    else if (supply === 0n) errors.supply = "Supply must be more than zero.";
  }

  if (draft.imageUrl && !isHttpUrl(draft.imageUrl)) errors.imageUrl = "Use a full link, starting with https://";
  if (draft.detailsUrl && !isHttpUrl(draft.detailsUrl)) errors.detailsUrl = "Use a full link, starting with https://";
  else if (byteLength(draft.detailsUrl) > MAX_URI_BYTES) errors.detailsUrl = `Use a link of ${MAX_URI_BYTES} characters or fewer.`;

  return errors;
}

function toConfig(draft: Draft): TokenConfig {
  const decimals = Number(draft.decimals);
  return {
    name: draft.name.trim(),
    symbol: draft.symbol.trim(),
    uri: draft.detailsUrl.trim(),
    decimals,
    supplyRaw: parseTokenAmount(draft.supply, decimals) ?? 0n,
    standard: draft.standard,
    keepMintAuthority: draft.keepMintAuthority,
    keepFreezeAuthority: draft.keepFreezeAuthority,
    lockMetadata: draft.lockMetadata,
  };
}

export default function CreateToken({ onCreated }: { onCreated: (token: CreatedToken) => void }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { setVisible: openWalletModal } = useWalletModal();
  const { cluster } = useSolanaCluster();

  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [localImage, setLocalImage] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [cost, setCost] = useState<number | null>(null);
  const [busy, setBusy] = useState<"" | "create" | "faucet">("");
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const errors = useMemo(() => findErrors(draft), [draft]);
  const shown = showErrors ? errors : {};
  const isToken2022 = draft.standard === "token-2022";
  const image = localImage || (isHttpUrl(draft.imageUrl) ? draft.imageUrl : "");
  const supplyNumber = Number(draft.supply);
  const isFamiliar = FAMILIAR_SYMBOLS.includes(draft.symbol.trim());

  const patch = (changes: Partial<Draft>) => {
    setDraft((previous) => ({ ...previous, ...changes }));
    setMessage(null);
  };

  useEffect(() => saveDraft(draft), [draft]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const lamports = await estimateCostLamports(connection, toConfig(draft));
        if (!cancelled) setCost(lamports);
      } catch {
        if (!cancelled) setCost(null);
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connection, draft]);

  const pickImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (localImage) URL.revokeObjectURL(localImage);
    setLocalImage(URL.createObjectURL(file));
  };

  const downloadDetails = () => {
    const details = {
      name: draft.name.trim(),
      symbol: draft.symbol.trim(),
      description: draft.description.trim(),
      image: draft.imageUrl.trim(),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(details, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${details.symbol.toLowerCase() || "token"}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const confirm = async (signature: string) => {
    const latest = await connection.getLatestBlockhash();
    const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
    if (result.value.err) throw new Error("The network rejected the transaction.");
  };

  const requestTestSol = async () => {
    if (!wallet.publicKey) return;
    setBusy("faucet");
    setMessage(null);
    try {
      await confirm(await connection.requestAirdrop(wallet.publicKey, LAMPORTS_PER_SOL));
      setMessage({ tone: "success", text: "1 test SOL added to your wallet." });
    } catch {
      setMessage({ tone: "error", text: "The faucet is busy. Try again later or use faucet.solana.com." });
    } finally {
      setBusy("");
    }
  };

  const create = async () => {
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      setMessage({ tone: "error", text: "Fix the highlighted fields first." });
      return;
    }
    if (!wallet.publicKey) {
      openWalletModal(true);
      return;
    }

    setBusy("create");
    setMessage(null);
    try {
      const config = toConfig(draft);
      const mint = Keypair.generate();
      const { instructions } = await buildCreateToken(connection, wallet.publicKey, mint.publicKey, config);
      const signature = await wallet.sendTransaction(new Transaction().add(...instructions), connection, {
        signers: [mint],
      });
      await confirm(signature);

      onCreated({
        mint: mint.publicKey.toBase58(),
        name: config.name,
        symbol: config.symbol,
        standard: config.standard,
        cluster,
        signature,
        createdAt: new Date().toISOString(),
      });
      saveDraft(emptyDraft);
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Couldn't create the token." });
      setBusy("");
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Create a token</h1>
        <p className="mt-1 text-[15px] text-muted">Name it, set the supply and launch it from your wallet.</p>

        <Panel className="mt-5 space-y-5">
          <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_160px]">
            <Field label="Name" error={shown.name}>
              <TextInput value={draft.name} placeholder="Corner Coffee" onChange={(e) => patch({ name: e.target.value })} aria-invalid={!!shown.name} />
            </Field>
            <Field label="Ticker" error={shown.symbol}>
              <TextInput value={draft.symbol} placeholder="BREW" onChange={(e) => patch({ symbol: e.target.value.toUpperCase() })} aria-invalid={!!shown.symbol} />
            </Field>
          </div>
          {isFamiliar && (
            <Notice tone="warn">{draft.symbol.trim()} is already a well-known ticker. Buyers may think yours is a copy.</Notice>
          )}

          <Field label="Total supply" error={shown.supply} hint={supplyNumber > 0 ? `${supplyNumber.toLocaleString("en-US")} tokens, sent to your wallet` : undefined}>
            <TextInput inputMode="decimal" value={draft.supply} onChange={(e) => patch({ supply: e.target.value.replace(/,/g, "") })} aria-invalid={!!shown.supply} />
          </Field>

          <Field label="Description" optional>
            <textarea rows={3} value={draft.description} placeholder="What is this token for?" onChange={(e) => patch({ description: e.target.value })} className={`${inputClass} resize-y`} />
          </Field>

          <div>
            <span className="mb-1.5 block text-sm font-medium">
              Image <span className="font-normal text-muted">(optional)</span>
            </span>
            <label className="flex cursor-pointer items-center gap-4 rounded-[10px] border border-dashed border-line bg-bg p-4 hover:border-muted/50 has-focus-visible:border-accent">
              <TokenImage src={image} symbol={draft.symbol} className="size-14 text-sm" />
              <span className="text-sm">
                <span className="font-medium">{image ? "Change image" : "Choose an image"}</span>
                <span className="mt-0.5 block text-[13px] text-muted">For this preview only. To show it in wallets, open Advanced settings.</span>
              </span>
              <input type="file" accept="image/*" onChange={pickImage} className="sr-only" />
            </label>
          </div>
        </Panel>

        <Panel className="mt-4 py-2!">
          <h2 className="pt-3 text-base font-semibold">Holder protections</h2>
          <div className="divide-y divide-line">
            <Toggle
              title="Fixed supply"
              description="Permanently gives up the right to mint more. This can't be undone."
              checked={!draft.keepMintAuthority}
              onChange={(on) => patch({ keepMintAuthority: !on })}
            />
            <Toggle
              title="No freezing"
              description="You can never freeze a holder's tokens. This can't be undone."
              checked={!draft.keepFreezeAuthority}
              onChange={(on) => patch({ keepFreezeAuthority: !on })}
            />
            <Toggle
              title="Lock name and details"
              description={isToken2022 ? "Nobody can rename the token later, including you." : "Not available: the classic standard stores no name."}
              checked={isToken2022 && draft.lockMetadata}
              disabled={!isToken2022}
              onChange={(on) => patch({ lockMetadata: on })}
            />
          </div>
        </Panel>

        <details className="group mt-4 rounded-2xl border border-line bg-panel" open={!!(shown.decimals || shown.detailsUrl || shown.imageUrl) || undefined}>
          <summary className="flex list-none items-center justify-between rounded-2xl p-5 text-base font-semibold [&::-webkit-details-marker]:hidden">
            Advanced settings
            <svg viewBox="0 0 20 20" aria-hidden className="size-5 text-muted transition-transform group-open:rotate-180">
              <path d="m5 8 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>
          <div className="space-y-5 px-5 pb-5">
            <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_160px]">
              <Field label="Token standard" hint={isToken2022 ? "Stores the name and ticker on-chain." : "Widest support, but this app won't store a name."}>
                <select value={draft.standard} onChange={(e) => patch({ standard: e.target.value as Draft["standard"] })} className={inputClass}>
                  <option value="token-2022">Token-2022</option>
                  <option value="spl">Classic SPL</option>
                </select>
              </Field>
              <Field label="Decimals" error={shown.decimals}>
                <TextInput type="number" min={0} max={9} value={draft.decimals} onChange={(e) => patch({ decimals: e.target.value })} aria-invalid={!!shown.decimals} />
              </Field>
            </div>

            {isToken2022 && (
              <div className="space-y-4 border-t border-line pt-5">
                <div>
                  <h3 className="text-sm font-semibold">Show it in wallets</h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">
                    Wallets read the image and description from a file you host. Add your image link, download the file, upload it anywhere public, then paste its link here.
                  </p>
                </div>
                <Field label="Image link" optional error={shown.imageUrl}>
                  <TextInput type="url" value={draft.imageUrl} placeholder="https://" onChange={(e) => patch({ imageUrl: e.target.value.trim() })} />
                </Field>
                <Button onClick={downloadDetails}>Download details file</Button>
                <Field label="Details file link" optional error={shown.detailsUrl}>
                  <TextInput type="url" value={draft.detailsUrl} placeholder="https://" onChange={(e) => patch({ detailsUrl: e.target.value.trim() })} />
                </Field>
              </div>
            )}
          </div>
        </details>
      </div>

      <aside className="lg:sticky lg:top-24">
        <h2 className="text-sm font-medium text-muted lg:mt-2">Preview</h2>
        <Panel className="mt-3 overflow-hidden p-0!">
          <TokenImage src={image} symbol={draft.symbol} className="aspect-[4/3] w-full rounded-none! text-5xl" />
          <div className="p-5">
            <p className="break-words text-lg font-semibold leading-snug">{draft.name || "Your token"}</p>
            <p className="text-sm text-muted">${draft.symbol || "TICKER"}</p>
            {draft.description && <p className="mt-3 line-clamp-3 break-words text-sm leading-relaxed text-muted">{draft.description}</p>}
            <dl className="mt-4 divide-y divide-line border-y border-line">
              <Row label="Supply" value={supplyNumber > 0 ? supplyNumber.toLocaleString("en-US", { notation: "compact" }) : "–"} />
              <Row label="More can be minted" value={draft.keepMintAuthority ? <span className="text-warn">Yes, by you</span> : "Never"} />
              <Row label="Tokens can be frozen" value={draft.keepFreezeAuthority ? <span className="text-warn">Yes, by you</span> : "Never"} />
              <Row label="Estimated cost" value={cost === null ? "–" : `${(cost / LAMPORTS_PER_SOL).toFixed(4)} SOL`} />
            </dl>

            <div className="mt-5 space-y-3">
              {cluster === "mainnet-beta" && <Notice tone="warn">You&apos;re on mainnet. This spends real SOL and can&apos;t be undone.</Notice>}
              <Button variant="primary" className="w-full py-3! text-[15px]!" onClick={create} disabled={busy !== ""}>
                {busy === "create" ? "Creating…" : wallet.publicKey ? "Create token" : "Connect wallet to create"}
              </Button>
              {cluster === "devnet" && wallet.publicKey && (
                <Button className="w-full" onClick={requestTestSol} disabled={busy !== ""}>
                  {busy === "faucet" ? "Requesting…" : "Get 1 test SOL"}
                </Button>
              )}
              {message && <Notice tone={message.tone}>{message.text}</Notice>}
            </div>
          </div>
        </Panel>
      </aside>
    </div>
  );
}

function TokenImage({ src, symbol, className }: { src: string; symbol: string; className: string }) {
  if (src) {
    // User-supplied previews can come from any host, so next/image can't optimise them.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" className={`shrink-0 rounded-xl object-cover ${className}`} />;
  }
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-xl bg-raised font-semibold text-muted ${className}`}>
      {symbol.slice(0, 4) || "?"}
    </span>
  );
}
