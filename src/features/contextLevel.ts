export const contextLevel = (used: number, pct: number | null = null) =>
  used >= 250_000 || (pct ?? 0) >= 75 ? "handoff" : used >= 150_000 || (pct ?? 0) >= 60 ? "long" : "ok";
