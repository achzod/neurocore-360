/**
 * Anabolic Code : persistance des achats (une ligne par checkout payé).
 *
 * La ligne est insérée une seule fois (ON CONFLICT DO NOTHING) : le webhook et
 * la page de retour peuvent se croiser, un seul des deux envoie l'email.
 */
import type { Pool } from "pg";

async function getPool(): Promise<Pool> {
  const { pool } = await import("../db");
  return pool;
}

export const normalizeEmail = (email: string) => String(email || "").trim().toLowerCase();

export const ANABOLIC_CODE_DDL = `
CREATE TABLE IF NOT EXISTS anabolic_code_purchases (
  id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_session_id varchar(255) NOT NULL UNIQUE,
  payment_id varchar(255),
  order_number varchar(32) NOT NULL,
  email varchar(255) NOT NULL,
  amount_cents integer NOT NULL,
  currency varchar(8) NOT NULL DEFAULT 'eur',
  delivery_email_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS anabolic_code_purchases_email_idx ON anabolic_code_purchases (email, created_at DESC);
`;

let tablesReady: Promise<void> | null = null;

export function ensureAnabolicCodeTables(): Promise<void> {
  if (!tablesReady) {
    tablesReady = (async () => {
      const pool = await getPool();
      await pool.query(ANABOLIC_CODE_DDL);
    })().catch((error) => {
      tablesReady = null;
      throw error;
    });
  }
  return tablesReady;
}

export interface AnabolicCodePurchaseInput {
  checkoutSessionId: string;
  paymentId: string | null;
  orderNumber: string;
  email: string;
  amountCents: number;
  currency: string;
}

export async function recordAnabolicCodePurchase(input: AnabolicCodePurchaseInput): Promise<{ created: boolean }> {
  const email = normalizeEmail(input.email);
  if (!email || !input.checkoutSessionId) throw new Error("ANABOLIC_CODE_PURCHASE_INVALID");
  await ensureAnabolicCodeTables();
  const pool = await getPool();
  const inserted = await pool.query(
    `INSERT INTO anabolic_code_purchases (checkout_session_id, payment_id, order_number, email, amount_cents, currency)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (checkout_session_id) DO NOTHING
     RETURNING id`,
    [input.checkoutSessionId, input.paymentId, input.orderNumber, email, input.amountCents, input.currency || "eur"],
  );
  return { created: (inserted.rowCount ?? 0) === 1 };
}

export async function markAnabolicCodeDeliveryEmailSent(checkoutSessionId: string): Promise<void> {
  await ensureAnabolicCodeTables();
  const pool = await getPool();
  await pool.query(`UPDATE anabolic_code_purchases SET delivery_email_sent_at = now() WHERE checkout_session_id = $1`, [checkoutSessionId]);
}

export interface AnabolicCodePurchaseRow {
  checkoutSessionId: string;
  orderNumber: string;
  email: string;
}

const toRow = (row: any): AnabolicCodePurchaseRow | null =>
  row ? { checkoutSessionId: row.checkout_session_id, orderNumber: row.order_number, email: row.email } : null;

export async function getAnabolicCodePurchase(checkoutSessionId: string, email: string): Promise<AnabolicCodePurchaseRow | null> {
  await ensureAnabolicCodeTables();
  const pool = await getPool();
  return toRow((await pool.query(
    `SELECT checkout_session_id, order_number, email FROM anabolic_code_purchases WHERE checkout_session_id = $1 AND email = $2`,
    [checkoutSessionId, normalizeEmail(email)],
  )).rows[0]);
}

export async function getLatestAnabolicCodePurchaseForEmail(email: string): Promise<AnabolicCodePurchaseRow | null> {
  await ensureAnabolicCodeTables();
  const pool = await getPool();
  return toRow((await pool.query(
    `SELECT checkout_session_id, order_number, email FROM anabolic_code_purchases WHERE email = $1 ORDER BY created_at DESC LIMIT 1`,
    [normalizeEmail(email)],
  )).rows[0]);
}
