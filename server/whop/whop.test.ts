import assert from "node:assert/strict";
import { test } from "node:test";
import { readWhopConfig, isWhopPaymentProvider, missingWhopConfig, getPublicPaymentConfig } from "./config";
import { buildWhopCheckoutBody, ensureEurOnlyVariant, whopAmountToCents, type WhopFetch } from "./client";
import { buildWhopRedirectUrl, startWhopCheckout } from "./checkout";
import { isWhopCheckoutRef, resetWhopCheckoutRefsTableCache } from "./checkoutRefs";
import { checkoutChannelLabel, checkoutSessionAmountMatches, whopPaymentToCheckoutSession } from "./checkoutSession";
import { dispatchWhopEvent, readWhopDispute, readWhopRefund } from "./events";
import { claimWebhookEvent, computeWhopSignature, verifyWhopWebhook, WhopWebhookVerificationError, type Queryable } from "./webhook";
import { buildVerifiedStripePurchase, isStripeCheckoutPaid } from "../stripePurchaseTracking";

const ENV = {
  PAYMENT_PROVIDER: "whop",
  WHOP_API_KEY: "apik_test",
  WHOP_COMPANY_ID: "biz_quhZVVIF5yqbAp",
  WHOP_WEBHOOK_SECRET: "ws_secret",
  WHOP_API_VERSION: "2026-12-14",
};

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test("Stripe stays the default provider; Whop only with PAYMENT_PROVIDER=whop", () => {
  assert.equal(isWhopPaymentProvider({}), false);
  assert.equal(isWhopPaymentProvider({ PAYMENT_PROVIDER: "stripe" }), false);
  assert.equal(isWhopPaymentProvider({ PAYMENT_PROVIDER: " WHOP " }), true);
  assert.deepEqual(missingWhopConfig({}), ["WHOP_API_KEY", "WHOP_COMPANY_ID", "WHOP_WEBHOOK_SECRET"]);
  assert.deepEqual(missingWhopConfig(ENV), []);
  const config = readWhopConfig(ENV);
  assert.equal(config.baseUrl, "https://api.whop.com/api/v1");
  assert.equal(config.apiVersion, "2026-12-14");
  assert.deepEqual(config.disabledPaymentMethods, ["paypal", "paypal_express"]);
  assert.equal(readWhopConfig({ ...ENV, WHOP_ENV: "sandbox" }).baseUrl, "https://sandbox-api.whop.com/api/v1");
});

// ---------------------------------------------------------------------------
// Webhook signature (Standard Webhooks, exemple officiel de docs.whop.com)
// ---------------------------------------------------------------------------

const DOC_SECRET = "ws_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DOC_ID = "msg_bQPHmO2eBnHYtWWuxAN9K3Xd";
const DOC_TS = "1786381404";
const DOC_BODY = '{"id":"msg_bQPHmO2eBnHYtWWuxAN9K3Xd","type":"payment.succeeded","api_version":"v1"}';

test("signature matches the documented Whop example", () => {
  assert.equal(computeWhopSignature(DOC_SECRET, DOC_ID, DOC_TS, DOC_BODY), "046B11XXOpx7zrQSTM+XYW8FwYZ+NqHCuvMDAF5Wr/A=");
  const event = verifyWhopWebhook(Buffer.from(DOC_BODY), {
    "webhook-id": DOC_ID,
    "webhook-timestamp": DOC_TS,
    "webhook-signature": "v1,bad v1,046B11XXOpx7zrQSTM+XYW8FwYZ+NqHCuvMDAF5Wr/A=",
  }, DOC_SECRET, { nowSeconds: Number(DOC_TS) + 10 });
  assert.equal(event.type, "payment.succeeded");
  assert.equal(event.id, DOC_ID);
});

test("rejects a wrong signature, a stale timestamp, missing headers or a missing secret", () => {
  const headers = { "webhook-id": DOC_ID, "webhook-timestamp": DOC_TS, "webhook-signature": "v1,046B11XXOpx7zrQSTM+XYW8FwYZ+NqHCuvMDAF5Wr/A=" };
  assert.throws(() => verifyWhopWebhook(DOC_BODY, headers, DOC_SECRET, { nowSeconds: Number(DOC_TS) + 301 }), WhopWebhookVerificationError);
  assert.throws(() => verifyWhopWebhook(DOC_BODY + " ", headers, DOC_SECRET, { nowSeconds: Number(DOC_TS) }), /Signature invalide/);
  assert.throws(() => verifyWhopWebhook(DOC_BODY, { ...headers, "webhook-signature": "" }, DOC_SECRET), /En-têtes/);
  assert.throws(() => verifyWhopWebhook(DOC_BODY, headers, ""), /WHOP_WEBHOOK_SECRET/);
  assert.throws(() => verifyWhopWebhook(undefined, headers, DOC_SECRET), /Corps brut/);
});

// ---------------------------------------------------------------------------
// Journal d'idempotence (faux Postgres minimal)
// ---------------------------------------------------------------------------

function fakeEventPool() {
  const rows = new Map<string, { status: string; attempts: number; updatedAt: number }>();
  const pool: Queryable = {
    async query(sql: string, params: unknown[] = []) {
      if (/^\s*CREATE/.test(sql)) return { rows: [], rowCount: 0 };
      const key = `${params[0]}:${params[1]}`;
      if (sql.includes("INSERT INTO payment_webhook_events")) {
        if (rows.has(key)) return { rows: [], rowCount: 0 };
        rows.set(key, { status: "processing", attempts: 1, updatedAt: Date.now() });
        return { rows: [{ event_id: params[1] }], rowCount: 1 };
      }
      if (sql.includes("SET status = 'processing'")) {
        const row = rows.get(key);
        if (row && (row.status === "failed" || (row.status === "processing" && row.updatedAt < Date.now() - 120_000))) {
          row.status = "processing"; row.attempts += 1; row.updatedAt = Date.now();
          return { rows: [{ event_id: params[1] }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("SELECT status")) return { rows: rows.has(key) ? [{ status: rows.get(key)!.status }] : [], rowCount: 1 };
      throw new Error(`unexpected SQL ${sql}`);
    },
  };
  return { pool, rows };
}

test("a webhook id is processed once, retried after a failure, and skipped once processed", async () => {
  const { pool, rows } = fakeEventPool();
  const event = { id: "msg_1", type: "payment.succeeded" };
  assert.equal(await claimWebhookEvent(pool, "whop", event, {}), "process");
  assert.equal(await claimWebhookEvent(pool, "whop", event, {}), "in_progress");
  rows.get("whop:msg_1")!.status = "failed";
  assert.equal(await claimWebhookEvent(pool, "whop", event, {}), "process");
  assert.equal(rows.get("whop:msg_1")!.attempts, 2);
  rows.get("whop:msg_1")!.status = "processed";
  assert.equal(await claimWebhookEvent(pool, "whop", event, {}), "duplicate");
});

// ---------------------------------------------------------------------------
// Checkout configuration
// ---------------------------------------------------------------------------

test("checkout body uses an inline one-time EUR variant at the server total, with metadata and redirect_url", () => {
  const body = buildWhopCheckoutBody({
    title: "Peptides Engine Coached — une offre au titre beaucoup trop long pour la limite de quatre-vingts caractères",
    amountCents: 20000,
    offerKey: "PEPTIDES_ENGINE",
    metadata: { order_id: "ord_1", email: "a@b.fr", empty: "", missing: undefined, n: 3 },
    redirectUrl: "https://apexlabs.achzodcoaching.com/dashboard?success=true&session_id=wr_x",
  }, readWhopConfig(ENV));
  assert.equal(body.account_id, "biz_quhZVVIF5yqbAp");
  assert.equal(body.mode, "payment");
  assert.equal(body.variant.billing_type, "one_time");
  assert.equal(body.variant.initial_price, 200);
  assert.equal(body.variant.currency, "eur");
  assert.equal(body.variant.visibility, "hidden");
  assert.ok(body.variant.title.length <= 80);
  assert.deepEqual(body.metadata, { order_id: "ord_1", email: "a@b.fr", n: "3" });
  assert.equal(body.redirect_url, "https://apexlabs.achzodcoaching.com/dashboard?success=true&session_id=wr_x");
  assert.deepEqual(body.payment_method_configuration.disabled, ["paypal", "paypal_express"]);
  assert.throws(() => buildWhopCheckoutBody({ title: "x", amountCents: 50, offerKey: "X", metadata: {}, redirectUrl: "https://x" }, readWhopConfig(ENV)));
});

test("redirect URL replaces the Stripe placeholder with the opaque return reference", () => {
  assert.equal(
    buildWhopRedirectUrl("https://a.fr/blood-analysis?session_id={CHECKOUT_SESSION_ID}", "wr_abc"),
    "https://a.fr/blood-analysis?session_id=wr_abc",
  );
  assert.equal(buildWhopRedirectUrl("https://a.fr/merci", "wr_abc"), "https://a.fr/merci?session_id=wr_abc");
});

function fakeRefPool(failInsert = false) {
  const inserted: unknown[][] = [];
  const pool: Queryable = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("INSERT INTO whop_checkout_refs")) {
        if (failInsert) throw new Error("db down");
        inserted.push(params);
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return { pool, inserted };
}

test("startWhopCheckout posts the configuration, stores the ref, and deletes the checkout if the ref cannot be stored", async () => {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: any }> = [];
  const fetchImpl: WhopFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    if (init.method === "POST") return { ok: true, status: 200, text: async () => JSON.stringify({ id: "ch_123", purchase_url: "https://whop.com/checkout/ch_123", variant: { id: "plan_123", currency: "eur", adaptive_pricing_enabled: true } }) };
    if (init.method === "PATCH") return { ok: true, status: 200, text: async () => JSON.stringify({ id: "plan_123", adaptive_pricing_enabled: false }) };
    return { ok: true, status: 200, text: async () => "" };
  };
  const config = readWhopConfig(ENV);
  resetWhopCheckoutRefsTableCache();
  const ok = fakeRefPool();
  const started = await startWhopCheckout(ok.pool, {
    planType: "BLOOD_ANALYSIS", email: "a@b.fr", title: "Blood Analysis", amountCents: 9900, offerKey: "BLOOD_ANALYSIS",
    orderId: "ord_9", redirectUrlTemplate: "https://a.fr/blood-analysis?session_id={CHECKOUT_SESSION_ID}",
  }, { config, fetchImpl });
  assert.equal(started.checkoutId, "ch_123");
  assert.equal(started.url, "https://whop.com/checkout/ch_123");
  assert.ok(isWhopCheckoutRef(started.ref));
  assert.equal(calls[0].url, "https://api.whop.com/api/v1/checkout_configurations");
  assert.equal(calls[0].headers.Authorization, "Bearer apik_test");
  assert.equal(calls[0].headers["Api-Version-Date"], "2026-12-14");
  assert.equal(calls[0].body.metadata.order_id, "ord_9");
  assert.equal(calls[0].body.metadata.ref, started.ref);
  assert.equal(calls[0].body.redirect_url, `https://a.fr/blood-analysis?session_id=${started.ref}`);
  // Adaptive pricing coupé juste après la création : prix affiché et payé en EUR.
  assert.equal(calls[1].method, "PATCH");
  assert.equal(calls[1].url, "https://api.whop.com/api/v1/variants/plan_123");
  assert.deepEqual(calls[1].body, { adaptive_pricing_enabled: false });
  assert.deepEqual(ok.inserted[0], [started.ref, "ch_123", "BLOOD_ANALYSIS", "a@b.fr", "ord_9"]);

  calls.length = 0;
  resetWhopCheckoutRefsTableCache();
  const broken = fakeRefPool(true);
  await assert.rejects(startWhopCheckout(broken.pool, {
    planType: "FORMCHECK", email: "a@b.fr", title: "FormCheck", amountCents: 990, offerKey: "FORMCHECK",
    redirectUrlTemplate: "https://a.fr/formcheck/upload?session_id={CHECKOUT_SESSION_ID}",
  }, { config, fetchImpl }), /db down/);
  assert.equal(calls[2].method, "DELETE");
  assert.equal(calls[2].url, "https://api.whop.com/api/v1/checkout_configurations/ch_123");
});

test("ensureEurOnlyVariant skips when already off or WHOP_ADAPTIVE_PRICING=true, retries once then keeps the checkout", async () => {
  const calls: string[] = [];
  const okFetch: WhopFetch = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    return { ok: true, status: 200, text: async () => JSON.stringify({ adaptive_pricing_enabled: false }) };
  };
  const config = readWhopConfig(ENV);
  assert.equal(config.adaptivePricing, false);
  await ensureEurOnlyVariant({ id: "ch_y", purchase_url: "u", variant: { id: "plan_y", adaptive_pricing_enabled: false } }, { config, fetchImpl: okFetch });
  await ensureEurOnlyVariant(
    { id: "ch_z", purchase_url: "u", variant: { id: "plan_z", adaptive_pricing_enabled: true } },
    { config: readWhopConfig({ ...ENV, WHOP_ADAPTIVE_PRICING: "true" }), fetchImpl: okFetch },
  );
  assert.equal(calls.length, 0);
  let n = 0;
  const failFetch: WhopFetch = async () => { n += 1; return { ok: false, status: 500, text: async () => '{"error":{"message":"boom"}}' }; };
  const origError = console.error;
  console.error = () => {};
  try {
    const kept = await ensureEurOnlyVariant({ id: "ch_f", purchase_url: "u", variant: { id: "plan_f", adaptive_pricing_enabled: true } }, { config, fetchImpl: failFetch });
    assert.equal(kept.id, "ch_f");
  } finally {
    console.error = origError;
  }
  assert.equal(n, 2);
});

// ---------------------------------------------------------------------------
// Paiement Whop -> session de livraison
// ---------------------------------------------------------------------------

const PAYMENT = {
  id: "pay_abc",
  status: "paid",
  currency: "usd",
  total: { amount: "235.00", currency: "usd", decimals: 2 },
  presentment_total: { amount: "199.00", currency: "eur", decimals: 2 },
  checkout_configuration_id: "ch_123",
  customer_email: "Other@Email.com",
  payment_method_type: "card",
  paid_at: "2026-12-15T10:00:00Z",
  metadata: { planType: "PEPTIDES_ENGINE", email: "client@ex.fr", peptidesTier: "solo", order_id: "ord_1" },
  user: { id: "user_1", name: "Jean Dupont" },
};

test("a Whop payment becomes a paid session keyed on the checkout, with the server-side email and EUR total", () => {
  const session = whopPaymentToCheckoutSession(PAYMENT);
  assert.equal(session.id, "ch_123");
  assert.equal(session.payment_intent, "pay_abc");
  assert.equal(session.amount_total, 19900);
  assert.equal(session.currency, "eur");
  assert.equal(session.customer_email, "client@ex.fr");
  assert.equal(session.whop_customer_email, "other@email.com");
  assert.equal(session.metadata.peptidesTier, "solo");
  assert.equal(isStripeCheckoutPaid(session as any), true);
  assert.equal(checkoutSessionAmountMatches(session, 19900), true);
  assert.equal(checkoutSessionAmountMatches(session, 29900), false);
  assert.equal(checkoutChannelLabel(session), "Whop (card)");
  assert.equal(checkoutChannelLabel({ id: "cs_test" }), "Stripe");
  assert.equal(whopPaymentToCheckoutSession({ ...PAYMENT, status: "open" }).payment_status, "unpaid");
});

test("verified purchase tracking accepts Whop payments with their pay_ id", () => {
  const session = whopPaymentToCheckoutSession(PAYMENT);
  assert.deepEqual(buildVerifiedStripePurchase(session as any, "PEPTIDES_ENGINE", "Peptides Engine"), {
    transactionId: "pay_abc", itemId: "PEPTIDES_ENGINE", itemName: "Peptides Engine", value: 199, currency: "EUR", provider: "whop",
  });
});

test("Whop amounts are read from numbers, strings and Money objects", () => {
  assert.equal(whopAmountToCents(49.5), 4950);
  assert.equal(whopAmountToCents("10.00"), 1000);
  assert.equal(whopAmountToCents({ amount: "1199.00", currency: "eur" }), 119900);
  assert.equal(whopAmountToCents(null), null);
});

// ---------------------------------------------------------------------------
// Aiguillage des événements
// ---------------------------------------------------------------------------

test("events are routed to the shared handlers; refund and dispute payloads are normalised", async () => {
  const seen: string[] = [];
  const handlers = {
    onPaymentSucceeded: async (p: any) => { seen.push(`paid:${p.id}`); },
    onPaymentFailed: async (p: any) => { seen.push(`failed:${p.id}`); },
    onRefund: async (r: any) => { seen.push(`refund:${r.refundId}:${r.paymentId}:${r.amountCents}`); },
    onDispute: async (d: any) => { seen.push(`dispute:${d.disputeId}:${d.status}`); },
  };
  await dispatchWhopEvent({ id: "m1", type: "payment.succeeded", data: { id: "pay_1", status: "paid" } }, handlers);
  await dispatchWhopEvent({ id: "m2", type: "payment.succeeded", data: { id: "pay_2", status: "open" } }, handlers);
  await dispatchWhopEvent({ id: "m3", type: "payment.failed", data: { id: "pay_3" } }, handlers);
  await dispatchWhopEvent({ id: "m4", type: "refund.created", data: { id: "rf_1", amount: 50.0, currency: "eur", status: "succeeded", payment: { id: "pay_1", metadata: { order_id: "o" } } } }, handlers);
  await dispatchWhopEvent({ id: "m5", type: "dispute.updated", data: { id: "dspt_1", status: "lost", amount: 150, currency: "eur", payment: { id: "pay_1" } } }, handlers);
  assert.equal(await dispatchWhopEvent({ id: "m6", type: "membership.activated", data: {} }, handlers), "ignored");
  assert.deepEqual(seen, ["paid:pay_1", "failed:pay_3", "refund:rf_1:pay_1:5000", "dispute:dspt_1:lost"]);
  assert.deepEqual(readWhopRefund({ id: "rf_2", payment_id: "pay_9", amount: { amount: "12.50", currency: "eur" }, status: "succeeded" }).amountCents, 1250);
  assert.equal(readWhopRefund({ id: "rf_2", payment: { id: "pay_9", metadata: { order_id: "o1" } } }).paymentMetadata.order_id, "o1");
  assert.equal(readWhopDispute({ id: "d", payment: { id: "pay_7" }, evidence_due_at: "2026-12-20" }).paymentId, "pay_7");
});

test("Klarna is only offered to the front when Stripe is the provider", async () => {
  assert.deepEqual(getPublicPaymentConfig({}), { provider: "stripe", klarna: true });
  assert.deepEqual(getPublicPaymentConfig({ PAYMENT_PROVIDER: "stripe" }), { provider: "stripe", klarna: true });
  assert.deepEqual(getPublicPaymentConfig({ PAYMENT_PROVIDER: " Whop " }), { provider: "whop", klarna: false });

  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const root = resolve(process.cwd(), "client/src/pages");
  for (const page of ["Checkout.tsx", "BloodAnalysisStart.tsx", "PeptidesEnginePage.tsx"]) {
    const src = readFileSync(resolve(root, page), "utf8");
    assert.match(src, /usePaymentConfig\(\)/, `${page} reads the payment config`);
    assert.match(src, /const paymentRail: PaymentRail = klarnaAvailable \? selectedPaymentRail : "card";/, `${page} falls back to card`);
    assert.match(src, /\{klarnaAvailable && \(\s*<button[\s\S]*?Klarna\s*<\/button>\s*\)\}/, `${page} renders the Klarna button only when available`);
  }
  const routes = readFileSync(resolve(process.cwd(), "server/routes.ts"), "utf8");
  assert.match(routes, /app\.get\("\/api\/config\/payment"/);
});
