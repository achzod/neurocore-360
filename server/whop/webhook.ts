/**
 * Webhooks Whop (spécification Standard Webhooks).
 *
 * Doc : https://docs.whop.com/developer/guides/webhooks.md
 *  - signature = base64(HMAC-SHA256(clé = octets UTF-8 du secret `ws_…` complet,
 *    message = `${webhook-id}.${webhook-timestamp}.${corps brut}`)),
 *    envoyée dans `webhook-signature: v1,<signature>` (plusieurs valeurs séparées par des espaces possibles) ;
 *  - rejet si l'horodatage s'écarte de plus de 5 minutes ;
 *  - livraison « au moins une fois », même `webhook-id` à chaque nouvelle tentative :
 *    on garde les ids traités EN BASE (table payment_webhook_events), pour que
 *    l'idempotence survive aux redéploiements Render.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const WHOP_WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export class WhopWebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WhopWebhookVerificationError";
  }
}

export interface WhopWebhookEvent<T = any> {
  id: string;
  type: string;
  api_version?: string;
  api_version_date?: string;
  timestamp?: string;
  account_id?: string;
  company_id?: string;
  data: T;
}

function header(headers: Record<string, unknown>, name: string): string {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (direct !== undefined) return Array.isArray(direct) ? String(direct[0] ?? "") : String(direct);
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  const value = key ? headers[key] : undefined;
  return Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "");
}

export function computeWhopSignature(secret: string, webhookId: string, timestamp: string, rawBody: string | Buffer): string {
  const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  return createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(`${webhookId}.${timestamp}.${body}`)
    .digest("base64");
}

/**
 * Vérifie la signature puis renvoie l'événement JSON. Lève
 * WhopWebhookVerificationError si quoi que ce soit ne colle pas.
 */
export function verifyWhopWebhook(
  rawBody: string | Buffer | undefined | null,
  headers: Record<string, unknown>,
  secret: string,
  options: { nowSeconds?: number; toleranceSeconds?: number } = {},
): WhopWebhookEvent {
  if (!secret) throw new WhopWebhookVerificationError("WHOP_WEBHOOK_SECRET manquant");
  if (rawBody === undefined || rawBody === null) throw new WhopWebhookVerificationError("Corps brut absent");
  const webhookId = header(headers, "webhook-id").trim();
  const timestamp = header(headers, "webhook-timestamp").trim();
  const signatureHeader = header(headers, "webhook-signature").trim();
  if (!webhookId || !timestamp || !signatureHeader) {
    throw new WhopWebhookVerificationError("En-têtes webhook-id / webhook-timestamp / webhook-signature manquants");
  }
  if (!/^\d+$/.test(timestamp)) throw new WhopWebhookVerificationError("Horodatage invalide");
  const tolerance = options.toleranceSeconds ?? WHOP_WEBHOOK_TOLERANCE_SECONDS;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (tolerance > 0 && Math.abs(now - Number(timestamp)) > tolerance) {
    throw new WhopWebhookVerificationError("Horodatage hors tolérance (5 min)");
  }
  const expected = Buffer.from(computeWhopSignature(secret, webhookId, timestamp, rawBody));
  const candidates = signatureHeader.split(/\s+/).map((part) => {
    const [version, signature] = part.split(",", 2);
    return version === "v1" && signature ? Buffer.from(signature) : null;
  }).filter((value): value is Buffer => Boolean(value));
  const valid = candidates.some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected));
  if (!valid) throw new WhopWebhookVerificationError("Signature invalide");
  const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  let event: WhopWebhookEvent;
  try {
    event = JSON.parse(body);
  } catch {
    throw new WhopWebhookVerificationError("JSON invalide");
  }
  if (!event || typeof event.type !== "string") throw new WhopWebhookVerificationError("Événement sans type");
  // L'id de l'enveloppe est l'id de message ; on garde l'en-tête comme référence.
  event.id = String(event.id || webhookId);
  return event;
}

// ---------------------------------------------------------------------------
// Journal d'idempotence en base
// ---------------------------------------------------------------------------

export interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

let tableEnsured = false;

export async function ensurePaymentWebhookEventsTable(pool: Queryable): Promise<void> {
  if (tableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      provider VARCHAR(20) NOT NULL,
      event_id VARCHAR(255) NOT NULL,
      event_type VARCHAR(100) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'processing',
      attempts INTEGER NOT NULL DEFAULT 0,
      payload JSONB,
      last_error TEXT,
      received_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
      processed_at TIMESTAMP,
      PRIMARY KEY (provider, event_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_status ON payment_webhook_events(provider, status, updated_at)`);
  tableEnsured = true;
}

export type WebhookClaim = "process" | "duplicate" | "in_progress";

/**
 * Réserve un événement. "duplicate" = déjà traité avec succès ; "in_progress" =
 * une autre livraison le traite depuis moins de 2 minutes. Un événement en
 * échec (ou bloqué depuis plus de 2 minutes) est repris.
 */
export async function claimWebhookEvent(
  pool: Queryable,
  provider: string,
  event: { id: string; type: string },
  payload: unknown,
): Promise<WebhookClaim> {
  await ensurePaymentWebhookEventsTable(pool);
  const inserted = await pool.query(
    `INSERT INTO payment_webhook_events (provider, event_id, event_type, status, attempts, payload)
     VALUES ($1, $2, $3, 'processing', 1, $4::jsonb)
     ON CONFLICT (provider, event_id) DO NOTHING
     RETURNING event_id`,
    [provider, event.id, event.type, JSON.stringify(payload ?? null)],
  );
  if ((inserted.rowCount ?? inserted.rows.length) > 0) return "process";
  const retaken = await pool.query(
    `UPDATE payment_webhook_events
        SET status = 'processing', attempts = attempts + 1, updated_at = NOW()
      WHERE provider = $1 AND event_id = $2
        AND (status = 'failed' OR (status = 'processing' AND updated_at < NOW() - INTERVAL '2 minutes'))
      RETURNING event_id`,
    [provider, event.id],
  );
  if ((retaken.rowCount ?? retaken.rows.length) > 0) return "process";
  const current = await pool.query(
    `SELECT status FROM payment_webhook_events WHERE provider = $1 AND event_id = $2`,
    [provider, event.id],
  );
  return current.rows[0]?.status === "processed" ? "duplicate" : "in_progress";
}

export async function markWebhookEventProcessed(pool: Queryable, provider: string, eventId: string): Promise<void> {
  await pool.query(
    `UPDATE payment_webhook_events
        SET status = 'processed', processed_at = NOW(), updated_at = NOW(), last_error = NULL
      WHERE provider = $1 AND event_id = $2`,
    [provider, eventId],
  );
}

export async function markWebhookEventFailed(pool: Queryable, provider: string, eventId: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await pool.query(
    `UPDATE payment_webhook_events
        SET status = 'failed', last_error = $3, updated_at = NOW()
      WHERE provider = $1 AND event_id = $2`,
    [provider, eventId, message.slice(0, 2000)],
  );
}

/** Événements en échec à rejouer (le webhook a déjà répondu 200 à Whop). */
export async function listFailedWebhookEvents(
  pool: Queryable,
  provider: string,
  options: { maxAttempts?: number; limit?: number } = {},
): Promise<Array<{ event_id: string; event_type: string; payload: any; attempts: number }>> {
  await ensurePaymentWebhookEventsTable(pool);
  const result = await pool.query(
    `SELECT event_id, event_type, payload, attempts
       FROM payment_webhook_events
      WHERE provider = $1
        AND attempts < $2
        AND (status = 'failed' OR (status = 'processing' AND updated_at < NOW() - INTERVAL '10 minutes'))
      ORDER BY received_at ASC
      LIMIT $3`,
    [provider, options.maxAttempts ?? 6, options.limit ?? 20],
  );
  return result.rows;
}
