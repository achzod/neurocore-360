import { usePaymentProviderLabel } from "@/hooks/use-payment-config";

/**
 * Nom du prestataire de paiement actif (GET /api/config/payment) pour les mentions
 * « Paiement sécurisé par … ». Affiche « Stripe » tant que la config n'est pas chargée.
 */
export function PaymentProviderName() {
  return <>{usePaymentProviderLabel()}</>;
}
