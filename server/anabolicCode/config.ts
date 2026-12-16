/**
 * Ebook « Anabolic Code » (PDF, 59 € TTC) : configuration et règles pures.
 *
 * Offre reprise de la boutique achzodcoaching.com (Webflow) le 16/12/2026.
 * Le PDF reste stocké sur le disque du serveur de paiement coaching
 * (achzod-klarna-checkout, /var/data/ebooks/anabolic-code.pdf, ~300 Mo) :
 * Apex vérifie l'achat puis redirige vers un lien signé de ce serveur, au même
 * format que celui qu'il envoie à ses propres acheteurs.
 *
 * Aucun accès DB, réseau ou disque ici, pour rester testable avec node:test.
 */
import crypto from "node:crypto";

export const ANABOLIC_CODE_PLAN_TYPE = "ANABOLIC_CODE" as const;
export const ANABOLIC_CODE_AMOUNT_CENTS = 5900;
export const ANABOLIC_CODE_PRICE_LABEL = "59 €";
export const ANABOLIC_CODE_TITLE =
  "Anabolic Code : la science interdite de l'HGH, de l'IGF-1 et des peptides au service de ta mutation corporelle";
export const ANABOLIC_CODE_PRODUCT_NAME = "Ebook Anabolic Code";
export const ANABOLIC_CODE_OFFER_PATH = "/offers/anabolic-code";
export const ANABOLIC_CODE_THANKS_PATH = "/anabolic-code/merci";
/** Version du texte d'accord (livraison immédiate + renonciation au droit de rétractation). */
export const ANABOLIC_CODE_CONSENT_VERSION = "anabolic-code-digital-v1";
export const ANABOLIC_CODE_COVER_URL =
  "https://cdn.prod.website-files.com/5fd0a9c447b7bb9814a00d71/6851ebc888d485c358317cfe_Ebook%20Anabolic%20Code%20Cover-min.jpg";
export const ANABOLIC_CODE_PAGES = 278;

/** Serveur coaching qui héberge le PDF (route GET /download/anabolic-code?token=…). */
export const ANABOLIC_CODE_DEFAULT_DOWNLOAD_BASE_URL = "https://achzod-klarna-checkout.onrender.com";
export const ANABOLIC_CODE_REMOTE_SLUG = "anabolic-code";
/** Durée du lien signé côté serveur coaching, généré à chaque clic depuis Apex. */
export const ANABOLIC_CODE_REMOTE_LINK_TTL_SECONDS = 6 * 60 * 60;

export function anabolicCodeOrderNumber(checkoutId: string): string {
  const tail = String(checkoutId || "").replace(/[^A-Za-z0-9]/g, "").slice(-8).toUpperCase();
  return `AC-${tail || "00000000"}`;
}

export function getAnabolicCodeAdminEmail(env: NodeJS.ProcessEnv = process.env): string {
  return String(env.ADMIN_NOTIF_EMAIL || env.ADMIN_NOTIFICATION_EMAIL || "coaching@achzodcoaching.com").trim();
}

export function anabolicCodeRemoteSecret(env: NodeJS.ProcessEnv = process.env): string {
  return String(env.ANABOLIC_CODE_DOWNLOAD_TOKEN_SECRET || "").trim();
}

/**
 * Lien signé du serveur coaching (même format que ebook-downloads.js :
 * payload base64url {v:1, slug, email, orderId, iat, exp} + HMAC-SHA256 base64url).
 * Retourne null si le secret partagé n'est pas configuré.
 */
export function buildAnabolicCodeRemoteDownloadUrl(
  input: { email: string; orderNumber: string; now?: Date; ttlSeconds?: number },
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const secret = anabolicCodeRemoteSecret(env);
  if (!secret) return null;
  const base = String(env.ANABOLIC_CODE_DOWNLOAD_BASE_URL || ANABOLIC_CODE_DEFAULT_DOWNLOAD_BASE_URL).trim().replace(/\/+$/, "");
  const iat = Math.floor((input.now || new Date()).getTime() / 1000);
  const payload = {
    v: 1,
    slug: ANABOLIC_CODE_REMOTE_SLUG,
    email: String(input.email || "").trim().toLowerCase() || undefined,
    orderId: String(input.orderNumber || "").trim() || undefined,
    iat,
    exp: iat + (input.ttlSeconds || ANABOLIC_CODE_REMOTE_LINK_TTL_SECONDS),
  };
  const payloadPart = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(payloadPart).digest("base64url");
  const url = new URL(`/download/${ANABOLIC_CODE_REMOTE_SLUG}`, base);
  url.searchParams.set("token", `${payloadPart}.${signature}`);
  return url.toString();
}

export const ANABOLIC_CODE_BRAND = {
  yellow: "#FCDD00",
  black: "#15130E",
  ink: "#15130E",
  muted: "#5F5A4E",
  paper: "#FFFDF7",
  soft: "#F7F4EC",
  line: "#E7E1D2",
} as const;
