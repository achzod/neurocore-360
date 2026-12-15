/**
 * Client REST Whop minimal (API « Current », version datée par Api-Version-Date).
 *
 * Endpoints utilisés (spec https://api.whop.com/api/v1/openapi.json, version 2026-12-14) :
 *   POST   /checkout_configurations          (variante en ligne au prix calculé par le serveur)
 *   GET    /checkout_configurations/{id}
 *   DELETE /checkout_configurations/{id}
 *   PATCH  /variants/{id}                    (adaptive_pricing_enabled: false, prix en EUR sans conversion)
 *   GET    /payments/{id}
 *   GET    /payments                          (recherche du paiement d'un checkout au retour)
 *   POST   /payments/{id}/refund              (montant en unités majeures, ex. 49.5)
 *
 * Pas de dépendance au SDK : fetch natif (Node >= 18), pour ne pas toucher au lockfile.
 */
import { readWhopConfig, whopProductIdFor, type WhopConfig } from "./config";

export class WhopApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
    this.name = "WhopApiError";
  }
}

export type WhopFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface WhopClientOptions {
  config?: WhopConfig;
  fetchImpl?: WhopFetch;
  timeoutMs?: number;
}

function resolveFetch(options?: WhopClientOptions): WhopFetch {
  if (options?.fetchImpl) return options.fetchImpl;
  return (url, init) => fetch(url, init as RequestInit) as any;
}

export async function whopRequest<T = any>(
  method: "GET" | "POST" | "DELETE" | "PATCH",
  path: string,
  options: WhopClientOptions & { body?: unknown; query?: Record<string, string | number | boolean | undefined | null> } = {},
): Promise<T> {
  const config = options.config || readWhopConfig();
  if (!config.apiKey) throw new WhopApiError("WHOP_API_KEY manquante", 0, null);
  const url = new URL(`${config.baseUrl}${path}`);
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    "Api-Version-Date": config.apiVersion,
    Accept: "application/json",
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const doFetch = resolveFetch(options);
  const timeoutMs = options.timeoutMs ?? 15_000;
  let timer: NodeJS.Timeout | undefined;
  const response = await Promise.race([
    doFetch(url.toString(), { method, headers, body }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new WhopApiError(`Whop ${method} ${path} : délai dépassé`, 0, null)), timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
  const text = await response.text();
  let parsed: any = null;
  if (text) {
    try { parsed = JSON.parse(text); } catch { parsed = text; }
  }
  if (!response.ok) {
    const message = typeof parsed === "object" && parsed
      ? String(parsed?.error?.message || parsed?.message || parsed?.error || `HTTP ${response.status}`)
      : `HTTP ${response.status}`;
    throw new WhopApiError(`Whop ${method} ${path} : ${message}`, response.status, parsed);
  }
  return parsed as T;
}

// ---------------------------------------------------------------------------
// Montants
// ---------------------------------------------------------------------------

/** Lit un montant Whop (nombre, chaîne « 10.00 » ou objet Money { amount }) en centimes. */
export function whopAmountToCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const raw = typeof value === "object" ? (value as any).amount : value;
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** Devise d'un montant Money, en minuscules (ou la devise par défaut fournie). */
export function whopAmountCurrency(value: unknown, fallback: string | null | undefined): string {
  const currency = value && typeof value === "object" ? (value as any).currency : null;
  return String(currency || fallback || "").toLowerCase();
}

export function centsToWhopAmount(cents: number): number {
  return Math.round(cents) / 100;
}

// ---------------------------------------------------------------------------
// Checkout configurations
// ---------------------------------------------------------------------------

export interface CreateWhopCheckoutInput {
  /** Libellé visible par l'acheteur (80 caractères max côté Whop). */
  title: string;
  description?: string | null;
  /** Montant final à encaisser, remise comprise, en centimes EUR. */
  amountCents: number;
  /** Clé d'offre pour WHOP_PRODUCT_ID_<CLÉ> (facultatif). */
  offerKey: string;
  metadata: Record<string, string | number | boolean | null | undefined>;
  redirectUrl: string;
  currency?: string;
}

export interface WhopCheckoutConfiguration {
  id: string;
  purchase_url: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string;
  redirect_url?: string | null;
  variant?: { id?: string; currency?: string; adaptive_pricing_enabled?: boolean } | null;
}

/** Whop limite les valeurs de métadonnées : on garde des chaînes courtes. */
export function sanitizeWhopMetadata(metadata: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(metadata || {})) {
    if (value === undefined || value === null || value === "") continue;
    out[key.slice(0, 40)] = String(value).slice(0, 500);
  }
  return out;
}

export function buildWhopCheckoutBody(input: CreateWhopCheckoutInput, config: WhopConfig = readWhopConfig()) {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 100) {
    // Whop : « A paid variant charges at least 1.00 ».
    throw new WhopApiError(`Montant Whop invalide (${input.amountCents} centimes, minimum 100)`, 0, null);
  }
  const productId = whopProductIdFor(input.offerKey);
  const paymentMethodConfiguration: Record<string, unknown> = {
    include_platform_defaults: true,
    disabled: config.disabledPaymentMethods,
    // Whop exige un tableau `enabled` (vide = défauts plateforme + financement approuvé), vu en sandbox le 15/12/2026.
    enabled: config.enabledPaymentMethods,
  };
  return {
    account_id: config.accountId,
    mode: "payment",
    variant: {
      ...(productId ? { product_id: productId } : {}),
      billing_type: "one_time",
      initial_price: centsToWhopAmount(input.amountCents),
      currency: (input.currency || "eur").toLowerCase(),
      title: String(input.title || "Commande").slice(0, 80),
      ...(input.description ? { description: String(input.description).slice(0, 1000) } : {}),
      visibility: "hidden",
      unlimited_stock: true,
      ...(config.taxType ? { override_tax_type: config.taxType } : {}),
    },
    metadata: sanitizeWhopMetadata(input.metadata),
    redirect_url: input.redirectUrl,
    payment_method_configuration: paymentMethodConfiguration,
  };
}

export async function createWhopCheckoutConfiguration(
  input: CreateWhopCheckoutInput,
  options: WhopClientOptions = {},
): Promise<WhopCheckoutConfiguration> {
  const config = options.config || readWhopConfig();
  if (!config.accountId) throw new WhopApiError("WHOP_COMPANY_ID manquant", 0, null);
  const created = await whopRequest<WhopCheckoutConfiguration>("POST", "/checkout_configurations", {
    ...options,
    config,
    body: buildWhopCheckoutBody(input, config),
  });
  if (!created?.id || !created.purchase_url) {
    throw new WhopApiError("Réponse Whop sans id ou purchase_url", 0, created);
  }
  await ensureEurOnlyVariant(created, { ...options, config });
  return created;
}

/**
 * POST /checkout_configurations n'accepte pas `adaptive_pricing_enabled` dans la variante en ligne
 * (spec 2026-12-14) et Whop la crée avec `true`. On la coupe par PATCH /variants/{id}
 * (permission plan:update). Vérifié en prod le 15/12/2026 : la config renvoie ensuite `false`.
 * Échec = journalisé, le checkout reste utilisable (l'acheteur peut choisir « Pay in EUR »).
 */
export async function ensureEurOnlyVariant(
  created: WhopCheckoutConfiguration,
  options: WhopClientOptions = {},
): Promise<WhopCheckoutConfiguration> {
  const config = options.config || readWhopConfig();
  const variant = created?.variant;
  if (config.adaptivePricing || !variant?.id || variant.adaptive_pricing_enabled === false) return created;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const updated = await whopRequest<any>("PATCH", `/variants/${encodeURIComponent(variant.id)}`, {
        ...options,
        config,
        body: { adaptive_pricing_enabled: false },
      });
      variant.adaptive_pricing_enabled = typeof updated?.adaptive_pricing_enabled === "boolean" ? updated.adaptive_pricing_enabled : false;
      return created;
    } catch (error: any) {
      console.error(`[Whop] adaptive pricing non coupé (variante ${variant.id}, essai ${attempt}) :`, error?.message || error);
    }
  }
  return created;
}

export async function getWhopCheckoutConfiguration(id: string, options: WhopClientOptions = {}): Promise<WhopCheckoutConfiguration> {
  return whopRequest("GET", `/checkout_configurations/${encodeURIComponent(id)}`, options);
}

export async function deleteWhopCheckoutConfiguration(id: string, options: WhopClientOptions = {}): Promise<void> {
  await whopRequest("DELETE", `/checkout_configurations/${encodeURIComponent(id)}`, options);
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export async function getWhopPayment(id: string, options: WhopClientOptions = {}): Promise<any> {
  return whopRequest("GET", `/payments/${encodeURIComponent(id)}`, options);
}

/**
 * Cherche le paiement réglé d'une checkout configuration. La liste des paiements
 * ne filtre pas par checkout : on lit les paiements récents du compte et on
 * compare `checkout_configuration_id` (ou metadata.order_id / metadata.ref).
 */
export async function findPaidWhopPaymentForCheckout(
  match: { checkoutId?: string | null; orderId?: string | null; ref?: string | null; since?: Date | string | null },
  options: WhopClientOptions = {},
): Promise<any | null> {
  const config = options.config || readWhopConfig();
  const since = match.since ? new Date(new Date(match.since).getTime() - 5 * 60_000) : null;
  let after: string | undefined;
  for (let page = 0; page < 3; page += 1) {
    const result = await whopRequest<{ data?: any[]; page_info?: { end_cursor?: string | null; has_next_page?: boolean } }>(
      "GET",
      "/payments",
      {
        ...options,
        config,
        query: {
          account_id: config.accountId,
          status: "paid",
          created_after: since ? since.toISOString() : undefined,
          direction: "desc",
          first: 50,
          after,
        },
      },
    );
    for (const payment of result?.data || []) {
      const meta = (payment?.metadata || {}) as Record<string, unknown>;
      const sameCheckout = match.checkoutId && payment?.checkout_configuration_id === match.checkoutId;
      const sameOrder = match.orderId && String(meta.order_id || "") === match.orderId;
      const sameRef = match.ref && String(meta.ref || "") === match.ref;
      if ((sameCheckout || sameOrder || sameRef) && payment?.status === "paid") return payment;
    }
    if (!result?.page_info?.has_next_page || !result.page_info.end_cursor) break;
    after = result.page_info.end_cursor;
  }
  return null;
}

/** Remboursement total (sans montant) ou partiel (centimes EUR). Renvoie le paiement mis à jour. */
export async function refundWhopPayment(
  paymentId: string,
  input: { amountCents?: number | null; metadata?: Record<string, string> } = {},
  options: WhopClientOptions = {},
): Promise<any> {
  const body: Record<string, unknown> = {};
  if (input.amountCents && input.amountCents > 0) body.partial_amount = centsToWhopAmount(input.amountCents);
  if (input.metadata) body.metadata = input.metadata;
  return whopRequest("POST", `/payments/${encodeURIComponent(paymentId)}/refund`, { ...options, body });
}
