/**
 * Whop : configuration lue dans l'environnement.
 *
 * La bascule Stripe -> Whop est pilotée par PAYMENT_PROVIDER :
 *   - absent ou "stripe" (défaut) : rien ne change, tout passe par Stripe ;
 *   - "whop" : les nouveaux checkouts carte / paiement en plusieurs fois
 *     passent par Whop. Les routes Stripe (webhook, confirm-session) restent
 *     actives pour les paiements passés (remboursements, litiges).
 *
 * Doc : https://docs.whop.com/developer/payments/sell-a-product.md
 */

export const WHOP_DEFAULT_API_VERSION = "2026-12-14";

export type WhopEnvironment = "production" | "sandbox";

export interface WhopConfig {
  apiKey: string;
  accountId: string;
  webhookSecret: string;
  apiVersion: string;
  environment: WhopEnvironment;
  baseUrl: string;
  /** Types de moyens de paiement désactivés sur le checkout (PayPal reste sur son propre rail). */
  disabledPaymentMethods: string[];
  /** Types explicitement activés (ex. klarna, scalapay, splitit) ; vide = défauts Whop + financement approuvé. */
  enabledPaymentMethods: string[];
  /** Traitement TVA de la variante en ligne (null = réglage du compte Whop). Défaut inclusive : prix affichés TTC. */
  taxType: "inclusive" | "exclusive" | "unspecified" | null;
  /** Adaptive pricing Whop (prix converti dans la devise locale). Défaut false : prix et paiement en EUR. WHOP_ADAPTIVE_PRICING=true pour le rallumer. */
  adaptivePricing: boolean;
}

type Env = Record<string, string | undefined>;

function list(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined) return fallback;
  return value.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
}

export function isWhopPaymentProvider(env: Env = process.env): boolean {
  return String(env.PAYMENT_PROVIDER || "stripe").trim().toLowerCase() === "whop";
}

/**
 * Config de paiement exposée au front (GET /api/config/payment), sans secret.
 * Klarna n'est proposé que par le checkout Stripe : masqué quand Whop est actif.
 */
export function getPublicPaymentConfig(env: Env = process.env): { provider: "stripe" | "whop"; klarna: boolean } {
  const whop = isWhopPaymentProvider(env);
  return { provider: whop ? "whop" : "stripe", klarna: !whop };
}

function whopTaxType(value: string | undefined): WhopConfig["taxType"] {
  const v = String(value || "inclusive").trim().toLowerCase();
  if (v === "account" || v === "default") return null;
  return v === "exclusive" || v === "unspecified" ? v : "inclusive";
}

export function readWhopConfig(env: Env = process.env): WhopConfig {
  const environment: WhopEnvironment = String(env.WHOP_ENV || "production").trim().toLowerCase() === "sandbox"
    ? "sandbox"
    : "production";
  return {
    apiKey: String(env.WHOP_API_KEY || "").trim(),
    accountId: String(env.WHOP_COMPANY_ID || env.WHOP_ACCOUNT_ID || "").trim(),
    webhookSecret: String(env.WHOP_WEBHOOK_SECRET || "").trim(),
    apiVersion: String(env.WHOP_API_VERSION || env.WHOP_API_VERSION_DATE || WHOP_DEFAULT_API_VERSION).trim(),
    environment,
    baseUrl: environment === "sandbox" ? "https://sandbox-api.whop.com/api/v1" : "https://api.whop.com/api/v1",
    disabledPaymentMethods: list(env.WHOP_DISABLED_PAYMENT_METHODS, ["paypal", "paypal_express"]),
    enabledPaymentMethods: list(env.WHOP_ENABLED_PAYMENT_METHODS, []),
    // Sans cela, Whop ajoute la TVA par-dessus le prix (compte « exclusive » par défaut, vu en sandbox le 15/12/2026).
    taxType: whopTaxType(env.WHOP_TAX_TYPE),
    // Sans cela, Whop affiche p. ex. $10.84 « Converted from EUR » au lieu de 9,90 € selon le pays de l'acheteur.
    adaptivePricing: ["1", "true", "yes", "on"].includes(String(env.WHOP_ADAPTIVE_PRICING || "").trim().toLowerCase()),
  };
}

/** Produit Whop facultatif auquel rattacher la variante en ligne (ex. WHOP_PRODUCT_ID_PEPTIDES_ENGINE, sinon WHOP_PRODUCT_ID). */
export function whopProductIdFor(offerKey: string, env: Env = process.env): string | null {
  const key = `WHOP_PRODUCT_ID_${String(offerKey || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  const value = String(env[key] || env.WHOP_PRODUCT_ID || "").trim();
  return /^prod_[A-Za-z0-9]+$/.test(value) ? value : null;
}

export function missingWhopConfig(env: Env = process.env): string[] {
  const config = readWhopConfig(env);
  const missing: string[] = [];
  if (!config.apiKey) missing.push("WHOP_API_KEY");
  if (!config.accountId) missing.push("WHOP_COMPANY_ID");
  if (!config.webhookSecret) missing.push("WHOP_WEBHOOK_SECRET");
  return missing;
}
