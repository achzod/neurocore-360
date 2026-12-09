/**
 * Alimentation automatique de la liste SendPulse principale « My emails »
 * (carnet 128647) avec chaque lead et chaque client Apex (demandé par Achzod,
 * 2026-12-09 : « Règle l'alimentation automatique »).
 *
 * Règles :
 * - fire-and-forget : l'appelant ne fait jamais `await` sur le résultat
 *   (utiliser `queueSendPulseListSync`), timeout court, erreurs seulement
 *   journalisées. Une panne SendPulse ne casse jamais une route publique.
 * - une adresse présente dans la liste de suppression Apex
 *   (table email_unsubscribes : désinscription, plainte spam, hard bounce)
 *   n'est jamais ajoutée ;
 * - les adresses de test internes (QA) et les pseudo-adresses ne partent pas ;
 * - désactivé si SENDPULSE_LIST_SYNC_ENABLED=0 ou si aucun identifiant
 *   SendPulse n'est configuré.
 *
 * Variables du carnet : `Name` (prénom) et `source`
 * (apex_discovery, apex_prepeptides, apex_whatsapp_lead, apex_compte,
 * apex_achat_<offre>...).
 */

export const MY_EMAILS_BOOK_ID = "128647";
const DEFAULT_TIMEOUT_MS = 6000;

export interface SendPulseListSyncDeps {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  isSuppressed?: (email: string) => Promise<boolean>;
  now?: () => number;
}

export type SendPulseListSyncResult =
  | { status: "added" }
  | { status: "skipped"; reason: string }
  | { status: "error"; reason: string };

let cachedToken: { value: string; expiresAt: number } | null = null;

/** Pour les tests. */
export function resetSendPulseListSyncTokenCache(): void {
  cachedToken = null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeListEmail(raw: unknown): string | null {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  if (email.includes("::")) return null; // clés de stockage internes (peptides-preview::...)
  return email;
}

export function isInternalTestEmail(email: string): boolean {
  return /(@example\.(com|org|net)$|@test\.(com|local)$|\+qa@|@mailinator\.)/.test(email);
}

export function cleanSourceTag(raw: unknown): string {
  const value = String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return value || "apex";
}

export function cleanFirstName(raw: unknown): string {
  return String(raw ?? "").replace(/[\r\n\t<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

async function getBearer(
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>,
  now: number,
  timeoutMs: number,
): Promise<string | null> {
  const apiKey = String(env.SENDPULSE_API_KEY || "").trim();
  if (apiKey) return apiKey;
  const clientId = String(env.SENDPULSE_USER_ID || env.SENDPULSE_API_USER_ID || "").trim();
  const clientSecret = String(env.SENDPULSE_SECRET || env.SENDPULSE_API_SECRET || "").trim();
  if (!clientId || !clientSecret) return null;
  if (cachedToken && now < cachedToken.expiresAt) return cachedToken.value;
  const response = await fetchImpl("https://api.sendpulse.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`SENDPULSE_AUTH_${response.status}`);
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("SENDPULSE_AUTH_NO_TOKEN");
  const ttlSeconds = Math.min(Number(data.expires_in) || 3600, 3600);
  cachedToken = { value: data.access_token, expiresAt: now + Math.max(60, ttlSeconds - 60) * 1000 };
  return cachedToken.value;
}

async function defaultIsSuppressed(email: string): Promise<boolean> {
  const { pool } = await import("./db");
  const result = await pool.query(
    "SELECT 1 FROM email_unsubscribes WHERE LOWER(email) = $1 LIMIT 1",
    [email],
  );
  return (result.rows?.length ?? 0) > 0;
}

export async function syncContactToMyEmails(
  input: { email: unknown; firstName?: unknown; source: string; onlyIfNew?: boolean },
  deps: SendPulseListSyncDeps = {},
): Promise<SendPulseListSyncResult> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ? deps.now() : Date.now();
  if (env.SENDPULSE_LIST_SYNC_ENABLED === "0") return { status: "skipped", reason: "disabled" };
  const email = normalizeListEmail(input.email);
  if (!email) return { status: "skipped", reason: "invalid_email" };
  if (isInternalTestEmail(email)) return { status: "skipped", reason: "test_email" };
  const bookId = String(env.SENDPULSE_MY_EMAILS_BOOK_ID || MY_EMAILS_BOOK_ID).trim();
  const timeoutMs = Number(env.SENDPULSE_LIST_SYNC_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
  try {
    const suppressed = await (deps.isSuppressed ?? defaultIsSuppressed)(email);
    if (suppressed) return { status: "skipped", reason: "suppressed" };
    const bearer = await getBearer(fetchImpl, env, now, timeoutMs);
    if (!bearer) return { status: "skipped", reason: "no_credentials" };
    if (input.onlyIfNew) {
      // Contact déjà dans le carnet (abonné ou désinscrit) : on n'y touche pas.
      // Ré-ajouter un contact existant relance l'automatisation SendPulse
      // « Free Ebook » du carnet, qui peut lui renvoyer un mail (vu le 2026-12-09).
      const lookup = await fetchImpl(
        `https://api.sendpulse.com/addressbooks/${encodeURIComponent(bookId)}/emails/${encodeURIComponent(email)}`,
        { headers: { Authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(timeoutMs) },
      );
      if (lookup.status === 200) return { status: "skipped", reason: "already_in_list" };
      if (lookup.status !== 404) return { status: "error", reason: `lookup_http_${lookup.status}` };
    }
    const variables: Record<string, string> = { source: cleanSourceTag(input.source) };
    const firstName = cleanFirstName(input.firstName);
    if (firstName) variables.Name = firstName;
    const response = await fetchImpl(`https://api.sendpulse.com/addressbooks/${encodeURIComponent(bookId)}/emails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ emails: [{ email, variables }] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 401) cachedToken = null;
    if (!response.ok) return { status: "error", reason: `http_${response.status}` };
    const data = (await response.json().catch(() => ({}))) as { result?: boolean };
    if (data.result !== true) return { status: "error", reason: "result_false" };
    return { status: "added" };
  } catch (error: any) {
    return { status: "error", reason: String(error?.name === "TimeoutError" ? "timeout" : error?.message || error).slice(0, 120) };
  }
}

/**
 * Point d'entrée des routes : ne bloque jamais, ne lève jamais.
 * Journalise sans l'adresse complète (domaine seulement).
 */
export function queueSendPulseListSync(input: { email: unknown; firstName?: unknown; source: string; onlyIfNew?: boolean }): void {
  try {
    void syncContactToMyEmails(input)
      .then((result) => {
        const domain = String(input.email ?? "").split("@")[1] || "?";
        if (result.status === "error") {
          console.error(`[SendPulseListSync] ${input.source} @${domain} échec: ${result.reason}`);
        } else if (result.status === "added") {
          console.log(`[SendPulseListSync] ${input.source} @${domain} ajouté à My emails`);
        } else if (result.reason !== "invalid_email") {
          console.log(`[SendPulseListSync] ${input.source} @${domain} ignoré: ${result.reason}`);
        }
      })
      .catch((error) => console.error("[SendPulseListSync] erreur inattendue:", error?.message || error));
  } catch (error: any) {
    console.error("[SendPulseListSync] erreur inattendue:", error?.message || error);
  }
}
