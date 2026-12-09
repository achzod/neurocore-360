import assert from "node:assert/strict";
import test from "node:test";
import { normalizeMarkerValue } from "./index";

// Audit 2026-12-10 (Aymeric P.): les unités françaises courantes (mg/L,
// µmol/L, mmol/L, g/L) doivent toutes arriver dans l'unité cible du moteur,
// et un second passage avec l'unité cible ne doit jamais reconvertir.
const cases: Array<[string, number, string | undefined, number]> = [
  // créatinine -> mg/dL
  ["creatinine", 14.1, "mg/L", 1.41],
  ["creatinine", 125, "µmol/L", 1.41],
  ["creatinine", 125, "umol/l", 1.41],
  ["creatinine", 1.41, "mg/dL", 1.41],
  // glucose -> mg/dL
  ["glycemie_jeun", 0.81, "g/L", 81],
  ["glycemie_jeun", 4.5, "mmol/L", 81],
  ["glycemie_jeun", 810, "mg/L", 81],
  ["glycemie_jeun", 81, "mg/dL", 81],
  // cholestérols -> mg/dL
  ["cholesterol_total", 1.33, "g/L", 133],
  ["cholesterol_total", 3.44, "mmol/L", 133],
  ["ldl", 0.68, "g/L", 68],
  ["hdl", 1.06, "mmol/L", 41],
  ["non_hdl", 0.92, "g/L", 92],
  ["non_hdl", 2.38, "mmol/L", 92],
  ["triglycerides", 1.21, "g/L", 121],
  ["triglycerides", 1.37, "mmol/L", 121],
  ["triglycerides", 121, "mg/dL", 121],
  // fer -> µg/dL
  ["fer_serique", 19.9, "µmol/L", 111.1],
  ["fer_serique", 1.11, "mg/L", 111],
  ["fer_serique", 111, "µg/dL", 111],
  ["tibc", 58, "µmol/L", 324],
  ["transferrine", 230, "mg/dL", 2.3],
  ["transferrine", 2.3, "g/L", 2.3],
  // acide urique -> mg/dL
  ["acide_urique", 44, "mg/L", 4.4],
  ["acide_urique", 262, "µmol/L", 4.4],
  // calcium / phosphore -> mg/dL
  ["calcium", 2.35, "mmol/L", 9.4],
  ["calcium", 94, "mg/L", 9.4],
  ["calcium", 9.4, "mg/dL", 9.4],
  ["phosphore", 1.05, "mmol/L", 3.3],
  ["phosphore", 33, "mg/L", 3.3],
  // magnésium -> mg/dL
  ["magnesium_serum", 0.95, "mmol/L", 2.3],
  ["magnesium_serum", 23, "mg/L", 2.3],
  // zinc -> µg/dL
  ["zinc", 15, "µmol/L", 98.1],
  ["zinc", 0.98, "mg/L", 98],
  // hémato
  ["hemoglobine", 152, "g/L", 15.2],
  ["hemoglobine", 15.2, "g/dL", 15.2],
  ["ccmh", 326, "g/L", 32.6],
  ["hematocrite", 0.45, "L/L", 45],
  ["hematocrite", 45, "%", 45],
  // protéines -> g/L
  ["albumine", 4.4, "g/dL", 44],
  ["proteines_totales", 72, "g/L", 72],
  // inflammation
  ["crp_us", 0.1, "mg/dL", 1],
  ["crp_us", 1, "mg/L", 1],
  // vitamines / hormones déjà couvertes
  ["vitamine_d", 172, "nmol/L", 68.8],
  ["b12", 178, "pmol/L", 241],
  ["folate", 28.3, "nmol/L", 12.5],
  ["t4_libre", 11.1, "pmol/L", 0.86],
  ["testosterone_total", 9.98, "ng/mL", 998],
  ["dhea_s", 7.4, "µmol/L", 272.7],
  ["dhea", 25.7, "nmol/L", 7.41],
];

for (const [marker, value, unit, expected] of cases) {
  test(`${marker} ${value} ${unit ?? "(sans unité)"} -> ${expected}`, () => {
    assert.equal(normalizeMarkerValue(marker, value, unit), expected);
  });
}

test("second passage avec l'unité cible: aucune reconversion", () => {
  const targets: Record<string, string> = {
    creatinine: "mg/dL", glycemie_jeun: "mg/dL", cholesterol_total: "mg/dL", triglycerides: "mg/dL",
    fer_serique: "µg/dL", tibc: "µg/dL", acide_urique: "mg/dL", calcium: "mg/dL", phosphore: "mg/dL",
    zinc: "µg/dL", hemoglobine: "g/dL", hematocrite: "%", albumine: "g/L", crp_us: "mg/L", non_hdl: "mg/dL",
    transferrine: "g/L",
  };
  for (const [marker, value, unit] of cases) {
    const target = targets[marker];
    if (!target) continue;
    const once = normalizeMarkerValue(marker, value, unit);
    assert.equal(normalizeMarkerValue(marker, once, target), once, `${marker} ${value} ${unit}`);
  }
});
