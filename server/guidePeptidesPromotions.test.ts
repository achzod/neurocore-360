import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quoteGuidePeptidesPromotion, expectedGuidePeptidesAmount, GuidePromoError } from "./guidePeptides/promotions";
import { buildGuidePeptidesLineItem } from "./guidePeptides/config";

test("BF30 est normalisé, validé pour le guide et produit exactement 6930 centimes", async () => {
  const calls: unknown[] = [];
  const quote = await quoteGuidePeptidesPromotion(" bf30 ", async (...args) => { calls.push(args); return { valid: true, discount: 30 }; });
  assert.deepEqual(calls, [["BF30", "GUIDE_PEPTIDES"]]);
  assert.deepEqual(quote, { code: "BF30", discountPercent: 30, amountCents: 6930 });
  const line = buildGuidePeptidesLineItem({ STRIPE_PRICE_GUIDE_PEPTIDES: "price_FULL" } as any, quote.amountCents);
  assert.equal(line.price, undefined);
  assert.equal(line.price_data?.currency, "eur");
  assert.equal(line.price_data?.unit_amount, 6930);
});

test("sans code le parcours reste à 99 EUR et ne demande pas de validation", async () => {
  for (const code of [undefined, null, "", "  "]) {
    assert.deepEqual(await quoteGuidePeptidesPromotion(code, async () => { throw Error("must not call"); }), { code: null, discountPercent: 0, amountCents: 9900 });
  }
});

test("code expiré, mauvais produit et quota épuisé bloquent sans paiement plein tarif", async () => {
  for (const reason of ["Code expiré", "Mauvais produit", "Quota épuisé"]) {
    await assert.rejects(quoteGuidePeptidesPromotion("BF30", async () => ({ valid: false, discount: 0, error: reason })), { name: "Error", message: reason });
  }
  await assert.rejects(quoteGuidePeptidesPromotion("BF30", async () => { throw Error("DB indisponible"); }), /DB indisponible/);
});

test("les promotions invalides et gratuites ne créent aucune ligne payable", async () => {
  for (const discount of [NaN, Infinity, -30, 0, 100, 101, 99.999]) {
    await assert.rejects(quoteGuidePeptidesPromotion("BF30", async () => ({ valid: true, discount })), GuidePromoError);
  }
  for (const code of [[], {}, 30, "X".repeat(65)]) {
    await assert.rejects(quoteGuidePeptidesPromotion(code, async () => ({ valid: true, discount: 30 })), GuidePromoError);
  }
  for (const amount of [0, -1, 9901, 6930.5, NaN]) assert.throws(() => buildGuidePeptidesLineItem({}, amount), /AMOUNT_INVALID/);
});

test("livraison : montant promotionnel reconnu, anciennes sessions inchangées", () => {
  assert.equal(expectedGuidePeptidesAmount(undefined), 9900);
  assert.equal(expectedGuidePeptidesAmount({}), 9900);
  assert.equal(expectedGuidePeptidesAmount({ promoCode: "BF30", discountPercent: "30", expectedAmountCents: "6930" }), 6930);
  assert.equal(expectedGuidePeptidesAmount({ promoCode: "BF30", discountPercent: "30", expectedAmountCents: "1" }), 9900);
  assert.equal(expectedGuidePeptidesAmount({ promoCode: "BF30", discountPercent: "100", expectedAmountCents: "0" }), 9900);
});

test("serveur : revalidation avant Stripe, aucun montant client, consentement et rail AE conservés", () => {
  const source = readFileSync(new URL("./guidePeptides/routes.ts", import.meta.url), "utf8");
  assert.ok(source.indexOf("const quote = await quoteGuidePeptidesPromotion") < source.indexOf("const session = await createCheckoutSessionWithPaymentMethodFallback"));
  assert.ok(source.includes('storage.validatePromoCode(code, product)'));
  assert.ok(source.includes('req.body?.consent !== true'));
  assert.ok(source.includes('buildGuidePeptidesLineItem(process.env, quote.amountCents)'));
  assert.ok(source.includes('error instanceof GuidePromoError'));
  assert.ok(!source.includes('req.body?.amountCents'));
  assert.ok(source.includes('"standard"'));
  assert.ok(source.includes('expectedGuidePeptidesAmount(session.metadata)'));
});
