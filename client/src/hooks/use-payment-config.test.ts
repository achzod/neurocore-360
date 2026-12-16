import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paymentProviderLabel } from "./use-payment-config";

test("mention prestataire : Stripe par défaut, Whop seulement si provider=whop", () => {
  assert.equal(paymentProviderLabel("stripe"), "Stripe");
  assert.equal(paymentProviderLabel(null), "Stripe");
  assert.equal(paymentProviderLabel(undefined), "Stripe");
  assert.equal(paymentProviderLabel("whop"), "Whop");
});

test("aucune mention « sécurisé par Whop » codée en dur dans les pages offres", () => {
  const files = [
    "client/src/components/Pricing.tsx",
    "client/src/components/formcheck/StepsDemo.tsx",
    "client/src/pages/BloodAnalysisStart.tsx",
    "client/src/pages/PeptidesEnginePage.tsx",
    "client/src/pages/offers/BloodAnalysisOffer.tsx",
    "client/src/pages/offers/FormCheck.tsx",
    "client/src/pages/offers/GuidePeptides.tsx",
    "client/src/pages/offers/AnabolicCode.tsx",
    "client/src/pages/offers/PeptidesEngineOffer.tsx",
  ];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    assert.ok(!/curis[ée] par Whop/i.test(src), `${file} contient encore « sécurisé par Whop »`);
  }
});
