import { createHash, randomUUID } from "node:crypto";

// 2026-12-10 (Aymeric P.): le PDF d'analyses n'était jamais conservé (upload
// multer en mémoire, seul le texte extrait par l'IA restait). Impossible de
// vérifier les valeurs après coup. Chaque PDF uploadé est désormais gardé en
// base (pas de stockage objet sur ce service), avec son texte extrait, et
// relié au bilan (blood_tests) ou au rapport (blood_reports).

let tableReady: Promise<void> | null = null;

async function getPool() {
  const { pool } = await import("../db.js");
  return pool;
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
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_test_idx ON blood_source_files (blood_test_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_report_idx ON blood_source_files (blood_report_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS blood_source_files_user_idx ON blood_source_files (user_id)`);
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
}

/** Saves the uploaded PDF. Never throws: a storage failure must not block the client. */
export async function saveBloodSourceFile(input: SaveBloodSourceFileInput): Promise<string | null> {
  try {
    if (!input.buffer || !input.buffer.length) return null;
    await ensureBloodSourceFilesTable();
    const pool = await getPool();
    const id = randomUUID();
    const sha256 = createHash("sha256").update(input.buffer).digest("hex");
    await pool.query(
      `INSERT INTO blood_source_files
        (id, blood_test_id, blood_report_id, user_id, email, file_name, mime_type, file_size, sha256, data, pdf_text)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        id,
        input.bloodTestId || null,
        input.bloodReportId || null,
        input.userId || null,
        input.email || null,
        input.fileName || null,
        input.mimeType || "application/pdf",
        input.buffer.length,
        sha256,
        input.buffer,
        input.pdfText ? String(input.pdfText).slice(0, 500_000) : null,
      ],
    );
    console.log(`[BloodSourceFile] Stored ${input.fileName || "pdf"} (${input.buffer.length} bytes, sha256=${sha256.slice(0, 12)}) test=${input.bloodTestId || "-"} report=${input.bloodReportId || "-"}`);
    return id;
  } catch (error: any) {
    console.error(`[BloodSourceFile] Store failed for test=${input.bloodTestId || "-"} report=${input.bloodReportId || "-"}: ${error?.message || error}`);
    return null;
  }
}

export async function listBloodSourceFiles(key: { bloodTestId?: string; bloodReportId?: string }) {
  await ensureBloodSourceFilesTable();
  const pool = await getPool();
  const { rows } = await pool.query(
    `SELECT id, blood_test_id, blood_report_id, user_id, email, file_name, mime_type, file_size, sha256, created_at,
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
