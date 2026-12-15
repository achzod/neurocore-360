/**
 * Page de retour Whop : référence wr_… -> paiement Whop vérifié par l'API ->
 * « session » au format de la livraison existante (voir checkoutSession.ts).
 *
 * Whop ne documente pas d'ajout de l'id de paiement au redirect_url d'un lien
 * hébergé : on ne se fie qu'à notre référence et à l'API Whop. Le webhook
 * reste la source de vérité ; la page de retour applique seulement la même
 * livraison idempotente quand elle arrive la première.
 */
import type { WhopClientOptions } from "./client";
import { getWhopCheckoutRef, markWhopCheckoutRefPaid, resolvePaidWhopPayment, type WhopCheckoutRef } from "./checkoutRefs";
import { whopPaymentToCheckoutSession, type WhopCheckoutSessionLike } from "./checkoutSession";
import type { Queryable } from "./webhook";

export type WhopReturnResolution =
  | { kind: "unknown_ref" }
  | { kind: "pending"; ref: WhopCheckoutRef }
  | { kind: "paid"; ref: WhopCheckoutRef; session: WhopCheckoutSessionLike; payment: any };

export async function resolveWhopReturnSession(
  pool: Queryable,
  refValue: string,
  options: WhopClientOptions = {},
): Promise<WhopReturnResolution> {
  const ref = await getWhopCheckoutRef(pool, refValue);
  if (!ref) return { kind: "unknown_ref" };
  const payment = await resolvePaidWhopPayment(
    {
      checkoutId: ref.checkoutId,
      knownPaymentId: ref.paymentId,
      orderId: ref.orderId,
      ref: ref.ref,
      since: ref.createdAt,
    },
    options,
  );
  if (!payment) return { kind: "pending", ref };
  await markWhopCheckoutRefPaid(pool, ref.checkoutId, String(payment.id)).catch(() => undefined);
  const session = whopPaymentToCheckoutSession(payment, {
    checkoutId: ref.checkoutId,
    // Les métadonnées posées à la création font foi (email du questionnaire, planType).
    metadata: { planType: ref.planType, email: ref.email, ref: ref.ref, ...(ref.orderId ? { order_id: ref.orderId } : {}) },
  });
  return { kind: "paid", ref, session, payment };
}
