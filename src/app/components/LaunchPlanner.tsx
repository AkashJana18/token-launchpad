"use client";

import { PublicKey } from "@solana/web3.js";
import { useMemo, useState, type ChangeEvent } from "react";
import { Field, Panel, Row, TextInput, inputClass } from "./ui";

const positive = (value: string) => Math.max(0, Number(value) || 0);

function addDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return Number.isNaN(result.getTime())
    ? "–"
    : result.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function parseRow(row: string) {
  const [address = "", amount = ""] = row.split(/[,\s]+/).filter(Boolean);
  try {
    new PublicKey(address);
  } catch {
    return { problem: "wallet address isn't valid", amount: 0 };
  }
  if (!/^\d+(\.\d+)?$/.test(amount)) return { problem: "amount isn't a number", amount: 0 };
  return { problem: "", amount: Number(amount) };
}

export default function LaunchPlanner() {
  const [tokens, setTokens] = useState("100000000");
  const [sol, setSol] = useState("5");
  const [buy, setBuy] = useState("1");
  const [start, setStart] = useState("");
  const [cliff, setCliff] = useState("30");
  const [duration, setDuration] = useState("180");
  const [list, setList] = useState("");

  const poolTokens = positive(tokens);
  const poolSol = positive(sol);
  const buySol = positive(buy);
  const hasPool = poolTokens > 0 && poolSol > 0;
  // Constant-product pool (x * y = k), before trading fees.
  const received = hasPool ? (poolTokens * buySol) / (poolSol + buySol) : 0;
  const impact = hasPool ? (buySol / (poolSol + buySol)) * 100 : 0;

  const rows = useMemo(
    () => list.split(/\r?\n/).map((text, index) => ({ line: index + 1, text: text.trim() })).filter((row) => row.text).map((row) => ({ ...row, ...parseRow(row.text) })),
    [list]
  );
  const problems = rows.filter((row) => row.problem);
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  const importCsv = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) setList(await file.text());
    event.target.value = "";
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Launch planner</h1>
      <p className="mt-1 text-[15px] text-muted">Work out the numbers before you launch. These are calculators only: nothing here is sent to the network.</p>

      <div className="mt-5 grid items-start gap-4 lg:grid-cols-2">
        <Panel>
          <h2 className="text-base font-semibold">Starting price</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Tokens in pool"><TextInput inputMode="decimal" value={tokens} onChange={(e) => setTokens(e.target.value)} /></Field>
            <Field label="SOL in pool"><TextInput inputMode="decimal" value={sol} onChange={(e) => setSol(e.target.value)} /></Field>
            <Field label="First buy, SOL"><TextInput inputMode="decimal" value={buy} onChange={(e) => setBuy(e.target.value)} /></Field>
          </div>
          <dl className="mt-4 divide-y divide-line border-t border-line">
            <Row label="Price per token" value={hasPool ? `${(poolSol / poolTokens).toLocaleString("en-US", { maximumSignificantDigits: 4, maximumFractionDigits: 20 })} SOL` : "–"} />
            <Row label="First buyer receives" value={hasPool ? `${Math.floor(received).toLocaleString("en-US")} tokens` : "–"} />
            <Row label="Price impact" value={hasPool ? <span className={impact > 15 ? "text-warn" : ""}>{impact.toFixed(1)}%</span> : "–"} />
          </dl>
          <p className="mt-3 text-[13px] text-muted">A simplified estimate, before exchange fees.</p>
        </Panel>

        <Panel>
          <h2 className="text-base font-semibold">Vesting dates</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Start"><TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label="Cliff, days"><TextInput type="number" min={0} value={cliff} onChange={(e) => setCliff(e.target.value)} /></Field>
            <Field label="Total, days"><TextInput type="number" min={1} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
          </div>
          <dl className="mt-4 divide-y divide-line border-t border-line">
            <Row label="First unlock" value={start ? addDays(start, positive(cliff)) : "–"} />
            <Row label="Fully unlocked" value={start ? addDays(start, Math.max(positive(cliff), positive(duration))) : "–"} />
          </dl>
        </Panel>

        <Panel className="lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Airdrop list check</h2>
            <label className="cursor-pointer rounded-[10px] bg-raised px-4 py-2.5 text-sm font-medium hover:bg-line has-focus-visible:outline-2 has-focus-visible:outline-accent">
              Import CSV
              <input type="file" accept=".csv,text/csv" onChange={importCsv} className="sr-only" />
            </label>
          </div>
          <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
            <Field label="Wallets and amounts" hint="One per line: wallet address, amount">
              <textarea rows={6} value={list} onChange={(e) => setList(e.target.value)} spellCheck={false} className={`${inputClass} resize-y font-mono text-[13px]!`} />
            </Field>
            <div>
              <dl className="divide-y divide-line">
                <Row label="Ready to send" value={rows.length - problems.length} />
                <Row label="Need fixing" value={<span className={problems.length ? "text-warn" : ""}>{problems.length}</span>} />
                <Row label="Total tokens" value={total.toLocaleString("en-US")} />
              </dl>
              {problems.length > 0 && (
                <ul className="mt-3 space-y-1 text-[13px] text-warn">
                  {problems.slice(0, 4).map((row) => <li key={row.line}>Line {row.line}: {row.problem}</li>)}
                  {problems.length > 4 && <li>and {problems.length - 4} more</li>}
                </ul>
              )}
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
