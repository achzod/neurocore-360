import assert from "node:assert/strict";
import test from "node:test";
import { extractMarkersFromLines, normalizeMarkerValue } from "./index";
import { findImplausibleMarkers } from "./plausibility";

// Aymeric P. 2026-12-09: "Acide urique 44 mg/L" stored as 44 mg/dL and
// "CTF 58 µmol/L" stored as 58 µg/dL. Report held by the plausibility gate.

test("acide urique: mg/L, µmol/L and lost decimal comma convert to mg/dL", () => {
  assert.equal(normalizeMarkerValue("acide_urique", 44, "mg/L"), 4.4);
  assert.equal(normalizeMarkerValue("acide_urique", 262, "µmol/L"), 4.4);
  assert.equal(normalizeMarkerValue("acide_urique", 440, "umol/l"), 7.4);
  assert.equal(normalizeMarkerValue("acide_urique", 440, "μmol/L"), 7.4);
  assert.equal(normalizeMarkerValue("acide_urique", 0.44, "mmol/L"), 7.4);
  assert.equal(normalizeMarkerValue("acide_urique", 44, "mg/dL"), 4.4);
  assert.equal(normalizeMarkerValue("acide_urique", 44, undefined), 4.4);
  assert.equal(normalizeMarkerValue("acide_urique", 440, undefined), 7.4);
  // Real mg/dL values stay untouched.
  assert.equal(normalizeMarkerValue("acide_urique", 4.4, "mg/dL"), 4.4);
  assert.equal(normalizeMarkerValue("acide_urique", 9.8, "mg/dL"), 9.8);
});

test("CTF/TIBC: µmol/L converts to µg/dL, µg/dL untouched", () => {
  assert.equal(normalizeMarkerValue("tibc", 58, "µmol/L"), 324);
  assert.equal(normalizeMarkerValue("tibc", 58, undefined), 324);
  assert.equal(normalizeMarkerValue("tibc", 324, "µg/dL"), 324);
});

test("French PDF lines with decimal commas are read and converted", () => {
  const excerpt = `
Acide urique
44 mg/L
262 µmol/L
Capacité totale de fixation du fer
58 µmol/L
`;
  const markers = extractMarkersFromLines(excerpt);
  const ua = markers.find((m) => m.markerId === "acide_urique");
  const tibc = markers.find((m) => m.markerId === "tibc");
  assert.equal(ua?.value, 4.4);
  assert.equal(tibc?.value, 324);

  const comma = extractMarkersFromLines("Acide urique\n4,4 mg/dL\n");
  assert.equal(comma.find((m) => m.markerId === "acide_urique")?.value, 4.4);
});

test("converted values pass the plausibility gate", () => {
  const reasons = findImplausibleMarkers([
    { name: "Acide urique", value: normalizeMarkerValue("acide_urique", 44, "mg/L"), unit: "mg/dL", refMin: 3.4, refMax: 7 },
    { name: "CTF", value: normalizeMarkerValue("tibc", 58, "µmol/L"), unit: "µg/dL", refMin: 260, refMax: 400 },
  ]);
  assert.deepEqual(reasons, []);
});
