"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";
import { explorerUrl, type CreatedToken } from "@/lib/storage";
import { buildRevokeMint, readTokenStatus, type OnChainStatus } from "@/lib/token";
import { useSolanaCluster } from "./SolanaProviders";
import { Button, Notice, Panel, Row } from "./ui";

export default function MyTokens({
  tokens,
  newestMint,
  onCreate,
}: {
  tokens: CreatedToken[];
  newestMint: string;
  onCreate: () => void;
}) {
  const { cluster } = useSolanaCluster();
  const visible = tokens.filter((token) => token.cluster === cluster);
  const elsewhere = tokens.length - visible.length;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-semibold tracking-tight">Your tokens</h1>
      <p className="mt-1 text-[15px] text-muted">Tokens you created in this browser, with their live status from the network.</p>

      {visible.length === 0 ? (
        <Panel className="mt-5 py-12! text-center">
          <p className="font-medium">No tokens on this network yet</p>
          {elsewhere > 0 && <p className="mt-1 text-sm text-muted">You have {elsewhere} on another network. Switch networks at the top to see them.</p>}
          <Button variant="primary" className="mt-5" onClick={onCreate}>Create a token</Button>
        </Panel>
      ) : (
        <div className="mt-5 space-y-4">
          {visible.map((token) => (
            <TokenCard key={token.mint} token={token} isNew={token.mint === newestMint} />
          ))}
        </div>
      )}
    </div>
  );
}

function TokenCard({ token, isNew }: { token: CreatedToken; isNew: boolean }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [status, setStatus] = useState<OnChainStatus | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const read = useCallback(
    () => readTokenStatus(connection, new PublicKey(token.mint), token.standard),
    [connection, token.mint, token.standard]
  );

  useEffect(() => {
    let cancelled = false;
    read()
      .then((next) => !cancelled && setStatus(next))
      .catch(() => !cancelled && setError("Couldn't read this token from the network. Refresh to try again."));
    return () => {
      cancelled = true;
    };
  }, [read]);

  const ownsMinting = !!status?.mintAuthority && status.mintAuthority === wallet.publicKey?.toBase58();

  const renounce = async () => {
    if (!wallet.publicKey) return;
    setBusy(true);
    setError("");
    try {
      const transaction = new Transaction().add(
        buildRevokeMint(new PublicKey(token.mint), wallet.publicKey, token.standard)
      );
      const signature = await wallet.sendTransaction(transaction, connection);
      const latest = await connection.getLatestBlockhash();
      const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
      if (result.value.err) throw new Error("The network rejected the transaction.");
      setStatus(await read());
      setConfirming(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't renounce minting.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(token.mint);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const supply = status ? Number(status.supply) / 10 ** status.decimals : null;

  return (
    <Panel>
      {isNew && <div className="mb-4"><Notice tone="success">{token.name} is live. The full supply is in your wallet.</Notice></div>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold leading-snug">{token.name}</h2>
          <p className="text-sm text-muted">${token.symbol}</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={copy}>{copied ? "Copied" : "Copy address"}</Button>
          <a href={explorerUrl(token.cluster, token.mint, "address")} target="_blank" rel="noreferrer" className="rounded-[10px] bg-raised px-4 py-2.5 text-sm font-medium transition-colors hover:bg-line">
            View on Explorer
          </a>
        </div>
      </div>
      <p className="mt-3 break-all font-mono text-[13px] text-muted">{token.mint}</p>

      {status && (
        <dl className="mt-4 divide-y divide-line border-t border-line">
          <Row label="Supply" value={supply?.toLocaleString("en-US")} />
          <Row label="Minting" value={status.mintAuthority ? <span className="text-warn">Open</span> : <span className="text-accent">Renounced</span>} />
          <Row label="Freezing" value={status.freezeAuthority ? <span className="text-warn">Possible</span> : <span className="text-accent">Not possible</span>} />
          {status.metadataLocked !== null && (
            <Row label="Name and details" value={status.metadataLocked ? <span className="text-accent">Locked</span> : "Editable"} />
          )}
        </dl>
      )}

      {ownsMinting && !confirming && (
        <Button variant="danger" className="mt-4" onClick={() => setConfirming(true)}>Renounce minting</Button>
      )}
      {ownsMinting && confirming && (
        <div className="mt-4 rounded-[10px] border border-danger/40 p-4">
          <p className="text-sm font-medium">Give up minting forever?</p>
          <p className="mt-1 text-sm text-muted">Nobody will be able to create more {token.symbol}, including you. This can&apos;t be undone.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="danger" onClick={renounce} disabled={busy}>{busy ? "Renouncing…" : "Renounce forever"}</Button>
            <Button onClick={() => setConfirming(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
    </Panel>
  );
}
