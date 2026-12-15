/**
 * Aiguillage des événements webhook Whop vers les traitements Apex.
 *
 * Événements gérés (https://docs.whop.com/developer/guides/webhooks.md,
 * https://docs.whop.com/developer/guides/refunds-and-disputes.md) :
 *   payment.succeeded                -> même livraison que checkout.session.completed côté Stripe
 *   payment.failed / payment.canceled -> journalisé (la commande reste pending, nettoyée à 24 h)
 *   refund.created / refund.updated  -> commande remboursée (totale ou partielle)
 *   dispute.created / dispute.updated -> commande signalée en litige, alerte admin
 * Tout autre type est accepté et ignoré.
 */
import { whopAmountToCents } from "./client";
import type { WhopWebhookEvent } from "./webhook";

export interface WhopEventHandlers {
  onPaymentSucceeded(payment: any, event: WhopWebhookEvent): Promise<void>;
  onPaymentFailed?(payment: any, event: WhopWebhookEvent): Promise<void>;
  onRefund(refund: WhopRefundInfo, event: WhopWebhookEvent): Promise<void>;
  onDispute(dispute: WhopDisputeInfo, event: WhopWebhookEvent): Promise<void>;
}

export interface WhopRefundInfo {
  refundId: string;
  paymentId: string;
  status: string;
  amountCents: number | null;
  currency: string;
  paymentMetadata: Record<string, unknown>;
}

export interface WhopDisputeInfo {
  disputeId: string;
  paymentId: string;
  status: string;
  reason: string | null;
  amountCents: number | null;
  currency: string;
  evidenceDueAt: string | null;
}

export const HANDLED_WHOP_EVENTS = [
  "payment.succeeded",
  "payment.failed",
  "payment.canceled",
  "refund.created",
  "refund.updated",
  "dispute.created",
  "dispute.updated",
] as const;

/** Montant Whop (nombre en unités majeures, chaîne, ou objet Money) en centimes. */
function cents(value: unknown): number | null {
  return whopAmountToCents(value);
}

export function readWhopRefund(data: any): WhopRefundInfo {
  const payment = data?.payment && typeof data.payment === "object" ? data.payment : null;
  return {
    refundId: String(data?.id || ""),
    paymentId: String(data?.payment_id || payment?.id || ""),
    status: String(data?.status || ""),
    amountCents: cents(data?.amount),
    currency: String((data?.amount && typeof data.amount === "object" ? data.amount.currency : data?.currency) || payment?.currency || "").toLowerCase(),
    paymentMetadata: (payment?.metadata && typeof payment.metadata === "object") ? payment.metadata : {},
  };
}

export function readWhopDispute(data: any): WhopDisputeInfo {
  const payment = data?.payment && typeof data.payment === "object" ? data.payment : null;
  return {
    disputeId: String(data?.id || ""),
    paymentId: String(data?.payment_id || payment?.id || ""),
    status: String(data?.status || ""),
    reason: data?.reason ? String(data.reason) : null,
    amountCents: cents(data?.amount),
    currency: String(data?.currency || "").toLowerCase(),
    evidenceDueAt: data?.evidence_due_at ? String(data.evidence_due_at) : null,
  };
}

/** Litige perdu ou concédé : l'argent est reparti. */
export function isLostDisputeStatus(status: string): boolean {
  return status === "lost";
}

export async function dispatchWhopEvent(event: WhopWebhookEvent, handlers: WhopEventHandlers): Promise<"handled" | "ignored"> {
  switch (event.type) {
    case "payment.succeeded":
      if (event.data?.status && event.data.status !== "paid") {
        console.warn(`[WhopWebhook] payment.succeeded ${event.data?.id} au statut ${event.data.status} : ignoré`);
        return "ignored";
      }
      await handlers.onPaymentSucceeded(event.data, event);
      return "handled";
    case "payment.failed":
    case "payment.canceled":
      if (handlers.onPaymentFailed) await handlers.onPaymentFailed(event.data, event);
      return "handled";
    case "refund.created":
    case "refund.updated":
      await handlers.onRefund(readWhopRefund(event.data), event);
      return "handled";
    case "dispute.created":
    case "dispute.updated":
      await handlers.onDispute(readWhopDispute(event.data), event);
      return "handled";
    default:
      return "ignored";
  }
}
