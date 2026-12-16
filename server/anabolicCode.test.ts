import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  ANABOLIC_CODE_AMOUNT_CENTS,
  ANABOLIC_CODE_OFFER_PATH,
  ANABOLIC_CODE_PLAN_TYPE,
  anabolicCodeOrderNumber,
  buildAnabolicCodeRemoteDownloadUrl,
} from "./anabolicCode/config";
import { buildAnabolicCodeAdminSaleEmail, buildAnabolicCodeDeliveryEmail } from "./anabolicCode/emails";
import { isCriticalTransactionalEmail } from "./emailDeliveryPolicy";
import { canonicalUrlFor, isNoindexPath } from "../shared/indexingRules";
import { buildWhopCheckoutBody } from "./whop/client";
import { readWhopConfig } from "./whop/config";

const ROOT = path.resolve(import.meta.dirname ?? __dirname, "..");

test("offre Anabolic Code : 59,00 EUR, plan ANABOLIC_CODE, numéro de commande stable", () => {
  assert.equal(ANABOLIC_CODE_AMOUNT_CENTS, 5900);
  assert.equal(ANABOLIC_CODE_PLAN_TYPE, "ANABOLIC_CODE");
  assert.equal(ANABOLIC_CODE_OFFER_PATH, "/offers/anabolic-code");
  assert.equal(anabolicCodeOrderNumber("wr_0123456789abcdef"), "AC-89ABCDEF");
  assert.match(anabolicCodeOrderNumber(""), /^AC-/);
});

test("checkout Whop : variante en ligne à 59,00 EUR, TVA incluse si WHOP_TAX_TYPE=inclusive, sans PayPal", () => {
  const config = readWhopConfig({ WHOP_API_KEY: "k", WHOP_COMPANY_ID: "biz_x", WHOP_WEBHOOK_SECRET: "s", WHOP_TAX_TYPE: "inclusive" } as any);
  const body: any = buildWhopCheckoutBody(
    { title: "Ebook Anabolic Code (PDF)", amountCents: ANABOLIC_CODE_AMOUNT_CENTS, offerKey: "ANABOLIC_CODE", metadata: { planType: ANABOLIC_CODE_PLAN_TYPE }, redirectUrl: "https://x/anabolic-code/merci" },
    config,
  );
  assert.equal(body.variant.initial_price, 59);
  assert.equal(body.variant.currency, "eur");
  assert.equal(body.variant.billing_type, "one_time");
  assert.equal(body.variant.override_tax_type, "inclusive");
  assert.equal(body.metadata.planType, "ANABOLIC_CODE");
  assert.ok(body.payment_method_configuration.disabled.includes("paypal"));
});

test("lien de téléchargement : même format signé que le serveur coaching (ebook-downloads.js)", () => {
  const secret = "secret-de-test";
  const now = new Date("2026-12-16T12:00:00Z");
  const url = buildAnabolicCodeRemoteDownloadUrl({ email: " Client@Mail.com ", orderNumber: "AC-1", now }, { ANABOLIC_CODE_DOWNLOAD_TOKEN_SECRET: secret } as any);
  assert.ok(url);
  const parsed = new URL(url!);
  assert.equal(parsed.origin, "https://achzod-klarna-checkout.onrender.com");
  assert.equal(parsed.pathname, "/download/anabolic-code");
  const [payloadPart, signature] = String(parsed.searchParams.get("token")).split(".");
  // Vérification identique à verifyDownloadToken côté coaching.
  assert.equal(signature, crypto.createHmac("sha256", secret).update(payloadPart).digest("base64url"));
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  assert.equal(payload.v, 1);
  assert.equal(payload.slug, "anabolic-code");
  assert.equal(payload.email, "client@mail.com");
  assert.equal(payload.orderId, "AC-1");
  assert.ok(payload.exp > payload.iat);
  // Sans secret partagé : pas de lien (la route répond 503 et prévient l'admin).
  assert.equal(buildAnabolicCodeRemoteDownloadUrl({ email: "a@b.fr", orderNumber: "AC-1" }, {} as any), null);
  // Base configurable.
  const custom = buildAnabolicCodeRemoteDownloadUrl({ email: "a@b.fr", orderNumber: "AC-1" }, { ANABOLIC_CODE_DOWNLOAD_TOKEN_SECRET: secret, ANABOLIC_CODE_DOWNLOAD_BASE_URL: "https://dl.example.com/" } as any);
  assert.ok(custom!.startsWith("https://dl.example.com/download/anabolic-code?token="));
});

test("emails : lien, numéro de commande, avertissement taille, admin TEST, jamais bloqués", () => {
  const mail = buildAnabolicCodeDeliveryEmail({ downloadUrl: "https://apexlabs.achzodcoaching.com/api/anabolic-code/download?token=abc", orderNumber: "AC-1234", ttlDays: 30, baseUrl: "https://apexlabs.achzodcoaching.com" });
  assert.ok(mail.html.includes("https://apexlabs.achzodcoaching.com/api/anabolic-code/download?token=abc"));
  assert.ok(mail.html.includes("AC-1234") && mail.text.includes("AC-1234"));
  assert.ok(mail.text.includes("300 Mo"));
  assert.ok(!/[\u2014]/.test(mail.html + mail.text), "pas de tiret long");
  const resend = buildAnabolicCodeDeliveryEmail({ downloadUrl: "https://x/y", orderNumber: "AC-1", ttlDays: 30, baseUrl: "https://x" }, { resend: true });
  assert.match(resend.subject, /nouveau lien/);
  const admin = buildAnabolicCodeAdminSaleEmail({ email: "a@b.fr", orderNumber: "AC-1", amountCents: 5900, currency: "eur", checkoutSessionId: "ch_123", deliveryEmailSent: true });
  assert.ok(admin.text.includes("59,00 EUR"));
  assert.ok(admin.text.includes("Checkout Whop"));
  assert.match(buildAnabolicCodeAdminSaleEmail({ email: "a@b.fr", orderNumber: "AC-1", amountCents: 5900, currency: "eur", checkoutSessionId: "cs_test_1", deliveryEmailSent: false }).subject, /^\[TEST/);
  assert.ok(isCriticalTransactionalEmail("sendAnabolicCodeDeliveryEmail", "x"));
  assert.ok(isCriticalTransactionalEmail("sendAnabolicCodeAdminSaleEmail", "x"));
});

test("page de retour noindex, canonical vers l'offre", () => {
  assert.ok(isNoindexPath("/anabolic-code/merci"));
  assert.ok(!isNoindexPath("/offers/anabolic-code"));
  assert.equal(canonicalUrlFor("/anabolic-code/merci"), "https://apexlabs.achzodcoaching.com/offers/anabolic-code");
});

test("câblage : routes, livraison webhook Stripe/Whop, page, SSR, sitemap", () => {
  const routes = readFileSync(path.join(ROOT, "server", "routes.ts"), "utf8");
  assert.ok(routes.includes("registerAnabolicCodeRoutes(app)"));
  assert.ok(routes.includes("isAnabolicCodeCheckoutSession(session)"));
  assert.ok(routes.includes("await fulfillAnabolicCodeCheckoutSession(session)"));
  const module = readFileSync(path.join(ROOT, "server", "anabolicCode", "routes.ts"), "utf8");
  assert.ok(module.includes("isWhopPaymentProvider()"));
  assert.ok(module.includes('offerKey: "ANABOLIC_CODE"'));
  assert.ok(module.includes("req.body?.consent !== true"));
  const app = readFileSync(path.join(ROOT, "client", "src", "App.tsx"), "utf8");
  assert.ok(app.includes('path="/offers/anabolic-code"') && app.includes('path="/anabolic-code/merci"'));
  const ssr = readFileSync(path.join(ROOT, "server", "static.ts"), "utf8");
  assert.ok(ssr.includes('"anabolic-code": {'));
  const build = readFileSync(path.join(ROOT, "script", "build.ts"), "utf8");
  assert.ok(build.includes('"/offers/anabolic-code"'));
});

test("plus aucun lien vers la fiche Anabolic Code de achzodcoaching.com dans le blog Apex", () => {
  for (const file of ["blogArticles.ts", "musclephdArticles.ts", "sarmsArticles.ts", "coachingMigratedArticles.ts"]) {
    const src = readFileSync(path.join(ROOT, "client", "src", "data", file), "utf8");
    assert.ok(!src.includes("achzodcoaching.com/product/anabolic-code"), file);
  }
});
