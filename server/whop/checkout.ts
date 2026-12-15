/**
 * Création d'un checkout Whop pour une commande Apex (ou un achat FormCheck /
 * Guide Peptides) au montant calculé par le serveur, remise comprise.
 *
 * POST /checkout_configurations avec une variante en ligne (`variant`) :
 * https://docs.whop.com/developer/payments/sell-a-product.md
 *
 * Le `redirect_url` reprend les pages de retour existantes : le jeton
 * `{CHECKOUT_SESSION_ID}` (format Stripe) y est remplacé par la référence
 * opaque `wr_…`, que les routes de confirmation reconnaissent.
 */
import {
  createWhopCheckoutConfiguration,
  deleteWhopCheckoutConfiguration,
  type WhopClientOptions,
} from "./client";
import { newWhopCheckoutRef, saveWhopCheckoutRef } from "./checkoutRefs";
import type { Queryable } from "./webhook";

export const CHECKOUT_SESSION_PLACEHOLDER = "{CHECKOUT_SESSION_ID}";

export interface StartWhopCheckoutInput {
  planType: string;
  email: string;
  /** Libellé visible sur la page Whop (80 caractères max). */
  title: string;
  description?: string | null;
  amountCents: number;
  /** Clé pour WHOP_PRODUCT_ID_<CLÉ> (sinon WHOP_PRODUCT_ID). */
  offerKey: string;
  /** URL de retour ; `{CHECKOUT_SESSION_ID}` est remplacé par la référence wr_…. */
  redirectUrlTemplate: string;
  orderId?: string | null;
  metadata?: Record<string, string | number | boolean | null | undefined>;
}

export interface StartedWhopCheckout {
  ref: string;
  checkoutId: string;
  url: string;
}

export function buildWhopRedirectUrl(template: string, ref: string): string {
  if (template.includes(CHECKOUT_SESSION_PLACEHOLDER)) {
    return template.split(CHECKOUT_SESSION_PLACEHOLDER).join(encodeURIComponent(ref));
  }
  const url = new URL(template);
  url.searchParams.set("session_id", ref);
  return url.toString();
}

export async function startWhopCheckout(
  pool: Queryable,
  input: StartWhopCheckoutInput,
  options: WhopClientOptions = {},
): Promise<StartedWhopCheckout> {
  const ref = newWhopCheckoutRef();
  const created = await createWhopCheckoutConfiguration(
    {
      title: input.title,
      description: input.description,
      amountCents: input.amountCents,
      offerKey: input.offerKey,
      redirectUrl: buildWhopRedirectUrl(input.redirectUrlTemplate, ref),
      metadata: {
        ...(input.metadata || {}),
        planType: input.planType,
        email: input.email,
        ref,
        ...(input.orderId ? { order_id: input.orderId } : {}),
      },
    },
    options,
  );
  try {
    await saveWhopCheckoutRef(pool, {
      ref,
      checkoutId: created.id,
      planType: input.planType,
      email: input.email,
      orderId: input.orderId || null,
    });
  } catch (error) {
    // Sans la correspondance ref -> checkout, la page de retour ne peut rien confirmer :
    // on retire le checkout plutôt que de laisser payer quelque chose qu'on ne sait pas relier.
    await deleteWhopCheckoutConfiguration(created.id, options).catch(() => undefined);
    throw error;
  }
  return { ref, checkoutId: created.id, url: String(created.purchase_url) };
}
