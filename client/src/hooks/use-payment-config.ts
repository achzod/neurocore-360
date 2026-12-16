import { useEffect, useState } from "react";

/**
 * Configuration de paiement publique exposée par le serveur (GET /api/config/payment).
 * Klarna n'existe que dans le checkout Stripe : quand PAYMENT_PROVIDER=whop, le
 * checkout Whop ne le propose pas, donc l'option est masquée et seule la carte reste.
 */
export type PaymentConfig = {
  provider: "stripe" | "whop";
  klarna: boolean;
};

let cached: PaymentConfig | null = null;
let pending: Promise<PaymentConfig | null> | null = null;

function loadPaymentConfig(): Promise<PaymentConfig | null> {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = fetch("/api/config/payment", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && (data.provider === "stripe" || data.provider === "whop")) {
          cached = { provider: data.provider, klarna: data.klarna === true };
          return cached;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/**
 * Klarna reste masqué tant que la config n'est pas connue (pas d'option Klarna
 * affichée puis retirée, pas d'état Klarna présélectionné en mode Whop).
 */
export function usePaymentConfig(): { klarnaAvailable: boolean; provider: PaymentConfig["provider"] | null } {
  const [config, setConfig] = useState<PaymentConfig | null>(cached);

  useEffect(() => {
    if (cached) return;
    let active = true;
    loadPaymentConfig().then((value) => {
      if (active && value) setConfig(value);
    });
    return () => {
      active = false;
    };
  }, []);

  return { klarnaAvailable: config?.klarna === true, provider: config?.provider ?? null };
}

/** Nom du prestataire affiché aux clients. Stripe par défaut (config inconnue ou provider=stripe). */
export function paymentProviderLabel(provider: PaymentConfig["provider"] | null | undefined): "Stripe" | "Whop" {
  return provider === "whop" ? "Whop" : "Stripe";
}

/** « Stripe » tant que la config n'est pas chargée, puis le prestataire actif. */
export function usePaymentProviderLabel(): "Stripe" | "Whop" {
  return paymentProviderLabel(usePaymentConfig().provider);
}
