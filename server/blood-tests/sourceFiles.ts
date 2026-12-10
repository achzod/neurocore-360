import { createHash, randomUUID } from "node:crypto";

// 2026-12-10 (Aymeric P.): le PDF d'analyses n'était jamais conservé (upload
// multer en mémoire, seul le texte extrait par l'IA restait). Impossible de
// vérifier les valeurs après coup. Chaque PDF uploadé est désormais gardé en
// base (pas de stockage objet sur ce service), avec son texte extrait, et
// relié au bilan (blood_tests) ou au rapport (blood_reports).

// 2026-12-10 (suite) : le PDF est désormais sauvegardé DÈS sa réception, avant
// toute extraction, validation ou appel IA, puis relié au bilan / rapport par
// UPDATE une fois l'id connu. Si le traitement échoue, la ligne reste en base
// (status = "failed" + motif). Une sauvegarde ratée ne bloque jamais le client :
// erreur loggée en clair + alerte admin.

type QueryablePool = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };
type AlertFn = (incident: string, details: string) => Promise<unknown>;

let tableReady: Promise<void> | null = null;
let poolOverride: QueryablePool | null = null;
let alertOverride: AlertFn | null = null;

/** Test hook: inject a fake pool / alert sender. Pass nulls to reset. */
export function __setBloodSourceFileDepsForTest(deps: { pool?: QueryablePool | null; alert?: AlertFn | null }) {
  poolOverride = deps.pool ?? null;
  alertOverride = deps.alert ?? null;
  tableReady = null;
}

async function getPool(): Promise<QueryablePool> {
  if (poolOverride) return poolOverride;
  const { pool } = await import("../db.js");
  return pool as unknown as QueryablePool;
}

async function alertAdmin(incident: string, details: string): Promise<void> {
  try {
    if (alertOverride) {
      await alertOverride(incident, details);
      return;
    }
    const { sendOperationalAlertEmail } = await import("../emailService.js");
    await sendOperationalAlertEmail(incident, details);
  } catch (error: any) {
    console.error(`[BloodSourceFile] ALERTE ADMIN IMPOSSIBLE (${incident}): ${error?.message || error}`);
  }
}

/** Decodes a raw or data-URL base64 payload. Returns null when nothing usable. */
export function decodeBase64File(payload: unknown): Buffer | null {
  if (typeof payload !== "string" || !payload.trim()) return null;
  const raw = payload.includes(",") ? payload.split(",").slice(1).join(",") : payload;
  try {
    const buffer = Buffer.from(raw.trim(), "base64");
    return buffer.length ? buffer : null;
  } catch {
    return null;
  }
}


export function ensureBloodSourceFilesTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      const pool = await getPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS blood_source_files (
          id TEXT PRIMARY KEY,
          blood_test_id TEXT,
          blood_report_id TEXT,
          user_id TEXT,
          email TEXT,
          file_name TEXT,
          mime_type TEXT,
          file_size INTEGER,
          sha256 TEXT NOT NULL,
          data BYTEA NOT NULL,
          pdf_text TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await pool.query(`ALTER TABLE blood_source_files ADD COLUMN IF NOT EXISTS source_route TEXT`);
      await pool.query(`ALTER TABLE blood_source_files ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'received'`);
      await pool.query(`ALTER TABLE blood_source_files ADD COLUMN IF NOT EXISTS status_note TEXT`);
      await pool.query(`ALTER TABLE blood_source_files ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_test_idx ON blood_source_files (blood_test_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_report_idx ON blood_source_files (blood_report_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_user_idx ON blood_source_files (user_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_email_idx ON blood_source_files (email)`);
    })().catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  return tableReady;
}

export interface SaveBloodSourceFileInput {
  bloodTestId?: string | null;
  bloodReportId?: string | null;
  userId?: string | null;
  email?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  buffer: Buffer;
  pdfText?: string | null;
  /** Route that received the file, e.g. "POST /api/blood-tests/upload". */
  sourceRoute?: string | null;
}

/**
 * Saves the uploaded file. Call it as soon as the file is received, before any
 * parsing. Never throws: a storage failure must not block the client; it is
 * logged and the admin is alerted. One retry on failure.
 */
export async function saveBloodSourceFile(input: SaveBloodSourceFileInput): Promise<string | null> {
  if (!input || !input.buffer || !input.buffer.length) return null;
  const id = randomUUID();
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  let lastError: any = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await ensureBloodSourceFilesTable();
      const pool = await getPool();
      await pool.query(
        `INSERT INTO blood_source_files
          (id, blood_test_id, blood_report_id, user_id, email, file_name, mime_type, file_size, sha256, data, pdf_text, source_route, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'received')
         ON CONFLICT (id) DO NOTHING`,
        [
          id,
          input.bloodTestId || null,
          input.bloodReportId || null,
          input.userId || null,
          input.email ? String(input.email).trim().toLowerCase() : null,
          input.fileName || null,
          input.mimeType || "application/pdf",
          input.buffer.length,
          sha256,
          input.buffer,
          input.pdfText ? String(input.pdfText).slice(0, 500_000) : null,
          input.sourceRoute || null,
        ],
      );
      console.log(`[BloodSourceFile] Stored ${id} ${input.fileName || "pdf"} (${input.buffer.length} bytes, sha256=${sha256.slice(0, 12)}) route=${input.sourceRoute || "-"} email=${input.email || "-"}`);
      return id;
    } catch (error: any) {
      lastError = error;
      tableReady = null;
    }
  }
  const message = lastError?.message || String(lastError);
  console.error(`[BloodSourceFile] ECHEC SAUVEGARDE PDF client (le traitement continue) route=${input.sourceRoute || "-"} email=${input.email || "-"} user=${input.userId || "-"} fichier=${input.fileName || "-"} taille=${input.buffer.length} sha256=${sha256}: ${message}`);
  await alertAdmin(
    "PDF bilan sanguin NON sauvegardé",
    [
      `Route : ${input.sourceRoute || "inconnue"}`,
      `Email : ${input.email || "inconnu"}`,
      `Utilisateur : ${input.userId || "inconnu"}`,
      `Fichier : ${input.fileName || "inconnu"} (${input.buffer.length} octets, sha256 ${sha256})`,
      `Erreur : ${message}`,
      "Le client n'a pas été bloqué. Récupère le PDF auprès de lui si besoin.",
    ].join("\n"),
  );
  return null;
}

export interface UpdateBloodSourceFileInput {
  bloodTestId?: string | null;
  bloodReportId?: string | null;
  userId?: string | null;
  email?: string | null;
  pdfText?: string | null;
  status?: "received" | "linked" | "failed" | null;
  statusNote?: string | null;
}

/** Links a saved file to its bilan / rapport, or records why processing failed. Never throws. */
export async function updateBloodSourceFile(fileId: string | null | undefined, patch: UpdateBloodSourceFileInput): Promise<boolean> {
  if (!fileId) return false;
  try {
    await ensureBloodSourceFilesTable();
    const pool = await getPool();
    const status = patch.status || (patch.bloodTestId || patch.bloodReportId ? "linked" : null);
    const result = await pool.query(
      `UPDATE blood_source_files SET
          blood_test_id = COALESCE($2, blood_test_id),
          blood_report_id = COALESCE($3, blood_report_id),
          user_id = COALESCE($4, user_id),
          email = COALESCE($5, email),
          pdf_text = COALESCE($6, pdf_text),
          status = COALESCE($7, status),
          status_note = COALESCE($8, status_note),
          updated_at = NOW()
        WHERE id = $1`,
      [
        fileId,
        patch.bloodTestId || null,
        patch.bloodReportId || null,
        patch.userId || null,
        patch.email ? String(patch.email).trim().toLowerCase() : null,
        patch.pdfText ? String(patch.pdfText).slice(0, 500_000) : null,
        status,
        patch.statusNote ? String(patch.statusNote).slice(0, 2_000) : null,
      ],
    );
    return (result.rowCount ?? 0) > 0;
  } catch (error: any) {
    console.error(`[BloodSourceFile] Update failed for ${fileId}: ${error?.message || error}`);
    return false;
  }
}

/** Shorthand: the processing of this file failed (file stays in base). */
export function markBloodSourceFileFailed(fileId: string | null | undefined, reason: string, extra: Omit<UpdateBloodSourceFileInput, "status" | "statusNote"> = {}) {
  return updateBloodSourceFile(fileId, { ...extra, status: "failed", statusNote: reason });
}

export async function listBloodSourceFiles(key: { bloodTestId?: string; bloodReportId?: string }) {
  await ensureBloodSourceFilesTable();
  const pool = await getPool();
  const { rows } = await pool.query(
    `SELECT id, blood_test_id, blood_report_id, user_id, email, file_name, mime_type, file_size, sha256, source_route, status, status_note, created_at,
            length(pdf_text) AS text_length
       FROM blood_source_files
      WHERE ($1::text IS NOT NULL AND blood_test_id = $1) OR ($2::text IS NOT NULL AND blood_report_id = $2)
      ORDER BY created_at DESC`,
    [key.bloodTestId || null, key.bloodReportId || null],
  );
  return rows;
}

export async function getBloodSourceFile(fileId: string) {
  await ensureBloodSourceFilesTable();
  const pool = await getPool();
  const { rows } = await pool.query(`SELECT * FROM blood_source_files WHERE id = $1`, [fileId]);
  return rows[0] || null;
}

export async function listBloodSourceFilesByEmail(email: string) {
  await ensureBloodSourceFilesTable();
  const pool = await getPool();
  const { rows } = await pool.query(
    `SELECT id, blood_test_id, blood_report_id, user_id, email, file_name, mime_type, file_size, sha256, source_route, status, status_note, created_at,
            length(pdf_text) AS text_length
       FROM blood_source_files
      WHERE email = $1
      ORDER BY created_at DESC
      LIMIT 200`,
    [String(email).trim().toLowerCase()],
  );
  return rows;
}
