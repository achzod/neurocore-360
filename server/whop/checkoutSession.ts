/**
 * Adaptateur paiement Whop -> « session de checkout » au format attendu par la
 * livraison existante (écrite pour Stripe Checkout).
 *
 * Pourquoi : la livraison Apex (commande payée, emails, crédits, rapports,
 * FormCheck, Guide Peptides, SendPulse, Meta CAPI) est un seul bloc de code
 * partagé. Plutôt que de le dupliquer, on présente un paiement Whop sous la
 * même forme qu'une session Stripe :
 *
 *   session.id             = id de la checkout configuration Whop (`ch_…`), stocké
 *                            sur la commande dans orders.provider_checkout_id
 *   session.payment_intent = id du paiement Whop (`pay_…`)
 *   session.amount_total   = total encaissé en centimes EUR
 *   session.metadata       = métadonnées posées à la création du checkout
 *   session.__provider     = "whop"
 *
 * L'email de référence est celui que NOTRE serveur a mis dans les métadonnées
 * (questionnaire / formulaire), pas celui saisi sur la page Whop, qui peut
 * différer : les comptes, rapports et crédits sont rattachés à cet email.
 */
import { whopAmountCurrency, whopAmountToCents } from "./client";

export type CheckoutProvider = "stripe" | "whop";

export interface WhopCheckoutSessionLike {
  __provider: "whop";
  id: string;
  object: "whop.payment";
  payment_status: "paid" | "unpaid";
  status: "complete" | "open";
  amount_total: number | null;
  currency: string;
  metadata: Record<string, string>;
  customer_email: string | null;
  customer_details: { email: string | null; name: string | null; phone: string | null };
  payment_intent: string;
  customer: string | null;
  success_url: string | null;
  created: number | null;
  whop_payment_id: string;
  whop_customer_email: string | null;
  whop_amount_candidates_cents: number[];
  whop_payment_method_type: string | null;
}

export function checkoutProviderOf(session: any): CheckoutProvider {
  return session?.__provider === "whop" ? "whop" : "stripe";
}

export function isWhopCheckoutSession(session: any): session is WhopCheckoutSessionLike {
  return checkoutProviderOf(session) === "whop";
}

function stringMetadata(metadata: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!metadata || typeof metadata !== "object") return out;
  for (const [key, value] of Object.entries(metadata as Record<string, unknown>)) {
    if (value === undefined || value === null) continue;
    out[key] = typeof value === "string" ? value : String(value);
  }
  return out;
}

/** Montants EUR candidats (total, sous-total, total présenté), dédoublonnés. */
export function whopEurAmountCandidates(payment: any): number[] {
  const candidates: number[] = [];
  const push = (value: unknown, fallbackCurrency: string | null | undefined) => {
    const cents = whopAmountToCents(value);
    if (cents === null) return;
    if (whopAmountCurrency(value, fallbackCurrency) !== "eur") return;
    if (!candidates.includes(cents)) candidates.push(cents);
  };
  push(payment?.total, payment?.currency);
  push(payment?.subtotal, payment?.currency);
  push(payment?.presentment_total, null);
  push(payment?.amount_charged, payment?.currency);
  return candidates;
}

export function whopPaymentToCheckoutSession(
  payment: any,
  options: { metadata?: Record<string, unknown> | null; checkoutId?: string | null } = {},
): WhopCheckoutSessionLike {
  const metadata = { ...stringMetadata(payment?.metadata), ...stringMetadata(options.metadata) };
  const checkoutId = String(
    options.checkoutId || payment?.checkout_configuration_id || metadata.checkout_id || payment?.id || "",
  );
  const candidates = whopEurAmountCandidates(payment);
  const whopEmail = String(payment?.customer_email || payment?.user?.email || "").trim().toLowerCase() || null;
  const referenceEmail = String(metadata.email || "").trim().toLowerCase() || whopEmail;
  const name = String(payment?.user?.name || payment?.billing_address?.name || "").trim() || null;
  const paidAt = Date.parse(String(payment?.paid_at || payment?.created_at || ""));
  const currency = candidates.length ? "eur" : String(payment?.currency || "").toLowerCase();
  const fallbackAmount = whopAmountToCents(payment?.total);
  const paymentMethodType = payment?.payment_method_type ?? null;
  return {
    __provider: "whop",
    id: checkoutId,
    object: "whop.payment",
    payment_status: payment?.status === "paid" ? "paid" : "unpaid",
    status: payment?.status === "paid" ? "complete" : "open",
    amount_total: candidates[0] ?? fallbackAmount,
    currency,
    metadata,
    customer_email: referenceEmail,
    customer_details: { email: referenceEmail, name, phone: payment?.customer_phone || null },
    payment_intent: String(payment?.id || ""),
    customer: payment?.user?.id || null,
    success_url: null,
    created: Number.isFinite(paidAt) ? Math.floor(paidAt / 1000) : null,
    whop_payment_id: String(payment?.id || ""),
    whop_customer_email: whopEmail,
    whop_amount_candidates_cents: candidates,
    whop_payment_method_type: typeof paymentMethodType === "string" ? paymentMethodType : null,
  };
}

/**
 * Montant observé à comparer au montant attendu. Whop peut exposer le total
 * (après taxe ajoutée) et le sous-total : on retient celui qui correspond à la
 * commande, sinon le premier, pour que l'écart soit signalé.
 */
export function checkoutSessionAmountMatches(session: any, expectedCents: number): boolean {
  if (isWhopCheckoutSession(session)) {
    return session.whop_amount_candidates_cents.includes(Number(expectedCents));
  }
  const amount = Number(session?.amount_total);
  return Number.isInteger(amount) && amount === Number(expectedCents);
}

/** Libellé lisible du canal de paiement pour les emails admin. */
export function checkoutChannelLabel(session: any): string {
  if (!isWhopCheckoutSession(session)) return "Stripe";
  return session.whop_payment_method_type ? `Whop (${session.whop_payment_method_type})` : "Whop";
}
