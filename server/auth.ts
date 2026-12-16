import jwt from "jsonwebtoken";
import type { Request } from "express";

export type AuthPayload = {
  userId: string;
  email: string;
};

type SessionPayload = AuthPayload & {
  tokenType: "session";
};

export type ReportResource = "audit" | "blood" | "peptides";

type ReportAccessPayload = {
  tokenType: "report_access";
  resource: ReportResource;
  resourceId: string;
  email?: string;
};

const getAuthSecret = (): string => {
  const secret =
    process.env.SESSION_SECRET ||
    process.env.JWT_SECRET;

  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("CRITICAL: SESSION_SECRET must be set in production. Refusing to start with insecure default.");
    }
    console.warn("[Auth] WARNING: No SESSION_SECRET set. Using insecure default for development only.");
    return "dev-auth-secret";
  }
  return secret;
};

export const signAuthToken = (payload: AuthPayload): string => {
  // Keep a trusted device signed in for a year. The emailed magic link remains
  // short-lived and one-time, so a leaked email cannot become a permanent key.
  return jwt.sign(
    { ...payload, tokenType: "session" } satisfies SessionPayload,
    getAuthSecret(),
    { expiresIn: "365d", issuer: "apexlabs", audience: "session" },
  );
};

export const verifyAuthToken = (token: string): AuthPayload | null => {
  try {
    const payload = jwt.verify(token, getAuthSecret()) as Record<string, any> & Partial<SessionPayload>;
    const isCurrentSession = payload.tokenType === "session"
      && payload.iss === "apexlabs"
      && (payload.aud === "session" || (Array.isArray(payload.aud) && payload.aud.includes("session")));
    // Preserve already-issued owner sessions while rejecting every report token:
    // legacy sessions had userId+email and no token/resource domain fields.
    const isLegacySession = payload.tokenType == null
      && payload.iss == null
      && payload.aud == null
      && payload.resource == null
      && payload.resourceId == null;
    if ((!isCurrentSession && !isLegacySession)
      || typeof payload.userId !== "string" || !payload.userId
      || typeof payload.email !== "string" || !payload.email) return null;
    return { userId: payload.userId, email: payload.email };
  } catch {
    return null;
  }
};

export const getAuthPayload = (req: Request): AuthPayload | null => {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  return verifyAuthToken(match[1]);
};

export const signReportAccessToken = (
  resource: ReportResource,
  resourceId: string,
  email?: string,
): string => jwt.sign(
  {
    tokenType: "report_access",
    resource,
    resourceId,
    ...(email ? { email: email.trim().toLowerCase() } : {}),
  } satisfies ReportAccessPayload,
  getAuthSecret(),
  { issuer: "apexlabs", audience: "report-access" },
);

export const verifyReportAccessToken = (
  token: string,
  resource: ReportResource,
  resourceId: string,
): ReportAccessPayload | null => {
  try {
    const payload = jwt.verify(token, getAuthSecret(), {
      issuer: "apexlabs",
      audience: "report-access",
      // Customer report links are permanent. ignoreExpiration also preserves
      // every legacy signed link that carried the former 30-day expiry.
      ignoreExpiration: true,
    }) as ReportAccessPayload;
    if (
      payload.tokenType !== "report_access" ||
      payload.resource !== resource ||
      payload.resourceId !== resourceId
    ) return null;
    return payload;
  } catch {
    return null;
  }
};

export const getReportAccessToken = (req: Request): string | null => {
  const header = req.headers["x-report-access"];
  if (typeof header === "string" && header.trim()) return header.trim();
  const query = req.query.access;
  return typeof query === "string" && query.trim() ? query.trim() : null;
};

export const hasValidReportAccess = (
  req: Request,
  resource: ReportResource,
  resourceId: string,
): boolean => {
  const token = getReportAccessToken(req);
  return Boolean(token && verifyReportAccessToken(token, resource, resourceId));
};

export const getReportAccessDecision = (
  req: Request,
  resource: ReportResource,
  resourceId: string,
  ownerEmail: string,
): 200 | 401 | 403 => {
  const reportToken = getReportAccessToken(req);
  const reportPayload = reportToken
    ? verifyReportAccessToken(reportToken, resource, resourceId)
    : null;
  if (
    reportPayload?.email
    && reportPayload.email.trim().toLowerCase() === ownerEmail.trim().toLowerCase()
  ) return 200;
  const payload = getAuthPayload(req);
  if (!payload) return 401;
  return payload.email.trim().toLowerCase() === ownerEmail.trim().toLowerCase() ? 200 : 403;
};

export const buildReportAccessUrl = (
  baseUrl: string,
  path: string,
  resource: ReportResource,
  resourceId: string,
  email?: string,
): string => {
  const url = new URL(path, baseUrl);
  url.searchParams.set("access", signReportAccessToken(resource, resourceId, email));
  return url.toString();
};

// ==================== FORMCHECK V2 ====================
// Lien d'accès envoyé par email après paiement : donne accès à la page d'upload
// et aux rapports de cette adresse uniquement. Valable 1 an, renvoyable.
type FormcheckAccessPayload = { tokenType: "formcheck_access"; email: string };

export const signFormcheckAccessToken = (email: string): string => jwt.sign(
  { tokenType: "formcheck_access", email: email.trim().toLowerCase() } satisfies FormcheckAccessPayload,
  getAuthSecret(),
  { issuer: "apexlabs", audience: "formcheck-access", expiresIn: "365d" },
);

export const verifyFormcheckAccessToken = (token: string): string | null => {
  try {
    const payload = jwt.verify(token, getAuthSecret(), {
      issuer: "apexlabs",
      audience: "formcheck-access",
    }) as FormcheckAccessPayload;
    if (payload.tokenType !== "formcheck_access" || typeof payload.email !== "string" || !payload.email) return null;
    return payload.email;
  } catch {
    return null;
  }
};

// Guide Peptides : lien de téléchargement privé du PDF, valable 30 jours.
// Un nouveau lien peut être redemandé avec l'email d'achat.
export const GUIDE_PEPTIDES_DOWNLOAD_TTL_DAYS = 30;
type GuidePeptidesDownloadPayload = { tokenType: "guide_peptides_download"; email: string; sessionId: string };

export const signGuidePeptidesDownloadToken = (email: string, sessionId: string): string => jwt.sign(
  { tokenType: "guide_peptides_download", email: email.trim().toLowerCase(), sessionId } satisfies GuidePeptidesDownloadPayload,
  getAuthSecret(),
  { issuer: "apexlabs", audience: "guide-peptides-download", expiresIn: `${GUIDE_PEPTIDES_DOWNLOAD_TTL_DAYS}d` },
);

export const verifyGuidePeptidesDownloadToken = (token: string): { email: string; sessionId: string } | null => {
  try {
    const payload = jwt.verify(token, getAuthSecret(), {
      issuer: "apexlabs",
      audience: "guide-peptides-download",
    }) as GuidePeptidesDownloadPayload;
    if (payload.tokenType !== "guide_peptides_download" || typeof payload.email !== "string" || !payload.email) return null;
    if (typeof payload.sessionId !== "string" || !payload.sessionId) return null;
    return { email: payload.email, sessionId: payload.sessionId };
  } catch {
    return null;
  }
};

// Anabolic Code : lien de téléchargement privé du PDF (via Apex), valable 30 jours.
export const ANABOLIC_CODE_DOWNLOAD_TTL_DAYS = 30;
type AnabolicCodeDownloadPayload = { tokenType: "anabolic_code_download"; email: string; sessionId: string };

export const signAnabolicCodeDownloadToken = (email: string, sessionId: string): string => jwt.sign(
  { tokenType: "anabolic_code_download", email: email.trim().toLowerCase(), sessionId } satisfies AnabolicCodeDownloadPayload,
  getAuthSecret(),
  { issuer: "apexlabs", audience: "anabolic-code-download", expiresIn: `${ANABOLIC_CODE_DOWNLOAD_TTL_DAYS}d` },
);

export const verifyAnabolicCodeDownloadToken = (token: string): { email: string; sessionId: string } | null => {
  try {
    const payload = jwt.verify(token, getAuthSecret(), {
      issuer: "apexlabs",
      audience: "anabolic-code-download",
    }) as AnabolicCodeDownloadPayload;
    if (payload.tokenType !== "anabolic_code_download" || typeof payload.email !== "string" || !payload.email) return null;
    if (typeof payload.sessionId !== "string" || !payload.sessionId) return null;
    return { email: payload.email, sessionId: payload.sessionId };
  } catch {
    return null;
  }
};
