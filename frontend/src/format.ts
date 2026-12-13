// Number formatting and the names used for the four arms everywhere.

export const pct = (v: number | null | undefined, digits = 0) =>
  v == null || Number.isNaN(v) ? "n/a" : `${(v * 100).toFixed(digits)}%`;

export const num = (v: number | null | undefined, digits = 1) =>
  v == null || Number.isNaN(v) ? "n/a" : v.toFixed(digits);

export const int = (v: number | null | undefined) =>
  v == null || Number.isNaN(v) ? "n/a" : Math.round(v).toLocaleString();

/** Probabilities in the compact ".72" style the design uses. */
export const f2 = (v: number | null | undefined) =>
  v == null || Number.isNaN(v) ? "–" : v.toFixed(2).replace(/^0\./, ".").replace(/^-0\./, "-.");

/** Large token counts as "38.4k". */
export const kilo = (v: number | null | undefined) =>
  v == null || Number.isNaN(v) ? "n/a" : v >= 10000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v).toLocaleString();

export const ARMS = ["A", "B", "C", "D"] as const;

export const ARM_NAMES: Record<string, string> = {
  A: "A · Plain model",
  B: "B · Extra thinking",
  C: "C · Acts in world",
  D: "D · Full",
};

export const ARM_SHORT: Record<string, string> = {
  A: "Plain",
  B: "+ more thinking",
  C: "Voyager-style",
  D: "Ours",
};

export const ARM_COLORS: Record<string, string> = {
  A: "var(--arm-a)",
  B: "var(--arm-b)",
  C: "var(--arm-c)",
  D: "var(--arm-d)",
};

export const FAMILY_NAMES: Record<string, string> = {
  fuse: "Fuse (depth 1)",
  heat: "Heat (depth 1)",
  build: "Build on (depth 2)",
  compose: "Compose (held-out)",
};

export const familyShort = (f: string) => (FAMILY_NAMES[f] ?? f).split(" (")[0];

export const when = (ts: number) => new Date(ts * 1000).toLocaleString();

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
