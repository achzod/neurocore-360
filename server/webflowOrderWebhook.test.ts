import test from "node:test";
import assert from "node:assert/strict";
import { isValidWebflowOrderToken, parseWebflowOrderBuyer } from "./webflowOrderWebhook";

test("jeton : accepte le bon, refuse le mauvais ou l'absent", () => {
  assert.equal(isValidWebflowOrderToken("abc123", "abc123"), true);
  assert.equal(isValidWebflowOrderToken("abc124", "abc123"), false);
  assert.equal(isValidWebflowOrderToken("", "abc123"), false);
  assert.equal(isValidWebflowOrderToken("abc123", ""), false);
});

test("payload v2 ecomm_new_order", () => {
  const buyer = parseWebflowOrderBuyer({
    triggerType: "ecomm_new_order",
    payload: {
      orderId: "b84-437",
      status: "unfulfilled",
      customerInfo: { fullName: "Jean Dupont", email: " Jean.Dupont@Gmail.com " },
      purchasedItems: [{ productName: "Coaching ESSENTIAL", productSlug: "coaching-essential", variantName: "4 semaines" }],
    },
  });
  assert.deepEqual(buyer, {
    email: "jean.dupont@gmail.com",
    firstName: "Jean",
    offer: "coaching_essential",
    source: "webflow_achat_coaching_essential",
    orderId: "b84-437",
  });
});

test("payload v1 à plat + autres déclencheurs ignorés", () => {
  const v1 = parseWebflowOrderBuyer({ orderId: "x1", customerInfo: { email: "a@b.fr" }, purchasedItems: [] });
  assert.equal(v1?.source, "webflow_achat_commande");
  assert.equal(parseWebflowOrderBuyer({ triggerType: "ecomm_order_changed", payload: { customerInfo: { email: "a@b.fr" } } }), null);
  assert.equal(parseWebflowOrderBuyer({ triggerType: "ecomm_new_order", payload: { customerInfo: {} } }), null);
  assert.equal(parseWebflowOrderBuyer({ triggerType: "ecomm_new_order", payload: { status: "refunded", customerInfo: { email: "a@b.fr" } } }), null);
  assert.equal(parseWebflowOrderBuyer(null), null);
});
