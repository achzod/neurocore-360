import assert from "node:assert/strict";
import test from "node:test";
import { buildProfileContextBlock, limitRepeatedStatMentions } from "./parallel-html-generator";

const tg = { markerId: "triglycerides", name: "Triglycérides", value: 121, unit: "mg/dL", status: "suboptimal" } as any;

test("répétition des triglycérides: plus de « des Les triglycérides », phrase intacte", () => {
  const sentence = "Le levier principal reste l'amélioration des triglycérides à 121 mg/dL grâce au déficit.";
  const sections: Record<string, string> = {
    synthese: sentence, qualite: sentence, tableau: sentence, recomposition: sentence, axes: sentence,
  };
  const out = limitRepeatedStatMentions(sections, [tg]);
  const all = Object.values(out).join("\n");
  assert.doesNotMatch(all, /des Les/);
  assert.doesNotMatch(all, /ce marqueur mesure les graisses circulantes/);
  assert.equal(out.recomposition, "Le levier principal reste l'amélioration des triglycérides grâce au déficit.");
  assert.equal(out.synthese, sentence);
  const paren = limitRepeatedStatMentions(
    { synthese: "a triglycérides (121 mg/dL) b", qualite: "a triglycérides (121 mg/dL) b", tableau: "a triglycérides (121 mg/dL) b", recomposition: "a triglycérides (121 mg/dL) b" },
    [tg],
  );
  assert.equal(paren.recomposition, "a triglycérides b");
});

test("profil: TRT, zinc et créatine sont transmis au prompt comme documentés", () => {
  const block = buildProfileContextBlock({
    gender: "homme", age: "45", medications: "TRT", supplementsUsed: ["vitamine_d", "zinc", "creatine"],
    fastingHours: 8, drawTime: "matin", lastTraining: "24-48h", alcoholLast72h: "0", nutritionPhase: "maintenance",
  } as any);
  assert.match(block, /Traitements \/ médicaments déclarés: TRT/);
  assert.match(block, /zinc/);
  assert.match(block, /créatine/);
  assert.match(block, /sous TRT/);
  assert.match(block, /DOCUMENTÉES/);
  assert.match(block, /Jeûne avant prélèvement: 8 h/);
});

test("filet final: articles doublés réparés", async () => {
  const { repairDoubledArticles } = await import("../reportTextRepair");
  assert.equal(repairDoubledArticles("l'amélioration des Les triglycérides passe"), "l'amélioration des triglycérides passe");
  assert.equal(repairDoubledArticles("la baisse de Les triglycérides"), "la baisse des triglycérides");
  assert.equal(repairDoubledArticles("le niveau de Le cholestérol"), "le niveau du cholestérol");
  assert.equal(repairDoubledArticles("grâce à Les oméga-3"), "grâce aux oméga-3");
  assert.equal(repairDoubledArticles("lié à Le stress"), "lié au stress");
  assert.equal(repairDoubledArticles("la valeur de La ferritine"), "la valeur de la ferritine");
  assert.equal(repairDoubledArticles("tes Les triglycérides"), "tes triglycérides");
  assert.equal(repairDoubledArticles("Les triglycérides sont à 121 mg/dL. Le HDL est bas."), "Les triglycérides sont à 121 mg/dL. Le HDL est bas.");
});

test("pas de double définition quand le modèle définit déjà le marqueur en apposition", async () => {
  const { injectFirstMentionDefinitions } = await import("./parallel-html-generator");
  const creat = { markerId: "creatinine", name: "Créatinine", value: 1.41, unit: "mg/dL", status: "suboptimal" } as any;
  const apposition = injectFirstMentionDefinitions({ synthese: "Ta créatinine, un déchet musculaire utilisé pour calculer l'eGFR, est à 1,41 mg/dL." }, [creat]);
  assert.doesNotMatch(apposition.synthese, /\(ce marqueur/);
  const plain = injectFirstMentionDefinitions({ synthese: "Ta créatinine est à 1,41 mg/dL." }, [creat]);
  assert.match(plain.synthese, /créatinine \(ce marqueur/);
});

test("hématocrite calculé depuis GR x VGM quand il manque", async () => {
  const { analyzeBloodwork } = await import("./index");
  const res = await analyzeBloodwork(
    [
      { markerId: "globules_rouges", value: 5.82, unit: "T/L" },
      { markerId: "vgm", value: 96, unit: "fL" },
      { markerId: "hemoglobine", value: 18.2, unit: "g/dL" },
    ] as any,
    { gender: "homme", age: "45" } as any,
  );
  const hct = res.markers.find((m: any) => m.markerId === "hematocrite");
  assert.equal(hct?.value, 55.9);
});

test("« anti-inflammatoires non stéroïdiens » n'est plus coupé en « anti-inflammatoires non »", async () => {
  const mod: any = await import("./parallel-html-generator");
  const sanitize = mod.sanitizeNarrativeTone;
  const out = sanitize({ synthese: "Évite l’usage non nécessaire d’anti-inflammatoires non stéroïdiens, et des stéroïdes." });
  assert.doesNotMatch(out.synthese, /anti-inflammatoires non[,. ]/);
  assert.match(out.synthese, /AINS/);
});

test("pas de définition injectée quand la phrase définit déjà le marqueur après la valeur", async () => {
  const { injectFirstMentionDefinitions } = await import("./parallel-html-generator");
  const tg = { markerId: "triglycerides", name: "Triglycérides", value: 121, unit: "mg/dL", status: "suboptimal" } as any;
  const out = injectFirstMentionDefinitions({ synthese: "Tes triglycérides à 121 mg/dL, les graisses circulantes utilisées comme réserve, restent au-dessus de la cible." }, [tg]);
  assert.doesNotMatch(out.synthese, /\(ce marqueur/);
});
