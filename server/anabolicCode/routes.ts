/**
 * Anabolic Code (ebook PDF, 59 € TTC) : checkout (Whop si PAYMENT_PROVIDER=whop,
 * sinon Stripe), livraison par email, téléchargement privé par lien signé Apex
 * (30 jours, retéléchargeable) qui redirige vers le PDF hébergé par le serveur
 * de paiement coaching (même fichier que pour les acheteurs Webflow).
 *
 * Même schéma que le Guide Peptides : pas de compte, metadata.planType sur la
 * session, livraison déclenchée par le webhook ET par la page de retour
 * (idempotente sur la session).
 */
import type { Express, Request, Response } from "express";
import type Stripe from "stripe";
import { ANABOLIC_CODE_DOWNLOAD_TTL_DAYS, signAnabolicCodeDownloadToken, verifyAnabolicCodeDownloadToken } from "../auth";
import { createRateLimiter } from "../middleware/rateLimit";
import { createCheckoutSessionWithPaymentMethodFallback } from "../stripeCheckoutPaymentMethods";
import { isStripeCheckoutPaid } from "../stripePurchaseTracking";
import { isWhopPaymentProvider } from "../whop/config";
import { startWhopCheckout } from "../whop/checkout";
import { isWhopCheckoutRef } from "../whop/checkoutRefs";
import { resolveWhopReturnSession } from "../whop/returnSession";
import {
  ANABOLIC_CODE_AMOUNT_CENTS,
  ANABOLIC_CODE_CONSENT_VERSION,
  ANABOLIC_CODE_OFFER_PATH,
  ANABOLIC_CODE_PLAN_TYPE,
  ANABOLIC_CODE_PRODUCT_NAME,
  ANABOLIC_CODE_THANKS_PATH,
  anabolicCodeOrderNumber,
  buildAnabolicCodeRemoteDownloadUrl,
  getAnabolicCodeAdminEmail,
} from "./config";
import { buildAnabolicCodeAdminSaleEmail, buildAnabolicCodeDeliveryEmail } from "./emails";
import * as store from "./store";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SESSION_RE = /^cs_(test|live)_[A-Za-z0-9]+$/;

export function getAnabolicCodeBaseUrl(): string {
  const raw = process.env.PUBLIC_BASE_URL || process.env.APP_URL || process.env.RENDER_EXTERNAL_URL
    || (process.env.NODE_ENV === "production" ? "https://apexlabs.achzodcoaching.com" : `http://localhost:${process.env.PORT || 5000}`);
  return raw.replace(/\/+$/, "");
}

export function anabolicCodeDownloadUrl(baseUrl: string, email: string, sessionId: string): string {
  const token = signAnabolicCodeDownloadToken(email, sessionId);
  return `${baseUrl.replace(/\/+$/, "")}/api/anabolic-code/download?token=${encodeURIComponent(token)}`;
}

async function dbPool() {
  const { pool } = await import("../db");
  return pool;
}

async function stripeClient(): Promise<Stripe> {
  const { getUncachableStripeClient } = await import("../stripeClient");
  return getUncachableStripeClient();
}

async function sendMail(input: Parameters<typeof import("../emailService").sendAnabolicCodeTransactionalEmail>[0]) {
  const { sendAnabolicCodeTransactionalEmail } = await import("../emailService");
  return sendAnabolicCodeTransactionalEmail(input);
}

async function notifyAdminIncident(subject: string, details: string) {
  const { sendOperationalAlertEmail } = await import("../emailService");
  await sendOperationalAlertEmail(subject, details).catch(() => false);
}

export function isAnabolicCodeCheckoutSession(session: { metadata?: Record<string, string> | null } | null | undefined): boolean {
  return session?.metadata?.planType === ANABOLIC_CODE_PLAN_TYPE;
}

// ---------------------------------------------------------------------------
// Paiement -> livraison (webhook Stripe/Whop et page de retour)
// ---------------------------------------------------------------------------

export async function fulfillAnabolicCodeCheckoutSession(
  session: Stripe.Checkout.Session,
): Promise<{ created: boolean; email: string; orderNumber: string } | null> {
  if (!isAnabolicCodeCheckoutSession(session as any) || !isStripeCheckoutPaid(session)) return null;
  const email = store.normalizeEmail(session.metadata?.email || session.customer_details?.email || session.customer_email || "");
  if (!email) {
    await notifyAdminIncident("Anabolic Code paiement sans email", `Session ${session.id}`);
    throw new Error(`ANABOLIC_CODE_SESSION_INVALID:${session.id}`);
  }
  const amount = Number(session.amount_total ?? 0);
  const currency = String(session.currency || "eur").toLowerCase();
  if (amount !== ANABOLIC_CODE_AMOUNT_CENTS || currency !== "eur") {
    // Le client a payé : il reçoit son ebook, l'admin est prévenu de l'écart.
    await notifyAdminIncident("Anabolic Code écart de montant", `Session ${session.id} : ${amount} ${currency}, attendu ${ANABOLIC_CODE_AMOUNT_CENTS} eur.`);
  }
  const orderNumber = anabolicCodeOrderNumber(session.id);
  const { created } = await store.recordAnabolicCodePurchase({
    checkoutSessionId: session.id,
    paymentId: (session as any).whop_payment_id
      || (typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id) || null,
    orderNumber,
    email,
    amountCents: amount || ANABOLIC_CODE_AMOUNT_CENTS,
    currency,
  });
  if (created) {
    const base = getAnabolicCodeBaseUrl();
    const mail = buildAnabolicCodeDeliveryEmail({
      downloadUrl: anabolicCodeDownloadUrl(base, email, session.id),
      orderNumber,
      ttlDays: ANABOLIC_CODE_DOWNLOAD_TTL_DAYS,
      baseUrl: base,
    });
    const sent = await sendMail({ to: email, ...mail, emailType: "sendAnabolicCodeDeliveryEmail", metadata: { checkoutSessionId: session.id, orderNumber } });
    if (sent) await store.markAnabolicCodeDeliveryEmailSent(session.id).catch(() => {});
    const admin = buildAnabolicCodeAdminSaleEmail({ email, orderNumber, amountCents: amount || ANABOLIC_CODE_AMOUNT_CENTS, currency, checkoutSessionId: session.id, deliveryEmailSent: sent });
    await sendMail({ to: getAnabolicCodeAdminEmail(), ...admin, emailType: "sendAnabolicCodeAdminSaleEmail", metadata: { checkoutSessionId: session.id, orderNumber, clientEmail: email } })
      .catch(() => false);
    if (!sent) await notifyAdminIncident("Anabolic Code email de livraison non envoyé", `Client ${email}, commande ${orderNumber}, session ${session.id}. L'achat est bien enregistré, le client peut redemander son lien sur ${ANABOLIC_CODE_OFFER_PATH}.`);
    console.log(`[AnabolicCode] achat ${orderNumber} pour ${email} (session ${session.id})`);
  }
  return { created, email, orderNumber };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerAnabolicCodeRoutes(app: Express) {
  const checkoutLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });
  const accessLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 5 });
  const downloadLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 30 });

  app.post("/api/anabolic-code/checkout", checkoutLimiter, async (req, res) => {
    try {
      const email = store.normalizeEmail(req.body?.email || "");
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: "INVALID_EMAIL", message: "Indique une adresse email valide : c'est là que tu recevras ton ebook." });
      }
      // Contenu numérique livré tout de suite : accord exprès et renonciation au droit de rétractation (CGV art. 7, L221-28).
      if (req.body?.consent !== true) {
        return res.status(400).json({ error: "CONSENT_REQUIRED", message: "Coche la case pour recevoir ton ebook tout de suite après le paiement." });
      }
      const base = getAnabolicCodeBaseUrl();
      const metadata = {
        planType: ANABOLIC_CODE_PLAN_TYPE,
        email,
        digitalDeliveryConsent: ANABOLIC_CODE_CONSENT_VERSION,
        digitalDeliveryConsentAt: new Date().toISOString(),
      };
      if (isWhopPaymentProvider()) {
        const whop = await startWhopCheckout(await dbPool(), {
          planType: ANABOLIC_CODE_PLAN_TYPE,
          email,
          title: "Ebook Anabolic Code (PDF)",
          amountCents: ANABOLIC_CODE_AMOUNT_CENTS,
          offerKey: "ANABOLIC_CODE",
          redirectUrlTemplate: `${base}${ANABOLIC_CODE_THANKS_PATH}?session_id={CHECKOUT_SESSION_ID}`,
          metadata,
        });
        return res.json({ url: whop.url, amountCents: ANABOLIC_CODE_AMOUNT_CENTS });
      }
      const session = await createCheckoutSessionWithPaymentMethodFallback(
        await stripeClient(),
        {
          mode: "payment",
          line_items: [{
            quantity: 1,
            price_data: {
              currency: "eur",
              unit_amount: ANABOLIC_CODE_AMOUNT_CENTS,
              product_data: { name: ANABOLIC_CODE_PRODUCT_NAME, description: "Ebook PDF, lien de téléchargement par email." },
            },
          }],
          customer_email: email,
          success_url: `${base}${ANABOLIC_CODE_THANKS_PATH}?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${base}${ANABOLIC_CODE_OFFER_PATH}?cancelled=true#commander`,
          metadata,
          payment_intent_data: { metadata },
          locale: "fr",
        },
        `ANABOLIC_CODE:${email}`,
        "standard",
      );
      res.json({ url: session.url, amountCents: ANABOLIC_CODE_AMOUNT_CENTS });
    } catch (error: any) {
      console.error("[AnabolicCode] checkout error:", error?.message || error);
      res.status(500).json({ error: "CHECKOUT_FAILED", message: "Le paiement n'a pas pu démarrer. Réessaie dans un instant." });
    }
  });

  // Page de retour : confirme le paiement sans attendre le webhook et donne le lien tout de suite.
  app.get("/api/anabolic-code/session/:sessionId", async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || "");
      let session: any;
      if (isWhopCheckoutRef(sessionId)) {
        const resolved = await resolveWhopReturnSession(await dbPool(), sessionId);
        if (resolved.kind === "unknown_ref") return res.status(404).json({ error: "INVALID_SESSION" });
        if (resolved.ref.planType !== ANABOLIC_CODE_PLAN_TYPE) return res.status(404).json({ error: "NOT_ANABOLIC_CODE" });
        if (resolved.kind === "pending") return res.status(202).json({ status: "pending", message: "Paiement en cours de confirmation." });
        session = resolved.session;
      } else {
        if (!SESSION_RE.test(sessionId)) return res.status(400).json({ error: "INVALID_SESSION" });
        session = await (await stripeClient()).checkout.sessions.retrieve(sessionId);
        if (!isAnabolicCodeCheckoutSession(session)) return res.status(404).json({ error: "NOT_ANABOLIC_CODE" });
        if (!isStripeCheckoutPaid(session)) return res.status(202).json({ status: "pending", message: "Paiement en cours de confirmation." });
      }
      const fulfilled = await fulfillAnabolicCodeCheckoutSession(session);
      if (!fulfilled) return res.status(202).json({ status: "pending" });
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        status: "paid",
        email: fulfilled.email,
        orderNumber: fulfilled.orderNumber,
        downloadUrl: anabolicCodeDownloadUrl("", fulfilled.email, session.id),
      });
    } catch (error: any) {
      console.error("[AnabolicCode] session check error:", error?.message || error);
      res.status(500).json({ error: "SESSION_CHECK_FAILED", message: "Impossible de vérifier le paiement pour le moment. Ton lien de téléchargement arrive aussi par email." });
    }
  });

  // Renvoi d'un lien neuf (30 jours) à l'email d'achat. Réponse identique que l'achat existe ou non.
  app.post("/api/anabolic-code/access-link", accessLimiter, async (req, res) => {
    const email = store.normalizeEmail(req.body?.email || "");
    const generic = { ok: true, message: "Si un achat de l'ebook existe pour cette adresse, un nouveau lien vient de partir par email." };
    try {
      if (!EMAIL_RE.test(email)) return res.json(generic);
      const purchase = await store.getLatestAnabolicCodePurchaseForEmail(email);
      if (!purchase) return res.json(generic);
      const base = getAnabolicCodeBaseUrl();
      const mail = buildAnabolicCodeDeliveryEmail(
        {
          downloadUrl: anabolicCodeDownloadUrl(base, email, purchase.checkoutSessionId),
          orderNumber: purchase.orderNumber,
          ttlDays: ANABOLIC_CODE_DOWNLOAD_TTL_DAYS,
          baseUrl: base,
        },
        { resend: true },
      );
      await sendMail({ to: email, ...mail, emailType: "sendAnabolicCodeDeliveryEmail", metadata: { resend: true, orderNumber: purchase.orderNumber } });
      res.json(generic);
    } catch (error) {
      console.error("[AnabolicCode] access link error:", error);
      res.json(generic);
    }
  });

  // Téléchargement privé : jeton Apex valide ET achat enregistré -> lien signé frais du serveur coaching.
  app.get("/api/anabolic-code/download", downloadLimiter, async (req: Request, res: Response) => {
    const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
    const access = token ? verifyAnabolicCodeDownloadToken(token) : null;
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (!access) return res.status(401).type("html").send(expiredLinkHtml());
    try {
      const purchase = await store.getAnabolicCodePurchase(access.sessionId, access.email);
      if (!purchase) return res.status(403).type("html").send(expiredLinkHtml());
      const remote = buildAnabolicCodeRemoteDownloadUrl({ email: purchase.email, orderNumber: purchase.orderNumber });
      if (!remote) {
        await notifyAdminIncident("Anabolic Code téléchargement indisponible", `ANABOLIC_CODE_DOWNLOAD_TOKEN_SECRET absent : téléchargement refusé pour ${access.email} (commande ${purchase.orderNumber}).`);
        return res.status(503).type("html").send(expiredLinkHtml("Le fichier est momentanément indisponible. Réessaie dans quelques minutes, ou écris-moi en répondant à l'email de livraison."));
      }
      return res.redirect(302, remote);
    } catch (error) {
      console.error("[AnabolicCode] download error:", error);
      res.status(500).type("html").send(expiredLinkHtml("Le téléchargement n'a pas pu démarrer. Réessaie dans un instant."));
    }
  });

  if (process.env.DATABASE_URL) {
    store.ensureAnabolicCodeTables()
      .then(() => console.log("[AnabolicCode] tables prêtes"))
      .catch((error) => console.error("[AnabolicCode] initialisation DB échouée:", error?.message || error));
  }
}

function expiredLinkHtml(message?: string): string {
  const text = message || "Ce lien de téléchargement n'est plus valide (il dure 30 jours). Redemande un lien neuf avec ton email d'achat, il arrive en quelques secondes.";
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="robots" content="noindex"/><title>Anabolic Code</title></head>
<body style="margin:0;background:#f7f4ec;font-family:Helvetica,Arial,sans-serif;color:#15130e;">
<div style="max-width:520px;margin:12vh auto;padding:28px;background:#fffdf7;border:1px solid #e7e1d2;border-radius:10px;">
<div style="display:inline-block;background:#FCDD00;padding:4px 10px;font-weight:900;letter-spacing:2px;font-size:12px;">ANABOLIC CODE</div>
<p style="font-size:16px;line-height:1.6;margin:18px 0 22px;">${text.replace(/[<>&]/g, "")}</p>
<a href="${ANABOLIC_CODE_OFFER_PATH}#lien" style="display:inline-block;background:#15130e;color:#FCDD00;padding:13px 20px;border-radius:6px;font-weight:800;text-decoration:none;">Recevoir un nouveau lien</a>
</div></body></html>`;
}
