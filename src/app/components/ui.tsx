import type { InputHTMLAttributes, ReactNode } from "react";

export const inputClass =
  "w-full rounded-[10px] border border-line bg-bg px-3 py-2.5 text-[15px] text-text placeholder:text-muted/60 hover:border-muted/40 focus:border-accent focus:outline-none";

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-panel p-5 ${className}`}>{children}</section>
  );
}

export function Field({
  label,
  hint,
  error,
  optional,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">
        {label} {optional && <span className="font-normal text-muted">(optional)</span>}
      </span>
      {children}
      {(error || hint) && (
        <span className={`mt-1.5 block text-[13px] leading-snug ${error ? "text-danger" : "text-muted"}`}>
          {error || hint}
        </span>
      )}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function Toggle({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-start justify-between gap-6 py-3.5 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-muted">{description}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative mt-0.5 h-6 w-10 shrink-0 rounded-full bg-line transition-colors after:absolute after:left-1 after:top-1 after:size-4 after:rounded-full after:bg-muted after:transition-transform peer-checked:bg-accent peer-checked:after:translate-x-4 peer-checked:after:bg-accent-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      />
    </label>
  );
}

export function Button({
  children,
  variant = "secondary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" }) {
  const styles = {
    primary: "bg-accent font-semibold text-accent-ink hover:bg-[#a3f4c0]",
    secondary: "bg-raised font-medium text-text hover:bg-line",
    danger: "border border-danger/40 font-medium text-danger hover:bg-danger/10",
  }[variant];

  return (
    <button
      type="button"
      {...props}
      className={`rounded-[10px] px-4 py-2.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
    >
      {children}
    </button>
  );
}

export function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export function Notice({ tone, children }: { tone: "success" | "warn" | "error"; children: ReactNode }) {
  const styles = {
    success: "bg-accent/10 text-accent",
    warn: "bg-warn/10 text-warn",
    error: "bg-danger/10 text-danger",
  }[tone];

  return (
    <div role={tone === "error" ? "alert" : "status"} className={`break-words rounded-[10px] px-3.5 py-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}
