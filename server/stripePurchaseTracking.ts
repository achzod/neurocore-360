import type Stripe from "stripe";

export type VerifiedStripePurchase = {
  transactionId: string;
  itemId: string;
  itemName: string;
  value: number;
  currency: string;
  /** Absent = Stripe (historique). "whop" : transactionId est l'id de paiement `pay_…`. */
  provider?: "stripe" | "whop";
};

export function isStripeCheckoutPaid(session: Pick<Stripe.Checkout.Session, "payment_status">): boolean {
  return session.payment_status === "paid";
}

// Only the provider's paid state and charged total may produce a purchase conversion.
// Whop payments arrive through the adapter in server/whop/checkoutSession.ts
// (`__provider: "whop"`, `whop_payment_id: "pay_…"`).
export function buildVerifiedStripePurchase(
  session: Pick<Stripe.Checkout.Session, "id" | "payment_status" | "amount_total" | "currency">,
  itemId: string,
  itemName: string,
): VerifiedStripePurchase | null {
  const whop = (session as any)?.__provider === "whop";
  const transactionId = whop ? String((session as any).whop_payment_id || "") : session.id;
  const validId = whop ? transactionId.startsWith("pay_") : transactionId.startsWith("cs_");
  if (!isStripeCheckoutPaid(session) || !validId ||
      !Number.isSafeInteger(session.amount_total) || (session.amount_total ?? 0) <= 0 ||
      !session.currency || !itemId || !itemName) return null;

  return {
    transactionId,
    itemId,
    itemName,
    value: session.amount_total! / 100,
    currency: session.currency.toUpperCase(),
    ...(whop ? { provider: "whop" as const } : {}),
  };
}
