import crypto from "node:crypto";
import { cleanFirstName, cleanSourceTag } from "./sendpulseListSync";

/**
 * Webhook Webflow « Ecomm new order » (API V2) du site achzodcoaching.com.
 * Webflow appelle POST /api/webhooks/coaching-order?token=... à chaque commande.
 *
 * Seul effet autorisé : ajouter l'acheteur dans SendPulse « My emails »
 * (source webflow_achat_<offre>). Jamais de commande créée, jamais de mail,
 * jamais de paiement (décidé le 2026-12-09).
 */

/** Compare le jeton reçu au jeton attendu (WEBFLOW_ORDER_WEBHOOK_TOKEN), en temps constant. */
export function isValidWebflowOrderToken(provided: unknown, expected: unknown): boolean {
  const want = String(expected ?? "").trim();
  const got = String(provided ?? "").trim();
  if (!want || !got) return false;
  const a = crypto.createHash("sha256").update(got).digest();
  const b = crypto.createHash("sha256").update(want).digest();
  return crypto.timingSafeEqual(a, b) && got.length === want.length;
}

export interface WebflowOrderBuyer {
  email: string;
  firstName: string;
  offer: string;
  source: string;
  orderId: string;
}

/**
 * Lit la charge utile Webflow (v2 : { triggerType, payload: {...} } ; v1 : champs à plat).
 * Renvoie null si ce n'est pas une nouvelle commande exploitable.
 */
export function parseWebflowOrderBuyer(body: any): WebflowOrderBuyer | null {
  if (!body || typeof body !== "object") return null;
  const trigger = String(body.triggerType || "").trim();
  if (trigger && trigger !== "ecomm_new_order") return null;
  const order = body.payload && typeof body.payload === "object" ? body.payload : body;
  const status = String(order.status || "").toLowerCase();
  if (["refunded", "disputed", "dispute-lost"].includes(status)) return null;

  const customer = order.customerInfo || {};
  const email = String(customer.email || order.customerEmail || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return null;

  const fullName = cleanFirstName(customer.fullName || order.shippingAddress?.addressee || "");
  const firstName = fullName.split(/\s+/)[0] || "";

  const items: any[] = Array.isArray(order.purchasedItems) ? order.purchasedItems : [];
  const first = items[0] || {};
  const rawOffer = String(first.productSlug || first.productName || "commande");
  const offer = cleanSourceTag(rawOffer).replace(/^_+/, "") || "commande";

  return {
    email,
    firstName,
    offer,
    source: cleanSourceTag(`webflow_achat_${offer}`),
    orderId: String(order.orderId || "").slice(0, 40),
  };
}
