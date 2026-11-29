import { GUIDE_PEPTIDES_AMOUNT_CENTS, GUIDE_PEPTIDES_PLAN_TYPE } from "./config";

export type GuidePromoValidation = { valid: boolean; discount: number; error?: string };
export type GuidePromoQuote = { code: string | null; discountPercent: number; amountCents: number };

export class GuidePromoError extends Error {}

/** Revalidation serveur à chaque checkout. Jamais de repli silencieux au plein tarif. */
export async function quoteGuidePeptidesPromotion(
  rawCode: unknown,
  validate: (code: string, product: string) => Promise<GuidePromoValidation>,
): Promise<GuidePromoQuote> {
  if (rawCode == null || rawCode === "") return { code: null, discountPercent: 0, amountCents: GUIDE_PEPTIDES_AMOUNT_CENTS };
  if (typeof rawCode !== "string" || rawCode.length > 64) throw new GuidePromoError("Code promo invalide.");
  const code = rawCode.trim().toUpperCase();
  if (!code) return { code: null, discountPercent: 0, amountCents: GUIDE_PEPTIDES_AMOUNT_CENTS };
  const result = await validate(code, GUIDE_PEPTIDES_PLAN_TYPE);
  if (!result.valid) throw new GuidePromoError(result.error || "Ce code promo ne s’applique pas au guide.");
  const discountPercent = result.discount;
  if (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent >= 100) {
    throw new GuidePromoError("Ce code promo ne s’applique pas au guide.");
  }
  const amountCents = Math.round(GUIDE_PEPTIDES_AMOUNT_CENTS * (100 - discountPercent) / 100);
  if (amountCents < 1) throw new GuidePromoError("Ce code promo ne s’applique pas au guide.");
  return { code, discountPercent, amountCents };
}

/** Les anciennes sessions sans promotion conservent le contrôle à 99 EUR. */
export function expectedGuidePeptidesAmount(metadata?: Record<string, string> | null): number {
  if (!metadata?.promoCode) return GUIDE_PEPTIDES_AMOUNT_CENTS;
  const discount = Number(metadata.discountPercent);
  const expected = Math.round(GUIDE_PEPTIDES_AMOUNT_CENTS * (100 - discount) / 100);
  return Number.isFinite(discount) && discount > 0 && discount < 100 && expected >= 1
    && String(expected) === metadata.expectedAmountCents ? expected : GUIDE_PEPTIDES_AMOUNT_CENTS;
}
