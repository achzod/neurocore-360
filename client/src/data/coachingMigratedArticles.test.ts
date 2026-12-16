import assert from "node:assert/strict";
import test from "node:test";
import { COACHING_MIGRATED_ARTICLES } from "./coachingMigratedArticles";
import { getAllArticles } from "./blogArticles";

const EXPECTED = [
  "steroides-et-effets-partie-1",
  "steroides-et-effets-partie-2",
  "sarms-le-guide-complet",
  "sarms-lillusion-dun-anabolisant-sans-danger",
  "sarms-vs-steroides-differences-dangers-resultats",
  "clen-steroides-recepteurs-androgenes-pourquoi-ils-arretent-de-fonctionner",
  "testosterone-steroides-et-coeur-laspect-le-plus-sombre-des-anabolisants",
  "trt-le-secret-de-la-prise-de-muscle",
  "ecdysterone-et-turkesterone-les-nouveaux-steroides-sans-danger-lepinard-considere-comme-dopage",
  "agonistes-glp-1-ozempic-mounjaro-wegovy-revolution-pour-la-perte-de-poids-ou-risques-caches-decouvrez-les-alternatives-naturelles",
];

test("les 10 articles repris de achzodcoaching.com sont dans le blog Apex, même slug", () => {
  assert.deepEqual(COACHING_MIGRATED_ARTICLES.map((a) => a.slug), EXPECTED);
  const all = getAllArticles();
  for (const slug of EXPECTED) {
    const matches = all.filter((a) => a.slug === slug);
    assert.equal(matches.length, 1, `slug unique : ${slug}`);
    const a = matches[0];
    assert.ok(a.title && a.seoTitle && a.metaDescription, `SEO : ${slug}`);
    assert.ok(a.content.startsWith(`# ${a.title}\n`), `titre en tête : ${slug}`);
    assert.ok(a.content.length > 5000, `corps complet : ${slug}`);
    assert.ok(a.image?.startsWith("https://cdn.prod.website-files.com/"), `image d'origine : ${slug}`);
    assert.ok(!a.content.includes("oaicite") && !a.content.includes("[/color-box}"), `artefacts retirés : ${slug}`);
    assert.ok(!/achzodcoaching\.com\/blog\/(?:steroides|sarms|trt|clen)/.test(a.content), `liens internes migrés : ${slug}`);
  }
  const ids = new Set(all.map((a) => a.id));
  assert.equal(ids.size, all.length, "ids uniques");
});
