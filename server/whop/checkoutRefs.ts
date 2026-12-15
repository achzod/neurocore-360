/**
 * Références de retour Whop.
 *
 * Une checkout configuration Whop ne peut pas être modifiée après création et
 * son `redirect_url` est fixé avant qu'on connaisse son id `ch_…`. On génère
 * donc une référence opaque `wr_…` (non devinable), mise dans l'URL de retour
 * (à la place de `{CHECKOUT_SESSION_ID}` côté Stripe) et dans les métadonnées.
 * Cette table garde la correspondance ref -> ch_… -> commande (+ pay_… quand
 * le paiement est vu). Elle sert à toutes les offres : commandes `orders`
 * (Apex) comme achats hors `orders` (FormCheck, Guide Peptides).
 */
import { randomBytes } from "node:crypto";
import type { Queryable } from "./webhook";
import { findPaidWhopPaymentForCheckout, getWhopPayment, type WhopClientOptions } from "./client";

export interface WhopCheckoutRef {
  ref: string;
  checkoutId: string;
  planType: string;
  email: string;
  orderId: string | null;
  paymentId: string | null;
  createdAt: Date;
}

let ensured = false;

export async function ensureWhopCheckoutRefsTable(pool: Queryable): Promise<void> {
  if (ensured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS whop_checkout_refs (
      ref VARCHAR(64) PRIMARY KEY,
      checkout_id VARCHAR(255) NOT NULL UNIQUE,
      plan_type VARCHAR(40) NOT NULL,
      email VARCHAR(255) NOT NULL,
      order_id VARCHAR(255),
      payment_id VARCHAR(255),
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      paid_at TIMESTAMP
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_whop_checkout_refs_order ON whop_checkout_refs(order_id)`);
  ensured = true;
}

/** Réinitialise le cache « table créée » (tests). */
export function resetWhopCheckoutRefsTableCache(): void {
  ensured = false;
}

export function newWhopCheckoutRef(): string {
  return `wr_${randomBytes(18).toString("hex")}`;
}

export function isWhopCheckoutRef(value: unknown): value is string {
  return typeof value === "string" && /^wr_[a-f0-9]{36}$/.test(value);
}

function rowToRef(row: any): WhopCheckoutRef {
  return {
    ref: String(row.ref),
    checkoutId: String(row.checkout_id),
    planType: String(row.plan_type),
    email: String(row.email),
    orderId: row.order_id ? String(row.order_id) : null,
    paymentId: row.payment_id ? String(row.payment_id) : null,
    createdAt: new Date(row.created_at),
  };
}

export async function saveWhopCheckoutRef(
  pool: Queryable,
  input: { ref: string; checkoutId: string; planType: string; email: string; orderId?: string | null },
): Promise<void> {
  await ensureWhopCheckoutRefsTable(pool);
  await pool.query(
    `INSERT INTO whop_checkout_refs (ref, checkout_id, plan_type, email, order_id) VALUES ($1, $2, $3, $4, $5)`,
    [input.ref, input.checkoutId, input.planType, input.email, input.orderId || null],
  );
}

export async function getWhopCheckoutRef(pool: Queryable, ref: string): Promise<WhopCheckoutRef | null> {
  if (!isWhopCheckoutRef(ref)) return null;
  await ensureWhopCheckoutRefsTable(pool);
  const result = await pool.query(`SELECT * FROM whop_checkout_refs WHERE ref = $1`, [ref]);
  return result.rows[0] ? rowToRef(result.rows[0]) : null;
}

export async function getWhopCheckoutRefByCheckoutId(pool: Queryable, checkoutId: string): Promise<WhopCheckoutRef | null> {
  if (!checkoutId) return null;
  await ensureWhopCheckoutRefsTable(pool);
  const result = await pool.query(`SELECT * FROM whop_checkout_refs WHERE checkout_id = $1`, [checkoutId]);
  return result.rows[0] ? rowToRef(result.rows[0]) : null;
}

export async function markWhopCheckoutRefPaid(pool: Queryable, checkoutId: string, paymentId: string): Promise<void> {
  if (!checkoutId || !paymentId) return;
  await ensureWhopCheckoutRefsTable(pool);
  await pool.query(
    `UPDATE whop_checkout_refs SET payment_id = $2, paid_at = COALESCE(paid_at, NOW()) WHERE checkout_id = $1`,
    [checkoutId, paymentId],
  );
}

/**
 * Retrouve le paiement réglé d'un checkout pour la page de retour.
 * Ordre : id de paiement connu (webhook) -> recherche dans les paiements récents
 * du compte (filtrés sur checkout_configuration_id / metadata.ref / metadata.order_id).
 * Ne livre jamais rien : l'appelant applique la même livraison idempotente que le webhook.
 */
export async function resolvePaidWhopPayment(
  input: {
    checkoutId: string;
    knownPaymentId?: string | null;
    orderId?: string | null;
    ref?: string | null;
    since?: Date | string | null;
  },
  options: WhopClientOptions = {},
): Promise<any | null> {
  const belongs = (payment: any) => {
    if (!payment || payment.status !== "paid") return false;
    if (payment.checkout_configuration_id && payment.checkout_configuration_id === input.checkoutId) return true;
    const meta = payment.metadata || {};
    return Boolean((input.orderId && meta.order_id === input.orderId) || (input.ref && meta.ref === input.ref));
  };
  if (input.knownPaymentId && /^pay_[A-Za-z0-9]+$/.test(input.knownPaymentId)) {
    try {
      const payment = await getWhopPayment(input.knownPaymentId, options);
      if (belongs(payment)) return payment;
    } catch (error) {
      console.warn(`[Whop] lecture du paiement ${input.knownPaymentId} impossible:`, (error as Error)?.message || error);
    }
  }
  return findPaidWhopPaymentForCheckout(
    { checkoutId: input.checkoutId, orderId: input.orderId, ref: input.ref, since: input.since },
    options,
  );
}
