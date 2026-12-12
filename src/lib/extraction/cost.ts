/**
 * Cost estimates from token counts and the prices in an extractor profile.
 * Decimal arithmetic only. An estimate, not an invoice: cached input tokens
 * are priced as normal input.
 */
import Decimal from "decimal.js";
import type { Pricing } from "@/lib/config/settings";

export interface CostEstimate {
  amount: string;
  currency: string;
}

export function estimateCost(
  pricing: Pricing,
  usage: { tokensIn: number; tokensOut: number; pages: number },
): CostEstimate | null {
  const { inputPerMillionTokens, outputPerMillionTokens, perPage } = pricing;
  if (!inputPerMillionTokens && !outputPerMillionTokens && !perPage) return null;

  const million = new Decimal(1_000_000);
  let total = new Decimal(0);
  if (inputPerMillionTokens) total = total.plus(new Decimal(inputPerMillionTokens).times(usage.tokensIn).dividedBy(million));
  if (outputPerMillionTokens) {
    total = total.plus(new Decimal(outputPerMillionTokens).times(usage.tokensOut).dividedBy(million));
  }
  if (perPage) total = total.plus(new Decimal(perPage).times(usage.pages));
  return { amount: total.toDecimalPlaces(6).toFixed(6), currency: pricing.currency };
}
