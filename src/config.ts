/**
 * Publisher configuration types and the one rule that combines them.
 * The schema and its validation live in config-schema.ts.
 */
export type { PublisherConfig, TierRule, SourceConfig, EntitlementConfig } from "./config-schema.js";
import type { PublisherConfig, TierRule } from "./config-schema.js";

const ORDER = { none: 0, excerpt: 1, full: 2 } as const;

/** The rule that actually applies to a tier once the license ceiling is taken into account. */
export function effectiveRule(cfg: PublisherConfig, tier: "anonymous" | "subscriber"): TierRule {
  const rule = cfg.access[tier];
  const cap = cfg.access.licenseCap;
  if (!cap) return rule;
  return {
    body: ORDER[rule.body] <= ORDER[cap.body] ? rule.body : cap.body,
    maxWords: Math.min(rule.maxWords, cap.maxWords),
    maxQuoteWords: Math.min(rule.maxQuoteWords, cap.maxQuoteWords),
  };
}
