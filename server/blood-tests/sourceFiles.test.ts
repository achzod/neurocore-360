import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  __setBloodSourceFileDepsForTest,
  saveBloodSourceFile,
  updateBloodSourceFile,
  markBloodSourceFileFailed,
  decodeBase64File,
} from "./sourceFiles";

type Row = Record<string, any>;

function fakePool(opts: { failInsert?: boolean } = {}) {
  const rows = new Map<string, Row>();
  const calls: string[] = [];
  const pool = {
    async query(sql: string, params: any[] = []) {
      calls.push(sql.trim().split(/\s+/).slice(0, 2).join(" "));
      if (/^\s*INSERT INTO blood_source_files/i.test(sql)) {
        if (opts.failInsert) throw new Error("db down");
        const [id, testId, reportId, userId, email, fileName, mime, size, sha, data, text, route] = params;
        rows.set(id, { id, blood_test_id: testId, blood_report_id: reportId, user_id: userId, email, file_name: fileName, mime_type: mime, file_size: size, sha256: sha, data, pdf_text: text, source_route: route, status: "received", status_note: null });
        return { rows: [], rowCount: 1 };
      }
      if (/^\s*UPDATE blood_source_files/i.test(sql)) {
        const [id, testId, reportId, userId, email, text, status, note] = params;
        const row = rows.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        row.blood_test_id = testId ?? row.blood_test_id;
        row.blood_report_id = reportId ?? row.blood_report_id;
        row.user_id = userId ?? row.user_id;
        row.email = email ?? row.email;
        row.pdf_text = text ?? row.pdf_text;
        row.status = status ?? row.status;
        row.status_note = note ?? row.status_note;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return { pool, rows, calls };
}

const PDF = Buffer.from("%PDF-1.4\n% test bilan\n%%EOF\n");

test("le fichier est sauvegardé avant toute extraction, puis relié au bilan par UPDATE", async () => {
  const { pool, rows } = fakePool();
  const alerts: string[] = [];
  __setBloodSourceFileDepsForTest({ pool, alert: async (i) => { alerts.push(i); } });
  const events: string[] = [];

  // Simule le parcours d'une route : sauvegarde, extraction, création du bilan, liaison.
  const fileId = await saveBloodSourceFile({ email: "Client@Test.fr", fileName: "bilan.pdf", buffer: PDF, sourceRoute: "POST /test" });
  events.push("saved");
  assert.ok(fileId);
  assert.equal(rows.get(fileId!)!.status, "received");
  assert.equal(rows.get(fileId!)!.blood_test_id, null);
  assert.equal(rows.get(fileId!)!.email, "client@test.fr");
  events.push("extract");
  const linked = await updateBloodSourceFile(fileId, { bloodTestId: "bt-123", userId: "u-1" });
  assert.equal(linked, true);
  assert.equal(rows.get(fileId!)!.blood_test_id, "bt-123");
  assert.equal(rows.get(fileId!)!.status, "linked");
  assert.ok(Buffer.compare(rows.get(fileId!)!.data, PDF) === 0);
  assert.deepEqual(events, ["saved", "extract"]);
  assert.deepEqual(alerts, []);
  __setBloodSourceFileDepsForTest({});
});

test("le fichier reste en base quand le traitement échoue (status failed + motif)", async () => {
  const { pool, rows } = fakePool();
  __setBloodSourceFileDepsForTest({ pool, alert: async () => {} });
  const fileId = await saveBloodSourceFile({ email: "a@b.fr", userId: "u-9", fileName: "x.pdf", buffer: PDF, sourceRoute: "POST /test" });
  await markBloodSourceFileFailed(fileId, "valeur improbable");
  const row = rows.get(fileId!)!;
  assert.equal(row.status, "failed");
  assert.equal(row.status_note, "valeur improbable");
  assert.equal(row.email, "a@b.fr");
  assert.equal(row.user_id, "u-9");
  assert.equal(row.file_size, PDF.length);
  __setBloodSourceFileDepsForTest({});
});

test("une sauvegarde ratée ne lève jamais d'erreur et alerte l'admin", async () => {
  const { pool } = fakePool({ failInsert: true });
  const alerts: string[] = [];
  __setBloodSourceFileDepsForTest({ pool, alert: async (incident, details) => { alerts.push(`${incident}|${details}`); } });
  const id = await saveBloodSourceFile({ email: "a@b.fr", fileName: "x.pdf", buffer: PDF, sourceRoute: "POST /test" });
  assert.equal(id, null);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /NON sauvegardé/);
  assert.match(alerts[0], /a@b\.fr/);
  assert.equal(await updateBloodSourceFile(null, { bloodTestId: "x" }), false);
  __setBloodSourceFileDepsForTest({});
});

test("decodeBase64File accepte base64 brut et data URL", () => {
  const b64 = PDF.toString("base64");
  assert.deepEqual(decodeBase64File(b64), PDF);
  assert.deepEqual(decodeBase64File(`data:application/pdf;base64,${b64}`), PDF);
  assert.equal(decodeBase64File(""), null);
  assert.equal(decodeBase64File(undefined), null);
});

// Garde-fou de code : sur chaque route qui reçoit un PDF, la sauvegarde vient
// AVANT le parsing PDF, l'extraction, la validation et la création du bilan/rapport.
function handlerBody(source: string, route: string): string {
  const start = source.indexOf(`app.post("${route}"`);
  assert.ok(start >= 0, `route introuvable: ${route}`);
  const next = source.indexOf("app.post(", start + 10);
  return source.slice(start, next < 0 ? undefined : next);
}

const ROUTES: Array<[string, string]> = [
  ["server/blood-tests/routes.ts", "/api/admin/blood-tests/upload-for-user"],
  ["server/blood-tests/routes.ts", "/api/blood-tests/upload"],
  ["server/blood-analysis/routes.ts", "/api/blood-analysis/upload"],
  ["server/blood-analysis/routes.ts", "/api/blood-analysis/submit"],
  ["server/blood-analysis/routes.ts", "/api/blood-analysis/full-analysis"],
  ["server/blood-analysis/routes.ts", "/api/blood-analysis/comprehensive-report"],
];

for (const [file, route] of ROUTES) {
  test(`${route} sauvegarde le PDF avant extraction et le relie ensuite`, () => {
    const body = handlerBody(readFileSync(file, "utf8"), route);
    const save = body.indexOf("saveBloodSourceFile(");
    assert.ok(save > 0, "saveBloodSourceFile absent");
    for (const later of ["await pdf(", "extractMarkersFromPdfText(", "analyzeBloodwork(", "createBloodTest(", "createBloodReport(", "adjustUserCredits(", "getStripeClient", "getUncachableStripeClient("]) {
      const at = body.indexOf(later);
      if (at >= 0) assert.ok(save < at, `${later} arrive avant la sauvegarde`);
    }
    for (const create of ["createBloodTest(", "createBloodReport("]) {
      const at = body.indexOf(create);
      if (at >= 0) assert.ok(body.indexOf("updateBloodSourceFile(sourceFileId", at) > at, `pas de liaison après ${create}`);
    }
  });
}
