/**
 * Anabolic Code : email de livraison (acheteur) et notification admin.
 * Même gabarit clair AchZod que le Guide Peptides.
 */
import { ANABOLIC_CODE_BRAND as C, ANABOLIC_CODE_OFFER_PATH, ANABOLIC_CODE_PAGES } from "./config";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);

const LOGO_PATH = "/images/formcheck/achzod-logo-email.png";

function logoUrlFrom(anyLinkOnSite: string): string | null {
  try {
    return `${new URL(anyLinkOnSite).origin}${LOGO_PATH}`;
  } catch {
    return null;
  }
}

function wrapEmail(title: string, bodyHtml: string, logoUrl: string | null): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="color-scheme" content="light only"/></head>
<body style="margin:0;padding:0;background:${C.soft};font-family:Helvetica,Arial,sans-serif;color:${C.ink};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${C.paper};border-radius:8px;overflow:hidden;border:1px solid ${C.line};">
<tr><td style="background:${C.yellow};padding:16px 24px;">${logoUrl
  ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:middle;"><img src="${esc(logoUrl)}" width="124" height="32" alt="ACHZOD" style="display:block;border:0;outline:none;height:32px;width:124px;"/></td><td align="right" style="vertical-align:middle;font-weight:900;letter-spacing:2px;color:${C.black};font-size:13px;">ANABOLIC CODE</td></tr></table>`
  : `<span style="font-weight:900;letter-spacing:2px;color:${C.black};font-size:14px;">ACHZOD · ANABOLIC CODE</span>`}</td></tr>
<tr><td style="padding:24px;">
<h1 style="margin:0 0 14px;font-size:21px;color:${C.black};">${esc(title)}</h1>
<div style="font-size:15px;line-height:1.6;color:${C.ink};">${bodyHtml}</div>
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid ${C.line};font-size:12px;line-height:1.5;color:${C.muted};">AchZod · ApexLabs. Contenu éducatif. Cet ebook ne constitue pas un avis médical.</td></tr>
</table></td></tr></table></body></html>`;
}

export interface AnabolicCodeDeliveryEmailInput {
  downloadUrl: string;
  orderNumber: string;
  ttlDays: number;
  baseUrl: string;
}

/** Email envoyé après paiement (et au renvoi du lien). */
export function buildAnabolicCodeDeliveryEmail(input: AnabolicCodeDeliveryEmailInput, opts: { resend?: boolean } = {}) {
  const subject = opts.resend ? "Anabolic Code : ton nouveau lien de téléchargement" : "Ton ebook Anabolic Code est prêt à télécharger";
  const offerUrl = `${input.baseUrl.replace(/\/+$/, "")}${ANABOLIC_CODE_OFFER_PATH}`;
  const cta = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 10px;"><tr><td style="background:${C.black};border-radius:6px;"><a href="${esc(input.downloadUrl)}" style="display:inline-block;padding:14px 24px;color:${C.yellow};font-weight:800;text-decoration:none;font-size:15px;">Télécharger mon ebook (PDF)</a></td></tr></table>`;
  const html = wrapEmail(
    opts.resend ? "Voici ton nouveau lien" : "Merci, ton ebook est là",
    `<p>${opts.resend ? "Comme demandé, voici un nouveau lien pour télécharger" : "Merci pour ta confiance. Ton exemplaire de"} <strong>Anabolic Code</strong>${opts.resend ? "." : ` t'attend : un PDF de ${ANABOLIC_CODE_PAGES} pages, à lire sur ton téléphone ou ton ordinateur et à garder à vie.`}</p>
     <p style="margin:0 0 4px;">Ton numéro de commande : <strong>${esc(input.orderNumber)}</strong></p>
     ${cta}
     <p style="font-size:14px;color:${C.muted};">Le fichier est lourd (environ 300 Mo) : télécharge-le de préférence en Wi-Fi, puis enregistre-le sur ton appareil.</p>
     <p style="font-size:14px;color:${C.muted};">Ce lien est privé et valable ${input.ttlDays} jours, tu peux t'en servir autant de fois que tu veux. Lien expiré ? Redemande-le sur <a href="${esc(offerUrl)}" style="color:${C.black};font-weight:700;">la page de l'ebook</a> avec ton email d'achat.</p>
     <p style="font-size:13px;color:${C.muted};">Licence personnelle : le fichier est réservé à ton usage, merci de ne pas le partager.</p>
     <p style="margin-top:18px;">Bonne lecture,<br/><strong>Ach</strong></p>`,
    logoUrlFrom(input.downloadUrl),
  );
  const text = [
    opts.resend
      ? "Voici ton nouveau lien pour télécharger Anabolic Code."
      : `Merci pour ta confiance. Ton exemplaire de Anabolic Code t'attend : un PDF de ${ANABOLIC_CODE_PAGES} pages, à lire sur ton téléphone ou ton ordinateur et à garder à vie.`,
    `Numéro de commande : ${input.orderNumber}`,
    `Télécharger l'ebook (PDF) : ${input.downloadUrl}`,
    "Le fichier est lourd (environ 300 Mo) : télécharge-le de préférence en Wi-Fi.",
    `Ce lien est privé et valable ${input.ttlDays} jours, téléchargeable autant de fois que tu veux. Lien expiré ? Redemande-le sur ${offerUrl} avec ton email d'achat.`,
    "Contenu éducatif, ne constitue pas un avis médical. Licence personnelle, merci de ne pas partager le fichier.",
    "Bonne lecture,\nAch",
  ].join("\n\n");
  return { subject, html, text };
}

/** Notification au propriétaire à chaque vente. */
export function buildAnabolicCodeAdminSaleEmail(input: {
  email: string;
  orderNumber: string;
  amountCents: number;
  currency: string;
  checkoutSessionId: string;
  deliveryEmailSent: boolean;
}) {
  const amount = `${(input.amountCents / 100).toFixed(2).replace(".", ",")} ${input.currency.toUpperCase()}`;
  const isTest = String(input.checkoutSessionId || "").startsWith("cs_test_");
  const subject = `${isTest ? "[TEST, pas une vente] " : ""}[ApexLabs] Nouvel achat Anabolic Code : ${input.email}`;
  const rows: Array<[string, string]> = [
    ["Client", input.email],
    ["Commande", input.orderNumber],
    ["Montant", amount],
    [String(input.checkoutSessionId || "").startsWith("cs_") ? "Session Stripe" : "Checkout Whop", input.checkoutSessionId],
    ["Email de livraison", input.deliveryEmailSent ? "envoyé" : "NON envoyé, à renvoyer"],
  ];
  const html = wrapEmail(
    isTest ? "Achat de test Anabolic Code (aucun paiement)" : "Nouvel achat Anabolic Code",
    `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;">${rows
      .map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:${C.muted};">${esc(k)}</td><td style="padding:4px 0;font-weight:700;">${esc(v)}</td></tr>`)
      .join("")}</table>`,
    null,
  );
  const text = `${isTest ? "TEST : session de test, aucun paiement, ne compte pas comme une vente.\n\n" : ""}${rows.map(([k, v]) => `${k} : ${v}`).join("\n")}`;
  return { subject, html, text };
}
