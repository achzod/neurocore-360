/**
 * APEXLABS - Blood Analysis API Routes
 * Comprehensive bloodwork analysis with risk assessments
 */

import type { Express } from "express";
import { saveBloodSourceFile, updateBloodSourceFile, markBloodSourceFileFailed, decodeBase64File } from "../blood-tests/sourceFiles";
import {
  analyzeBloodwork,
  buildFallbackAnalysis,
  extractMarkersFromPdfText,
  extractPatientInfoFromPdfText,
  generateAIBloodAnalysis,
  getBloodworkKnowledgeContext,
  normalizeMarkerName,
  normalizeMarkerValue,
  BIOMARKER_RANGES,
  DIAGNOSTIC_PATTERNS,
  BloodMarkerInput,
  type MarkerAnalysis,
} from "./index";
import { OPENAI_REPORT_MODEL } from "../openaiResponses";
import { findImplausibleMarkers } from "./plausibility";
import { sendAdminBloodQaHoldNotification } from "../emailService";
import {
  generateComprehensiveRiskProfile,
  calculatePrediabetesRisk,
  calculateInsulinResistanceIndex,
  calculateCardiovascularRisk,
  detectMetabolicSyndrome,
  calculateThyroidScore,
  calculateInflammationIndex,
  calculateAnemiaRiskScore,
  calculateLiverHealthScore,
  calculateKidneyFunctionScore,
  calculateHormonalHealthScore,
  EXTENDED_BIOMARKER_RANGES,
  ComprehensiveRiskProfile,
  RiskScore
} from "./risk-scores";
import {
  generateComprehensiveBloodReport,
  generateSupplementRecommendations,
  generateProtocolRecommendations,
  generateBloodRadarChart,
  generateActionPlan,
  searchKnowledgeForMarker,
  searchKnowledgeForRisk
} from "./recommendations-engine";
import { storage } from "../storage";
import { createRateLimiter } from "../middleware/rateLimit";
import { getAuthPayload, getReportAccessDecision } from "../auth";
import crypto from "crypto";
import {
  sendAdminEmailNewAudit,
  sendBloodAnalysisHtmlEmail,
  type BloodReportMarkerSnapshot,
} from "../emailService";
import { getUncachableStripeClient } from "../stripeClient";
import { createCheckoutSessionWithPaymentMethodFallback } from "../stripeCheckoutPaymentMethods";
import { createBloodAnalysisCheckoutLineItem } from "../stripeCheckoutProducts";
import pdf from "pdf-parse";
import { listBloodEmailDeliveries } from "./delivery-log";

// Prevent duplicate background generation per instance.
const BLOOD_AI_REPORT_IN_FLIGHT = new Set<string>();
const ALLOW_DETERMINISTIC_FALLBACK = process.env.BLOOD_ANALYSIS_ALLOW_FALLBACK === "true";
const FALLBACK_REPORT_FOOTER_PATTERN = /\*Rapport fallback deterministic/i;

const isFallbackAnalysisText = (analysis: string): boolean => {
  const normalized = String(analysis || "").trim();
  if (!normalized) return true;
  return FALLBACK_REPORT_FOOTER_PATTERN.test(normalized);
};

const deriveBloodTestAiMeta = (analysis: string, fallbackReason?: string) => {
  const isFallback = isFallbackAnalysisText(analysis);
  const generatedAt = new Date().toISOString();
  if (isFallback) {
    return {
      aiStatus: "fallback" as const,
      aiModel: "fallback",
      aiGeneratedAt: generatedAt,
      aiFallbackAt: generatedAt,
      aiFallbackReason: fallbackReason || "fallback_generated",
    };
  }

  return {
    aiStatus: "generated" as const,
    aiModel: OPENAI_REPORT_MODEL,
    aiGeneratedAt: generatedAt,
    aiFallbackAt: null,
    aiFallbackReason: null,
  };
};

const getBaseUrl = (): string => {
  return (
    process.env.APP_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    "http://localhost:10000"
  );
};

// SECURITY: Admin auth with constant-time comparison (timing attack prevention)
function requireAdminAuth(req: any, res: any, silent?: boolean): boolean {
  const adminKey = req.headers["x-admin-key"];
  const validKey = process.env.ADMIN_SECRET || process.env.ADMIN_KEY;

  if (!validKey || !adminKey) {
    if (!silent) res.status(401).json({ error: "Unauthorized - admin key required" });
    return false;
  }

  try {
    const valid = crypto.timingSafeEqual(
      Buffer.from(String(adminKey)),
      Buffer.from(validKey)
    );
    if (!valid && !silent) {
      res.status(401).json({ error: "Unauthorized - admin key required" });
    }
    return valid;
  } catch {
    if (!silent) res.status(401).json({ error: "Unauthorized - admin key required" });
    return false;
  }
}

// SECURITY: Check if user owns the blood report (prevents IDOR vulnerability).
// A signed URL is accepted only after resolving the report's canonical owner
// email; resource binding alone is insufficient if ownership data drifts.
async function checkBloodReportOwnership(req: any, res: any, reportId: string, silent?: boolean): Promise<boolean> {
  if (requireAdminAuth(req, res, true)) return true;

  const payload = getAuthPayload(req);
  const report = await storage.getBloodReport(reportId);
  if (report) {
    const ownerEmail = String(report.email || "").trim().toLowerCase();
    if (ownerEmail && getReportAccessDecision(req, "blood", String(reportId), ownerEmail) === 200) return true;
    if (!payload) {
      if (!silent) res.status(401).json({ error: "Accès non autorisé à ce rapport" });
      return false;
    }
    if (ownerEmail && ownerEmail === payload.email.toLowerCase()) return true;
    if (!silent) res.status(403).json({ error: "Accès non autorisé à ce rapport" });
    return false;
  }

  try {
    const { db } = await import("../db.js");
    const { bloodTests } = await import("../../shared/drizzle-schema.js");
    const { eq } = await import("drizzle-orm");
    const results = await db.select().from(bloodTests).where(eq(bloodTests.id, reportId));
    if (results.length > 0) {
      const testUserId = results[0].userId;
      const owner = await storage.getUser(testUserId);
      const ownerEmail = String(owner?.email || "").trim().toLowerCase();
      if (ownerEmail && getReportAccessDecision(req, "blood", String(reportId), ownerEmail) === 200) return true;
      if (!payload) {
        if (!silent) res.status(401).json({ error: "Accès non autorisé à ce rapport" });
        return false;
      }
      if (testUserId === payload.userId || (ownerEmail && ownerEmail === payload.email.toLowerCase())) return true;
      const userByEmail = await storage.getUserByEmail(payload.email);
      if (userByEmail && userByEmail.id === testUserId) return true;
    }
  } catch (error) {
    console.error("[Security] Error checking blood test ownership:", error);
  }

  if (!payload) {
    if (!silent) res.status(401).json({ error: "Accès non autorisé à ce rapport" });
    return false;
  }
  if (!silent) res.status(403).json({ error: "Accès non autorisé à ce rapport" });
  return false;
}

const isAdminRequestAuthorized = (req: any): boolean => {
  const adminKey = req.headers["x-admin-key"];
  const validKey = process.env.ADMIN_SECRET || process.env.ADMIN_KEY;
  return Boolean(validKey && adminKey && adminKey === validKey);
};

const BLOOD_REQUIRED_SECTION_PATTERNS: RegExp[] = [
  /(^|\n)\s*##\s+synth[eè]se\s+ex[ée]cutive\b/i,
  /(^|\n)\s*##\s+qualit[ée]\s+des\s+donn[ée]es\s*&\s*limites\b/i,
  /(^|\n)\s*##\s+tableau\s+de\s+bord\s*\(scores?\s*&\s*priorit[ée]s?[^\)]*\)/i,
  /(^|\n)\s*##\s+potentiel\s+recomposition\b/i,
  /(^|\n)\s*##\s+lecture\s+compartiment[ée]e\s+par\s+axes\b/i,
  /(^|\n)\s*##\s+interconnexions\s+majeures\b/i,
  /(^|\n)\s*##\s+deep\s*dive\b/i,
  /(^|\n)\s*##\s+plan\s+d['’]action\s+90\s+jours\b/i,
  /(^|\n)\s*##\s+nutrition\s*&\s*entra[iî]nement\b/i,
  /(^|\n)\s*##\s+suppl[ée]ments?\s*&\s*stack\b/i,
  /(^|\n)\s*##\s+annexes\b/i,
  /(^|\n)\s*##\s+sources\b/i,
];

const BLOOD_HEADING_NORMALIZERS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /^\s*##\s+Synthese executive\s*$/gim, replacement: "## Synthèse exécutive" },
  { pattern: /^\s*##\s+Qualite des donnees & limites\s*$/gim, replacement: "## Qualité des données & limites" },
  { pattern: /^\s*##\s+Tableau de bord \(scores & priorites\)\s*$/gim, replacement: "## Tableau de bord (scores & priorités)" },
  { pattern: /^\s*##\s+Lecture compartimentee par axes\s*$/gim, replacement: "## Lecture compartimentée par axes" },
  { pattern: /^\s*##\s+Nutrition & entrainement\s*$/gim, replacement: "## Nutrition & entraînement" },
  { pattern: /^\s*##\s+Supplements & stack\s*$/gim, replacement: "## Suppléments & stack" },
  { pattern: /^\s*##\s+Annexes \(references et vigilance\)\s*$/gim, replacement: "## Annexes (références et vigilance)" },
  { pattern: /^\s*##\s+Sources \(bibliotheque\)\s*$/gim, replacement: "## Sources (bibliothèque)" },
];

const canonicalizeBloodReport = (input: string): string => {
  let text = String(input || "");
  for (const { pattern, replacement } of BLOOD_HEADING_NORMALIZERS) {
    text = text.replace(pattern, replacement);
  }
  return text;
};

const isDeliverableAiReport = (reportText: string): boolean => {
  const text = canonicalizeBloodReport(reportText).trim();
  if (!text) return false;
  if (text.length < 9000) return false;
  if (/\*Rapport fallback deterministic/i.test(text)) return false;
  if (/section non disponible|veuillez reg(?:e|é)n(?:e|é)rer le rapport/i.test(text)) return false;
  if (/^\s*###\s*Axe\s+\d+\s+[,-]\s*Non renseigne\b/gim.test(text)) return false;
  return BLOOD_REQUIRED_SECTION_PATTERNS.every((pattern) => pattern.test(text));
};

const qaHoldNotified = new Set<string>();

export const sendBloodClientDeliveryEmail = async (
  recipientEmail: string,
  reportId: string,
  aiReport: string,
  baseUrl: string,
  markerSnapshots?: MarkerAnalysis[] | BloodReportMarkerSnapshot[],
  profile?: Record<string, unknown>,
  deliveryMeta?: { orderRef?: string; bypassRecentDedup?: boolean; bypassReportDedup?: boolean },
): Promise<boolean> => {
  void baseUrl;
  const reportText = canonicalizeBloodReport(aiReport).trim();
  if (!isDeliverableAiReport(reportText)) {
    console.warn(
      `[BloodAnalysis] Blocking email delivery for ${reportId}: report is empty/fallback/incomplete.`
    );
    return false;
  }

  // Plausibility gate: absurd values mean extraction/unit error. Hold and
  // alert the admin instead of mailing a frightening, wrong report. Admin
  // force-send (bypassReportDedup) keeps the override after manual review.
  if (!deliveryMeta?.bypassReportDedup) {
    const implausible = findImplausibleMarkers(markerSnapshots);
    if (implausible.length > 0) {
      console.warn(`[BloodAnalysis] Blocking ${reportId}: implausible values: ${implausible.join(" | ")}`);
      if (!qaHoldNotified.has(reportId)) {
        qaHoldNotified.add(reportId);
        void sendAdminBloodQaHoldNotification(reportId, recipientEmail, implausible).catch(() => {});
      }
      return false;
    }
  }

  // Hard dedup: never resend for the same report (audit_id). Defends against
  // race between the upload sync setImmediate and the 5min recovery cron when
  // analysis.deliveryStatus persistence is delayed or lost.
  if (!deliveryMeta?.bypassReportDedup && await storage.hasBloodAnalysisEmailBeenSentForReport(reportId).catch(() => false)) {
    console.warn(
      `[BloodAnalysis] Blocking duplicate email for report ${reportId}: email_tracking already records a send.`
    );
    return false;
  }

  // Soft dedup: same recipient received another blood report within the last
  // 12h (Nabil 2026-05-17 incident: two distinct reports, 4min apart, same
  // recipient). bypassRecentDedup=true is for explicit admin force-send.
  if (!deliveryMeta?.bypassRecentDedup) {
    const recent = await storage
      .hasBloodAnalysisEmailBeenSentRecently(recipientEmail, 12)
      .catch(() => false);
    if (recent) {
      console.warn(
        `[BloodAnalysis] Blocking ${reportId} -> ${recipientEmail}: another blood report was delivered <12h ago. Use bypassRecentDedup to force.`
      );
      return false;
    }
  }

  const inferClientName = () => {
    const profileName =
      String(
        profile?.prenom ||
          profile?.firstName ||
          profile?.firstname ||
          profile?.name ||
          profile?.fullName ||
          "",
      ).trim();
    if (profileName) return profileName;
    const fromEmail = String(recipientEmail || "")
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .trim();
    if (!fromEmail) return "Client";
    return fromEmail.replace(/\b\w/g, (char) => char.toUpperCase());
  };

  // Strict mode: only full HTML delivery, no dashboard-link fallback.
  const resolvedGender = String(profile?.gender || "homme").toLowerCase() === "femme" ? "femme" : "homme";
  const markerInputs = (Array.isArray(markerSnapshots) ? markerSnapshots : [])
    .map((marker) => {
      // blood_tests.markers stores the identifier as `code` (e.g. "crp_us"),
      // while blood_analysis_reports.extractedBiomarkers uses `markerId`.
      // Fall back between the two so riskProfile is built correctly regardless
      // of which table the report originated from ,  without the fallback, the
      // report attachment renders "Scores composites non disponibles" for
      // every blood_tests-sourced client (Vincent Soria, 2026-04-22).
      const markerId = String((marker as any)?.markerId || (marker as any)?.code || "").trim();
      const value = Number((marker as any)?.value);
      if (!markerId || !Number.isFinite(value)) return null;
      return { markerId, value };
    })
    .filter((marker): marker is { markerId: string; value: number } => Boolean(marker));
  const riskProfileForEmail =
    markerInputs.length > 0
      ? generateComprehensiveRiskProfile(markerInputs as any[], {
          gender: resolvedGender,
          age: profile?.age ? String(profile.age) : undefined,
        })
      : undefined;

  return sendBloodAnalysisHtmlEmail(recipientEmail, reportId, reportText, baseUrl, markerSnapshots, {
    clientName: inferClientName(),
    markerCount: Array.isArray(markerSnapshots) ? markerSnapshots.length : undefined,
    riskProfile: riskProfileForEmail,
    orderRef: deliveryMeta?.orderRef,
  });
};

// Exported for cron delivery of scheduled blood reports
export async function sendScheduledBloodEmail(
  report: { id: string; email: string; aiReport: string; markers: unknown[]; profile: Record<string, unknown> },
  baseUrl: string
): Promise<boolean> {
  return sendBloodClientDeliveryEmail(
    report.email,
    report.id,
    report.aiReport,
    baseUrl,
    report.markers as MarkerAnalysis[],
    report.profile,
  );
}

const AI_CREDIT_BALANCE_LOW_SENTINEL = "__AI_CREDIT_BALANCE_LOW__";

const getErrorMessage = (error: unknown): string => {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message || "";
  return String(error);
};

const isAILowCreditError = (error: unknown): boolean => {
  const message = getErrorMessage(error).toLowerCase();
  return (
    message.includes("credit balance is too low") ||
    message.includes("insufficient credits") ||
    message.includes("insufficient_quota") ||
    message.includes("billing")
  );
};

const generateAiReportWithAttempts = async (
  analysisResult: Awaited<ReturnType<typeof analyzeBloodwork>>,
  profile: Record<string, unknown>,
  knowledgeContext: string,
  contextLabel: string
): Promise<string> => {
  try {
    // Each section call already has bounded retries and explicit cancellation.
    // Retrying the whole eleven-section pipeline can overlap expensive reports.
    const candidate = await generateAIBloodAnalysis(
      analysisResult,
      profile as any,
      knowledgeContext
    );
    const normalizedCandidate = canonicalizeBloodReport(candidate);
    if (isDeliverableAiReport(normalizedCandidate)) {
      return normalizedCandidate;
    }
    console.warn(
      `[BloodAnalysis] ${contextLabel} produced non-deliverable content (len=${normalizedCandidate.length}).`
    );
  } catch (error) {
    if (isAILowCreditError(error)) {
      console.error(`[BloodAnalysis] ${contextLabel} aborted: AI_CREDIT_BALANCE_LOW.`);
      return AI_CREDIT_BALANCE_LOW_SENTINEL;
    }
    console.error(`[BloodAnalysis] ${contextLabel} failed:`, error);
  }
  return "";
};

type MarkerStatus = "optimal" | "normal" | "suboptimal" | "critical";

// Recalibrated 2026-05-07 (Younes Y. case): a flat average across markers
// gave a "bon 72/100" to a patient whose FSH/LH were critically suppressed
// and testo/E2 sub-optimal. Critical hormonal markers MUST tank the global
// score, not get diluted by a few good metabolic numbers. Suboptimal also
// penalised harder than before.
const SCORE_BY_STATUS: Record<MarkerStatus, number> = {
  optimal: 100,
  normal: 75,
  suboptimal: 40,
  critical: 0,
};

const CATEGORY_BY_MARKER: Record<string, string> = {
  testosterone_total: "hormonal",
  testosterone_libre: "hormonal",
  shbg: "hormonal",
  estradiol: "hormonal",
  lh: "hormonal",
  fsh: "hormonal",
  prolactine: "hormonal",
  dhea_s: "hormonal",
  dhea: "hormonal",
  cortisol: "hormonal",
  igf1: "hormonal",
  tsh: "thyroid",
  t4_libre: "thyroid",
  t3_libre: "thyroid",
  t3_reverse: "thyroid",
  anti_tpo: "thyroid",
  glycemie_jeun: "metabolic",
  hba1c: "metabolic",
  insuline_jeun: "metabolic",
  homa_ir: "metabolic",
  triglycerides: "metabolic",
  hdl: "metabolic",
  ldl: "metabolic",
  apob: "metabolic",
  lpa: "metabolic",
  non_hdl: "metabolic",
  crp_us: "inflammation",
  vs: "inflammation",
  homocysteine: "inflammation",
  ferritine: "inflammation",
  fer_serique: "inflammation",
  transferrine_sat: "inflammation",
  transferrine: "inflammation",
  tibc: "inflammation",
  vitamine_d: "vitamins",
  b12: "vitamins",
  folate: "vitamins",
  magnesium_rbc: "vitamins",
  zinc: "vitamins",
  vitamine_b6: "vitamins",
  alt: "liver_kidney",
  ast: "liver_kidney",
  ggt: "liver_kidney",
  creatinine: "liver_kidney",
  egfr: "liver_kidney",
  phosphatases_alcalines: "liver_kidney",
  acide_urique: "liver_kidney",
  sodium: "liver_kidney",
  potassium: "liver_kidney",
  chlore: "liver_kidney",
  calcium: "liver_kidney",
  phosphore: "liver_kidney",
  proteines_totales: "liver_kidney",
  albumine: "liver_kidney",
  psa: "hormonal",
  hemoglobine: "hemato",
  hematocrite: "hemato",
  globules_rouges: "hemato",
  vgm: "hemato",
  tcmh: "hemato",
  ccmh: "hemato",
  globules_blancs: "hemato",
  neutrophiles: "hemato",
  lymphocytes: "hemato",
  monocytes: "hemato",
  eosinophiles: "hemato",
  basophiles: "hemato",
  plaquettes: "hemato",
};

const normalizeMarkerStatus = (status: unknown): MarkerStatus => {
  const lower = String(status || "").toLowerCase();
  if (lower === "optimal") return "optimal";
  if (lower === "normal") return "normal";
  if (lower === "suboptimal" || lower.includes("sous")) return "suboptimal";
  if (lower === "critical" || lower.includes("crit")) return "critical";
  return "normal";
};

// Category weights ,  hormonal axis gets the highest weight because a broken
// HPT axis (FSH/LH effondrés) is more impactful for performance/health than
// a slightly out-of-range vitamin D.
const CATEGORY_WEIGHTS: Record<string, number> = {
  hormonal: 25,
  metabolic: 20,
  thyroid: 15,
  inflammation: 15,
  liver_kidney: 15,
  vitamins: 10,
  hemato: 10,
};
const DEFAULT_CATEGORY_WEIGHT = 8;

interface MarkerForScoring {
  markerId?: string;
  status: MarkerStatus;
}

const computeGlobalScoreWeighted = (markers: MarkerForScoring[]): number => {
  if (!markers.length) return 0;

  // Group markers by category
  const byCategory: Record<string, MarkerStatus[]> = {};
  for (const m of markers) {
    const cat = (m.markerId && CATEGORY_BY_MARKER[m.markerId]) || "general";
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(m.status);
  }

  // Average per category
  let weightedSum = 0;
  let totalWeight = 0;
  for (const [cat, statuses] of Object.entries(byCategory)) {
    if (!statuses.length) continue;
    const catAvg = statuses.reduce((s, st) => s + SCORE_BY_STATUS[st], 0) / statuses.length;
    const weight = CATEGORY_WEIGHTS[cat] ?? DEFAULT_CATEGORY_WEIGHT;
    weightedSum += catAvg * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;
  let baseScore = weightedSum / totalWeight;

  // Critical-marker hard penalty: each critical marker subtracts 8 points,
  // capped at -40. A patient with 2+ critical hormonal markers cannot be
  // labelled "bon" by mathematical accident.
  const criticalCount = markers.filter((m) => m.status === "critical").length;
  const criticalPenalty = Math.min(40, criticalCount * 8);
  baseScore = Math.max(0, baseScore - criticalPenalty);

  return Math.round(baseScore);
};

// Backwards-compatible wrapper ,  kept for any external caller that still
// passes raw statuses. Internally re-routes to the weighted version when
// possible. Called sites should prefer computeGlobalScoreWeighted.
const computeGlobalScoreFromStatuses = (statuses: MarkerStatus[]): number => {
  if (!statuses.length) return 0;
  const fakeMarkers: MarkerForScoring[] = statuses.map((s) => ({ status: s }));
  return computeGlobalScoreWeighted(fakeMarkers);
};

const getGlobalLevel = (score: number): "excellent" | "bon" | "moyen" | "faible" | "critique" => {
  if (score >= 85) return "excellent";
  if (score >= 70) return "bon";
  if (score >= 50) return "moyen";
  if (score >= 30) return "faible";
  return "critique";
};

const normalizeLegacyReportMarker = (
  marker: Record<string, unknown>,
  analysisByMarkerId: Map<string, { status: MarkerStatus; interpretation?: string; name?: string }>,
  gender?: "homme" | "femme"
) => {
  let markerId = normalizeMarkerName(String(marker.markerId || marker.code || marker.name || ""));
  if (!markerId) return null;
  const rawValue = Number(marker.value);
  if (!Number.isFinite(rawValue)) return null;
  const inputUnit = typeof marker.unit === "string" ? marker.unit : undefined;

  // Normalize value to the canonical unit (e.g., ng/mL→ng/dL, mmol/L→mg/dL)
  const normalizedValue = normalizeMarkerValue(markerId, rawValue, inputUnit);

  // Route to gender-specific / measurement-specific range
  if (markerId === "testosterone_total" && gender === "femme") {
    markerId = "testosterone_total_femme";
  }
  if ((markerId === "magnesium_rbc" || markerId === "magnesium") && normalizedValue < 4) {
    markerId = "magnesium_serum";
  }

  const range = BIOMARKER_RANGES[markerId];
  // For display, use canonical markerId (not internal routing ID)
  const displayId = markerId === "testosterone_total_femme" ? "testosterone_total"
    : markerId === "magnesium_serum" ? "magnesium"
    : markerId;
  const analysis = analysisByMarkerId.get(displayId);

  return {
    markerId: displayId,
    name: String(marker.name || analysis?.name || range?.name || displayId),
    value: normalizedValue,
    unit: String(range?.unit || marker.unit || ""),
    status: analysis?.status || normalizeMarkerStatus(marker.status),
    normalRange: range
      ? `${range.normalMin} - ${range.normalMax}`
      : marker.refMin != null && marker.refMax != null
        ? `${marker.refMin} - ${marker.refMax}`
        : undefined,
    optimalRange: range
      ? `${range.optimalMin} - ${range.optimalMax}`
      : marker.optimalMin != null && marker.optimalMax != null
        ? `${marker.optimalMin} - ${marker.optimalMax}`
        : undefined,
    interpretation:
      String(marker.interpretation || analysis?.interpretation || "").trim(),
    category:
      String(marker.category || "").trim() ||
      CATEGORY_BY_MARKER[displayId] ||
      "general",
  };
};

export function registerBloodAnalysisRoutes(app: Express): void {
  const bloodUploadLimiter = createRateLimiter({ windowMs: 60_000, max: 3 });
  const bloodPurchaseLimiter = createRateLimiter({ windowMs: 60_000, max: 5 });
  /**
   * GET /api/blood-analysis/biomarkers
   * Get all available biomarkers with their ranges
   */
  app.get("/api/blood-analysis/biomarkers", async (req, res) => {
    try {
      res.json({
        success: true,
        biomarkers: BIOMARKER_RANGES,
        patterns: DIAGNOSTIC_PATTERNS.map(p => ({
          name: p.name,
          markers: Object.keys(p.markers),
          causes: p.causes
        }))
      });
    } catch (error) {
      console.error("[BloodAnalysis] Error fetching biomarkers:", error);
      res.status(500).json({ error: "Erreur serveur" });
    }
  });

  /**
   * POST /api/blood-analysis/analyze
   * Analyze blood markers and return results
   */
  app.post("/api/blood-analysis/analyze", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
          objectives?: string;
          medications?: string;
          prenom?: string;
          nom?: string;
        };
      };

      if (!markers || !Array.isArray(markers) || markers.length === 0) {
        res.status(400).json({ error: "Aucun marqueur fourni" });
        return;
      }

      if (!profile || !profile.gender) {
        res.status(400).json({ error: "Profil invalide (gender requis)" });
        return;
      }

      console.log(`[BloodAnalysis] Analyzing ${markers.length} markers for ${profile.gender}`);

      // Run base analysis
      const analysisResult = await analyzeBloodwork(markers, profile);

      // Get knowledge context for detected patterns
      const knowledgeContext = await getBloodworkKnowledgeContext(
        analysisResult.markers,
        analysisResult.patterns
      );

      // This legacy endpoint has no report row or job id, so a long synchronous
      // GPT call cannot be resumed or delivered after an HTTP timeout. Keep it as
      // a deterministic marker analysis. The authenticated /api/blood-tests/upload
      // route owns the complete tracked GPT report workflow.
      const aiAnalysis = "";
      const status = "completed";

      res.json({
        success: true,
        analysis: analysisResult,
        aiReport: aiAnalysis,
        status,
        aiReportAvailable: false,
        aiWorkflow: "Use /api/blood-tests/upload for the tracked GPT report",
        sourcesUsed: knowledgeContext ? true : false
      });
    } catch (error) {
      console.error("[BloodAnalysis] Analysis error:", error);
      res.status(500).json({ error: "Erreur lors de l'analyse" });
    }
  });

  /**
   * POST /api/blood-analysis/quick-check
   * Quick check without AI - just marker analysis and pattern detection
   */
  app.post("/api/blood-analysis/quick-check", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
        };
      };

      if (!markers || !Array.isArray(markers)) {
        res.status(400).json({ error: "Marqueurs invalides" });
        return;
      }

      const analysisResult = await analyzeBloodwork(markers, {
        gender: profile?.gender || "homme"
      });

      res.json({
        success: true,
        summary: analysisResult.summary,
        patterns: analysisResult.patterns.map(p => p.name),
        markerCount: analysisResult.markers.length,
        optimalCount: analysisResult.summary.optimal.length,
        actionRequired: analysisResult.summary.action.length
      });
    } catch (error) {
      console.error("[BloodAnalysis] Quick check error:", error);
      res.status(500).json({ error: "Erreur lors du check" });
    }
  });

  /**
   * GET /api/blood-analysis/optimal-ranges/:markerId
   * Get optimal range for a specific marker
   */
  app.get("/api/blood-analysis/optimal-ranges/:markerId", async (req, res) => {
    try {
      const { markerId } = req.params;
      const range = BIOMARKER_RANGES[markerId];

      if (!range) {
        res.status(404).json({ error: "Marqueur non trouvé" });
        return;
      }

      res.json({
        success: true,
        markerId,
        ...range,
        sources: ["Peter Attia", "Marek Health", "Examine.com"]
      });
    } catch (error) {
      res.status(500).json({ error: "Erreur serveur" });
    }
  });

  /**
   * GET /api/blood-analysis/patterns
   * Get all diagnostic patterns
   */
  app.get("/api/blood-analysis/patterns", async (req, res) => {
    try {
      res.json({
        success: true,
        patterns: DIAGNOSTIC_PATTERNS
      });
    } catch (error) {
      res.status(500).json({ error: "Erreur serveur" });
    }
  });

  /**
   * POST /api/blood-analysis/purchase
   * Create Stripe payment intent for Blood Analysis
   */
  app.post("/api/blood-analysis/purchase", bloodPurchaseLimiter, async (req, res) => {
    let pendingOrder: Awaited<ReturnType<typeof storage.createOrder>> | undefined;
    let checkoutSessionCreated = false;
    try {
      const { userId, email } = req.body as {
        userId?: string;
        email?: string;
      };

      const recipientEmail = email || userId;
      if (!recipientEmail) {
        res.status(400).json({ error: "email required" });
        return;
      }

      const stripe = await getUncachableStripeClient();
      const baseUrl = getBaseUrl();
      pendingOrder = await storage.createOrder({
        email: recipientEmail,
        userId: userId || null,
        productType: "BLOOD_ANALYSIS",
        amountCents: 9900,
        stripeCheckoutSessionId: null,
        ipAddress: (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || null,
        userAgent: req.headers["user-agent"] || null,
        metadata: {
          planType: "BLOOD_ANALYSIS",
          email: recipientEmail,
          userId: userId || "",
          endpoint: "blood-analysis/purchase",
        },
      });
      console.log("[BloodAnalysis] Creating Stripe checkout session", {
        endpoint: "blood-analysis/purchase",
        pricingMode: "inline:BLOOD_ANALYSIS",
        emailDomain: recipientEmail.includes("@") ? recipientEmail.split("@").pop() : "",
      });
      const session = await createCheckoutSessionWithPaymentMethodFallback(stripe, {
        line_items: [createBloodAnalysisCheckoutLineItem()],
        mode: "payment",
        success_url: `${baseUrl}/blood-analysis?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/offers/blood-analysis?cancelled=true`,
        customer_email: recipientEmail,
        metadata: {
          planType: "BLOOD_ANALYSIS",
          email: recipientEmail,
          userId: userId || "",
          orderId: pendingOrder.id,
        },
      }, "blood-analysis/purchase");
      checkoutSessionCreated = true;
      console.log("[BloodAnalysis] Stripe checkout session created", {
        endpoint: "blood-analysis/purchase",
        sessionId: session.id,
      });

      const updatedOrder = await storage.updateOrder(pendingOrder.id, {
        stripeCheckoutSessionId: session.id,
      });
      if (!updatedOrder) {
        throw new Error(`BLOOD_ORDER_SESSION_LINK_FAILED:${pendingOrder.id}`);
      }

      res.json({
        success: true,
        sessionId: session.id,
        url: session.url,
      });
    } catch (error) {
      if (pendingOrder && pendingOrder.status === "pending" && !checkoutSessionCreated) {
        await storage.updateOrder(pendingOrder.id, { status: "cancelled" }).catch((cancelError) => {
          console.error("[BloodAnalysis] Failed to cancel pending order after checkout error:", cancelError);
        });
      }
      console.error("[BloodAnalysis] Purchase error:", error);
      res.status(500).json({ error: "Erreur lors de l'achat" });
    }
  });

  /**
   * POST /api/blood-analysis/upload
   * Upload blood test results (manual input for MVP)
   */
  app.post("/api/blood-analysis/upload", bloodUploadLimiter, async (req, res) => {
    try {
      const { pdfBase64, pdfName } = req.body as {
        pdfBase64?: string;
        pdfName?: string;
      };

      if (!pdfBase64) {
        res.status(400).json({ error: "pdfBase64 required" });
        return;
      }

      // Save the file FIRST, before parsing / extraction.
      const pdfBuffer = decodeBase64File(pdfBase64);
      const sourceFileId = pdfBuffer
        ? await saveBloodSourceFile({
            email: typeof (req.body as any)?.email === "string" ? (req.body as any).email : null,
            fileName: pdfName || "bilan.pdf",
            mimeType: "application/pdf",
            buffer: pdfBuffer,
            sourceRoute: "POST /api/blood-analysis/upload",
          })
        : null;

      let parsedText = "";
      try {
        if (!pdfBuffer) throw new Error("base64 vide");
        const parsed = await pdf(pdfBuffer);
        parsedText = parsed.text || "";
      } catch (parseError) {
        console.error("[BloodAnalysis] PDF parse error:", parseError);
        void markBloodSourceFileFailed(sourceFileId, `PDF illisible: ${(parseError as any)?.message || parseError}`);
        res.status(400).json({ error: "PDF illisible" });
        return;
      }
      void updateBloodSourceFile(sourceFileId, { pdfText: parsedText });

      const markers = await extractMarkersFromPdfText(parsedText, pdfName || "bilan.pdf");
      if (!markers.length) {
        void markBloodSourceFileFailed(sourceFileId, "aucun biomarqueur detecte");
        res.status(400).json({ error: "Aucun biomarqueur detecte" });
        return;
      }

      const profile = extractPatientInfoFromPdfText(parsedText);
      res.json({
        success: true,
        markers,
        profile,
        message: "Extraction OK"
      });
    } catch (error) {
      console.error("[BloodAnalysis] Upload error:", error);
      res.status(500).json({ error: "Erreur lors de l'upload" });
    }
  });

  /**
   * POST /api/blood-analysis/submit
   * Submit complete blood analysis (markers + questionnaire)
   */
  app.post("/api/blood-analysis/submit", bloodUploadLimiter, async (req, res) => {
    let sourceFileId: string | null = null;
    try {
      const { userId, email, markers, profile, pdfBase64, pdfName, sessionId, asyncAI, includeAI } = req.body as {
        userId?: string;
        email?: string;
        markers: BloodMarkerInput[];
        profile: {
          prenom?: string;
          nom?: string;
          gender: "homme" | "femme";
          dob?: string;
        };
        pdfBase64?: string;
        pdfName?: string;
        sessionId?: string;
        asyncAI?: boolean;
        includeAI?: boolean;
      };

      const recipientEmail = email || userId;

      // Save the file FIRST, before payment check, parsing, extraction or AI.
      const submittedPdfBuffer = decodeBase64File(pdfBase64);
      sourceFileId = submittedPdfBuffer
        ? await saveBloodSourceFile({
            email: recipientEmail || null,
            fileName: pdfName || "bilan.pdf",
            mimeType: "application/pdf",
            buffer: submittedPdfBuffer,
            sourceRoute: "POST /api/blood-analysis/submit",
          })
        : null;

      if (!recipientEmail || !profile) {
        void markBloodSourceFileFailed(sourceFileId, "champs requis manquants");
        res.status(400).json({ error: "Missing required fields" });
        return;
      }

      const requirePayment = process.env.BLOOD_ANALYSIS_REQUIRE_PAYMENT === "true";
      if (requirePayment) {
        if (!sessionId) {
          void markBloodSourceFileFailed(sourceFileId, "paiement requis");
          res.status(400).json({ error: "Paiement requis" });
          return;
        }

        const stripe = await getUncachableStripeClient();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        const paid = session.payment_status === "paid" || session.status === "complete";
        if (!paid || session.metadata?.planType !== "BLOOD_ANALYSIS") {
          void markBloodSourceFileFailed(sourceFileId, "paiement invalide");
          res.status(403).json({ error: "Paiement invalide" });
          return;
        }
      }

      console.log(`[BloodAnalysis] Processing submission for ${recipientEmail}`);

      let resolvedMarkers = markers;
      if ((!resolvedMarkers || resolvedMarkers.length === 0) && pdfBase64) {
        try {
          const pdfBuffer = submittedPdfBuffer || Buffer.from(pdfBase64, "base64");
          const parsed = await pdf(pdfBuffer);
          void updateBloodSourceFile(sourceFileId, { pdfText: parsed.text || "" });
          const extractedMarkers = await extractMarkersFromPdfText(parsed.text || "", pdfName || "bilan.pdf");
          resolvedMarkers = extractedMarkers;
        } catch (parseError) {
          console.error("[BloodAnalysis] PDF parse error:", parseError);
          void markBloodSourceFileFailed(sourceFileId, `PDF illisible: ${(parseError as any)?.message || parseError}`);
          res.status(400).json({ error: "PDF illisible. Reessaie avec un export labo standard." });
          return;
        }
      }

      if (!resolvedMarkers || resolvedMarkers.length === 0) {
        void markBloodSourceFileFailed(sourceFileId, "aucun biomarqueur detecte");
        res.status(400).json({ error: "Aucun biomarqueur detecte" });
        return;
      }

      let computedAge: string | undefined;
      if (profile.dob) {
        const dobDate = new Date(profile.dob);
        if (!Number.isNaN(dobDate.getTime())) {
          const ageYears = Math.floor((Date.now() - dobDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
          computedAge = String(ageYears);
        }
      }

      // Run analysis
      const analysisResult = await analyzeBloodwork(resolvedMarkers, {
        gender: profile.gender,
        age: computedAge,
        objectives: undefined,
        medications: undefined,
      });

      // Get knowledge context
      const knowledgeContext = await getBloodworkKnowledgeContext(
        analysisResult.markers,
        analysisResult.patterns
      );

      const shouldIncludeAI = includeAI !== false;
      const shouldAsyncAI = asyncAI !== false;
      const hasOpenAIKey = Boolean(process.env.OPENAI_API_KEY);
      const profileWithAge = {
        ...profile,
        age: computedAge,
      };
      let aiAnalysis = "";
      let syncAiNeedsBackgroundRetry = false;
      let aiCreditBalanceLow = false;
      if (shouldIncludeAI) {
        if (!shouldAsyncAI && hasOpenAIKey) {
          const syncCandidate = await generateAiReportWithAttempts(
            analysisResult,
            profileWithAge as any,
            knowledgeContext,
            "blood-analysis/submit sync report"
          );
          if (syncCandidate === AI_CREDIT_BALANCE_LOW_SENTINEL) {
            aiCreditBalanceLow = true;
            aiAnalysis = "";
            syncAiNeedsBackgroundRetry = false;
            console.warn("[BloodAnalysis] Submit sync AI unavailable (AI_CREDIT_BALANCE_LOW).");
          } else {
            aiAnalysis = syncCandidate;
          }
          if (!aiAnalysis && !aiCreditBalanceLow) {
            syncAiNeedsBackgroundRetry = true;
            console.warn("[BloodAnalysis] Submit sync AI unavailable, queuing async retry (no fallback delivery).");
          }
        } else if (!hasOpenAIKey) {
          aiAnalysis = "";
          if (ALLOW_DETERMINISTIC_FALLBACK) {
            console.warn(
              "[BloodAnalysis] Submit: OpenAI key missing; fallback mode enabled by env but disabled for delivery."
            );
          } else {
            console.warn("[BloodAnalysis] Submit: OpenAI key missing; fallback disabled.");
          }
        }
      }

      const reportRecord = await storage.createBloodReport({
        email: recipientEmail,
        profile: profileWithAge,
        markers: resolvedMarkers,
        analysis: analysisResult,
        aiReport: aiAnalysis,
      });
      await updateBloodSourceFile(sourceFileId, { bloodReportId: (reportRecord as any)?.id, email: recipientEmail });

      // Envoyer notification admin immédiatement à la création
      const clientName = (profileWithAge as any)?.prenom || (profileWithAge as any)?.name || recipientEmail.split('@')[0];
      sendAdminEmailNewAudit(recipientEmail, clientName, "BLOOD_ANALYSIS", reportRecord.id).catch((err) => {
        console.error(`[Admin Email] Failed to send immediate notification for blood report ${reportRecord.id}:`, err);
      });
      console.log(`[Admin Email] Sent immediate notification for new blood report ${reportRecord.id}`);

      // Mettre à jour Google Sheet automatiquement via webhook
      const { notifyGoogleSheetUpdate } = await import("../googleSheetsTracking.js");
      notifyGoogleSheetUpdate().catch((err) => {
        console.error(`[GoogleSheets] Failed to update sheet for blood report ${reportRecord.id}:`, err);
      });

      const shouldQueueBackgroundAI =
        shouldIncludeAI &&
        hasOpenAIKey &&
        !aiCreditBalanceLow &&
        (shouldAsyncAI || syncAiNeedsBackgroundRetry);

      // Schedule email for 24h later instead of sending immediately
      const BLOOD_DELIVERY_DELAY_HOURS = 24;
      const scheduledFor = new Date(Date.now() + BLOOD_DELIVERY_DELAY_HOURS * 60 * 60 * 1000);

      if (shouldQueueBackgroundAI) {
        // AI report still needs async generation , schedule delivery after it completes
        setImmediate(async () => {
          try {
            const enrichedCandidate = await generateAiReportWithAttempts(
              analysisResult,
              profileWithAge as any,
              knowledgeContext,
              `blood-analysis/submit async report ${reportRecord.id}`
            );
            if (enrichedCandidate === AI_CREDIT_BALANCE_LOW_SENTINEL) {
              console.error(
                `[BloodAnalysis] Async submit generation blocked by AI_CREDIT_BALANCE_LOW for ${reportRecord.id}.`
              );
              await storage.updateBloodReport(reportRecord.id, {
                aiError: "AI_CREDIT_BALANCE_LOW",
                deliveryStatus: "FAILED",
              } as any);
              return;
            }
            const enriched = enrichedCandidate;
            if (!enriched) {
              console.warn(
                `[BloodAnalysis] Async submit generation exhausted retries for ${reportRecord.id}; marking FAILED.`
              );
              await storage.updateBloodReport(reportRecord.id, {
                deliveryStatus: "FAILED",
              });
              return;
            }
            await storage.updateBloodReport(reportRecord.id, {
              aiReport: enriched,
              deliveryStatus: "SCHEDULED",
              reportScheduledFor: scheduledFor,
            });
            console.log(`[BloodAnalysis] Report ${reportRecord.id} generated (async), SCHEDULED for ${scheduledFor.toISOString()} , email deferred`);
          } catch (err) {
            console.error("[BloodAnalysis] async AI failed:", err);
            await storage.updateBloodReport(reportRecord.id, { deliveryStatus: "FAILED" }).catch(() => {});
          }
        });
      } else if (aiAnalysis) {
        // AI report ready synchronously , schedule for later delivery
        await storage.updateBloodReport(reportRecord.id, {
          deliveryStatus: "SCHEDULED",
          reportScheduledFor: scheduledFor,
        });
        console.log(`[BloodAnalysis] Report ${reportRecord.id} generated, SCHEDULED for ${scheduledFor.toISOString()} , email deferred`);
      }

      const status =
        shouldIncludeAI && !aiAnalysis && (!hasOpenAIKey || aiCreditBalanceLow)
          ? "unavailable"
          : shouldIncludeAI && hasOpenAIKey && !aiAnalysis
          ? "processing"
          : "completed";

      res.json({
        success: true,
        reportId: reportRecord.id,
        analysis: analysisResult,
        aiReport: aiAnalysis,
        status
      });
    } catch (error) {
      void markBloodSourceFileFailed(sourceFileId, `erreur serveur: ${(error as any)?.message || error}`);
      console.error("[BloodAnalysis] Submit error:", error);
      res.status(500).json({ error: "Erreur lors de l'analyse" });
    }
  });

  /**
   * GET /api/admin/blood-analysis/deliveries
   * Retrieve blood email deliveries with filters (email/report/order/status)
   */
  app.get("/api/admin/blood-analysis/deliveries", async (req, res) => {
    try {
      if (!isAdminRequestAuthorized(req)) {
        res.status(401).json({ error: "Unauthorized - admin key required" });
        return;
      }

      const email = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : undefined;
      const reportId = typeof req.query.reportId === "string" ? req.query.reportId.trim() : undefined;
      const orderRef = typeof req.query.orderRef === "string" ? req.query.orderRef.trim() : undefined;
      const status =
        typeof req.query.status === "string" && ["blocked", "sent", "failed"].includes(req.query.status)
          ? (req.query.status as "blocked" | "sent" | "failed")
          : undefined;
      const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Number(limitRaw))) : 100;

      const deliveries = await listBloodEmailDeliveries({
        email,
        reportId,
        orderRef,
        status,
        limit,
      });

      res.json({
        success: true,
        count: deliveries.length,
        filters: { email, reportId, orderRef, status, limit },
        deliveries,
      });
    } catch (error) {
      console.error("[BloodAnalysis] Admin deliveries lookup error:", error);
      res.status(500).json({ error: "Erreur lors de la récupération des livraisons" });
    }
  });

  /**
   * POST /api/admin/blood-analysis/report/:id/regenerate
   * Regenerate AI report for a stored blood report (admin only)
   */
  app.post("/api/admin/blood-analysis/report/:id/regenerate", async (req, res) => {
    try {
      const adminKey = req.headers["x-admin-key"];
      const validKey = process.env.ADMIN_SECRET || process.env.ADMIN_KEY;
      if (!validKey || adminKey !== validKey) {
        res.status(401).json({ error: "Unauthorized - admin key required" });
        return;
      }

      const report = await storage.getBloodReport(req.params.id);
      if (!report) {
        res.status(404).json({ error: "Rapport introuvable" });
        return;
      }

      const profile = (report.profile || {}) as Record<string, unknown>;
      let computedAge: string | undefined;
      if (typeof profile.dob === "string") {
        const dobDate = new Date(profile.dob);
        if (!Number.isNaN(dobDate.getTime())) {
          const ageYears = Math.floor((Date.now() - dobDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
          computedAge = String(ageYears);
        }
      }

      const resolvedMarkers = ((report.markers || []) as Array<Record<string, unknown>>)
        .map((marker) => ({
          markerId: normalizeMarkerName(String(marker.markerId || marker.code || marker.name || "")),
          value: Number(marker.value),
          unit: marker.unit as string | undefined,
        }))
        .filter((marker) => marker.markerId && Number.isFinite(marker.value));

      if (!resolvedMarkers.length) {
        res.status(400).json({ error: "Aucun biomarqueur detecte" });
        return;
      }

      const normalizedProfile = {
        ...profile,
        age: computedAge,
      } as any;

      const runRegeneration = async () => {
        const analysisResult = await analyzeBloodwork(resolvedMarkers, {
          gender: (normalizedProfile.gender as "homme" | "femme") || "homme",
          age: computedAge,
          objectives: undefined,
          medications: undefined,
        });

        const knowledgeContext = await getBloodworkKnowledgeContext(
          analysisResult.markers,
          analysisResult.patterns
        );

        const aiReportCandidate = await generateAiReportWithAttempts(
          analysisResult,
          normalizedProfile,
          knowledgeContext,
          "blood-analysis/admin-regenerate"
        );
        if (aiReportCandidate === AI_CREDIT_BALANCE_LOW_SENTINEL) {
          throw new Error("AI_CREDIT_BALANCE_LOW");
        }
        const aiReport = aiReportCandidate;
        if (!aiReport) {
          throw new Error("ADMIN_REGENERATE_AI_UNAVAILABLE");
        }

        await storage.updateBloodReport(report.id, { analysis: analysisResult, aiReport });
      };

      const asyncMode =
        req.query.async === "true" || (req.body && (req.body as any).async === true);

      if (asyncMode) {
        setImmediate(() => {
          runRegeneration().catch((err) => {
            console.error("[BloodAnalysis] Regenerate async error:", err);
          });
        });
        res.json({ success: true, reportId: report.id, status: "processing" });
        return;
      }

      await runRegeneration();

      res.json({ success: true, reportId: report.id, status: "completed" });
    } catch (error) {
      console.error("[BloodAnalysis] Regenerate error:", error);
      res.status(500).json({ error: "Erreur regeneration" });
    }
  });

  /**
   * POST /api/admin/blood-analysis/report/:id/force-send
   * Force immediate email delivery of a blood report (admin only)
   */
  app.post("/api/admin/blood-analysis/report/:id/force-send", async (req, res) => {
    try {
      const adminKey = req.headers["x-admin-key"];
      const validKey = process.env.ADMIN_SECRET || process.env.ADMIN_KEY;
      if (!validKey || adminKey !== validKey) {
        res.status(401).json({ error: "Unauthorized - admin key required" });
        return;
      }

      let report = await storage.getBloodReport(req.params.id);
      let fromBloodTests = false;

      // If not found in blood_reports, check blood_tests table
      if (!report) {
        const { db: fsDb } = await import("../db.js");
        const { bloodTests: fsBt } = await import("../../shared/drizzle-schema.js");
        const { eq: fsEq } = await import("drizzle-orm");
        const results = await fsDb.select().from(fsBt).where(fsEq(fsBt.id, req.params.id));
        if (results.length > 0) {
          const bt = results[0];
          const analysis = typeof bt.analysis === "object" ? bt.analysis as any : {};
          const profile = typeof bt.patientProfile === "object" ? bt.patientProfile as any : {};
          const userRow = await storage.getUser(bt.userId);
          report = {
            id: bt.id,
            email: profile.email || userRow?.email || req.body.email || "",
            profile,
            markers: Array.isArray(bt.markers) ? bt.markers : [],
            // Accept both field names: older writes used `aiReport`, the 2026-04
            // AI pipeline writes `aiAnalysis`. Without the fallback the admin
            // force-send endpoint refuses to deliver with "AI report not yet
            // generated" even though the 89KB narrative is sitting right there
            // in analysis.aiAnalysis (Sofiane Ennasri, 2026-04-21).
            aiReport: analysis.aiReport || analysis.aiAnalysis || "",
            createdAt: bt.createdAt,
          } as any;
          fromBloodTests = true;
        }
      }

      if (!report) {
        res.status(404).json({ error: "Rapport introuvable" });
        return;
      }

      if (!report.aiReport) {
        res.status(400).json({ error: "AI report not yet generated" });
        return;
      }

      // Dedup guard , admin force-send is a common source of accidental double
      // emails (rapid double-click on the dashboard, or racing with the scheduled
      // delivery cron). Require ?force=1 to override if the report was already
      // emailed, so an accidental click can't re-notify the client.
      // Lucien Essouffi 2026-05-09: blood_tests records have no dedicated
      // delivery columns, so we persist deliveryStatus/emailSentAt inside the
      // analysis JSON. The guard now reads them from there for blood_tests.
      const forceRaw = req.query.force === "1" || (req.body as any)?.force === true;
      if (!forceRaw) {
        let existingSentAt: string | Date | null = null;
        let deliveryStatus: string | null = null;
        if (fromBloodTests) {
          const { db: fsDb } = await import("../db.js");
          const { bloodTests: fsBt } = await import("../../shared/drizzle-schema.js");
          const { eq: fsEq } = await import("drizzle-orm");
          const rows = await fsDb.select().from(fsBt).where(fsEq(fsBt.id, req.params.id));
          const ana = rows[0]?.analysis as Record<string, unknown> | null | undefined;
          existingSentAt = (ana?.emailSentAt as string | undefined) ?? null;
          deliveryStatus = (ana?.deliveryStatus as string | undefined) ?? null;
        } else {
          existingSentAt = (report as any).emailSentAt ?? null;
          deliveryStatus = (report as any).deliveryStatus ?? null;
        }
        if (existingSentAt || deliveryStatus === "SENT") {
          res.status(409).json({
            error: "Rapport déjà envoyé , pass ?force=1 pour renvoyer volontairement",
            reportId: report.id,
            emailSentAt: existingSentAt ?? null,
          });
          return;
        }
      }

      const baseUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "https://apexlabs.achzodcoaching.com";
      const sent = await sendBloodClientDeliveryEmail(
        report.email,
        report.id,
        report.aiReport,
        baseUrl,
        report.markers as MarkerAnalysis[],
        report.profile as Record<string, unknown>,
        { bypassRecentDedup: forceRaw, bypassReportDedup: forceRaw },
      );

      if (sent) {
        if (!fromBloodTests) {
          await storage.updateBloodReport(report.id, { deliveryStatus: "SENT", emailSentAt: new Date() });
        } else {
          const current = await storage.getBloodTest(report.id);
          const currentAnalysis = (current?.analysis as Record<string, unknown>) || {};
          await storage.updateBloodTest(report.id, {
            analysis: {
              ...currentAnalysis,
              deliveryStatus: "SENT",
              emailSentAt: new Date().toISOString(),
            },
          });
        }
        res.json({ success: true, reportId: report.id, email: report.email, status: "sent" });
      } else {
        res.json({ success: false, reportId: report.id, error: "Email delivery blocked by quality gate" });
      }
    } catch (error) {
      console.error("[BloodAnalysis] Force-send error:", error);
      res.status(500).json({ error: "Erreur envoi" });
    }
  });

  /**
   * GET /api/blood-analysis/report/:id
   * Fetch stored blood analysis report
   */
  // Debug endpoint: trace ownership check for a blood test
  app.get("/api/admin/debug-blood-ownership/:id", async (req, res) => {
    if (!requireAdminAuth(req, res)) return;
    try {
      const reportId = req.params.id;
      const email = req.query.email as string;
      const { db } = await import("../db.js");
      const { bloodTests } = await import("../../shared/drizzle-schema.js");
      const { eq } = await import("drizzle-orm");

      // Step 1: Find blood_test
      const results = await db.select().from(bloodTests).where(eq(bloodTests.id, reportId));
      if (!results.length) { res.json({ error: "blood_test not found" }); return; }
      const bt = results[0];

      // Step 2: Get user by userId
      const userById = await storage.getUser(bt.userId);

      // Step 3: Get user by email
      const userByEmail = email ? await storage.getUserByEmail(email) : null;

      res.json({
        bloodTest: { id: bt.id, userId: bt.userId, status: bt.status },
        userById: userById ? { id: userById.id, email: userById.email } : null,
        userByEmail: userByEmail ? { id: userByEmail.id, email: userByEmail.email } : null,
        match: {
          byUserId: userById?.email?.toLowerCase() === email?.toLowerCase(),
          byEmail: userByEmail?.id === bt.userId,
          directUserId: bt.userId === userByEmail?.id,
        }
      });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Direct link protected by a short-lived signed report token or owner session.
  app.get("/api/blood-analysis/report/:id/public", async (req, res) => {
    try {
      const reportId = req.params.id;
      if (!(await checkBloodReportOwnership(req, res, reportId))) return;
      res.setHeader("Cache-Control", "private, no-store");
      let report = await storage.getBloodReport(reportId);
      let bloodTestRow: any = null;

      if (!report) {
        const { db } = await import("../db.js");
        const { bloodTests } = await import("../../shared/drizzle-schema.js");
        const { eq } = await import("drizzle-orm");
        const results = await db.select().from(bloodTests).where(eq(bloodTests.id, reportId));
        if (results.length > 0) {
          bloodTestRow = results[0];
          if (bloodTestRow.status !== "completed") {
            res.status(404).json({ error: "Rapport non encore disponible" });
            return;
          }
          const markers = Array.isArray(bloodTestRow.markers) ? bloodTestRow.markers : [];
          const analysis = typeof bloodTestRow.analysis === "object" ? bloodTestRow.analysis as any : {};
          const patientProfile = typeof bloodTestRow.patientProfile === "object" ? bloodTestRow.patientProfile as any : {};
          report = {
            id: bloodTestRow.id,
            email: patientProfile.email || "",
            profile: patientProfile,
            markers: markers.map((m: any) => ({
              markerId: m.code || m.markerId || "",
              name: m.name || "",
              value: m.value,
              unit: m.unit || "",
              status: m.status || "normal",
              normalRange: (m.refMin != null && m.refMax != null) ? `${m.refMin} - ${m.refMax}` : undefined,
              optimalRange: (m.optimalMin != null && m.optimalMax != null) ? `${m.optimalMin} - ${m.optimalMax}` : undefined,
              interpretation: m.interpretation || "",
            })),
            globalScore: bloodTestRow.globalScore,
            globalLevel: bloodTestRow.globalLevel,
            analysis: analysis,
            aiReport: analysis.aiReport || "",
            aiMeta: { status: "completed", generatedAt: bloodTestRow.completedAt || bloodTestRow.createdAt },
            sections: analysis.sections || [],
            createdAt: bloodTestRow.createdAt,
          } as any;
        }
      }

      if (!report) {
        res.status(404).json({ error: "Rapport non trouvé" });
        return;
      }

      res.json({ success: true, report });
    } catch (error) {
      console.error("[BloodAnalysis] Public report error:", error);
      res.status(500).json({ error: "Erreur serveur" });
    }
  });

  app.get("/api/blood-analysis/report/:id", async (req, res) => {
    try {
      // SECURITY: Verify user owns this blood report (IDOR protection)
      if (!(await checkBloodReportOwnership(req, res, req.params.id))) {
        return;
      }
      res.setHeader("Cache-Control", "private, no-store");

      // First try blood_reports table (legacy storage)
      let report = await storage.getBloodReport(req.params.id);
      const reportId = req.params.id;
      let reportSource: "legacy" | "blood_tests" | "unknown" = report ? "legacy" : "unknown";
      let bloodTestRow: any | null = null;

      // If not found, try blood_tests table (new direct DB storage)
      if (!report) {
        const { db } = await import("../db.js");
        const { bloodTests } = await import("../../shared/drizzle-schema.js");
        const { eq } = await import("drizzle-orm");

        const results = await db.select().from(bloodTests).where(eq(bloodTests.id, reportId));

        if (results.length > 0) {
          const bloodTest = results[0];
          bloodTestRow = bloodTest;
          reportSource = "blood_tests";
          // Transform blood_tests format to blood_reports format for frontend compatibility
          const analysis =
            typeof bloodTest.analysis === "object" && bloodTest.analysis !== null
              ? (bloodTest.analysis as Record<string, unknown>)
              : {};
          const profile =
            bloodTest.patientProfile &&
            typeof bloodTest.patientProfile === "object" &&
            !Array.isArray(bloodTest.patientProfile)
              ? (bloodTest.patientProfile as Record<string, unknown>)
              : {};
          const markers = Array.isArray(bloodTest.markers) ? bloodTest.markers : [];
          const aiReportText =
            (analysis as any).aiReport ||
            (analysis as any).aiAnalysis || // stored in blood_tests analysis payload
            "";

          // Transform blood_tests marker format to blood_reports format for frontend
          const analysisMarkers = markers.map((m: any) => ({
            markerId: m.code || m.markerId || (m.name || "").toLowerCase().replace(/\s+/g, "_"),
            name: m.name || m.code || "",
            value: m.value,
            unit: m.unit || "",
            status: m.status || "normal",
            normalRange: (m.refMin != null && m.refMax != null) ? `${m.refMin} - ${m.refMax}` : undefined,
            optimalRange: (m.optimalMin != null && m.optimalMax != null) ? `${m.optimalMin} - ${m.optimalMax}` : undefined,
            interpretation: m.interpretation || "",
            category: CATEGORY_BY_MARKER[m.code || m.markerId || ""] || "general",
          }));

          report = {
            id: bloodTest.id,
            email: bloodTest.userId, // Use userId as email placeholder
            profile,
            markers,
            analysis: {
              summary: (analysis as any).summary || { optimal: [], watch: [], action: [] },
              patterns: (analysis as any).patterns || [],
              recommendations: (analysis as any).recommendations || [],
              followUp: (analysis as any).followUp || [],
              alerts: (analysis as any).alerts || [],
              markers: analysisMarkers
            },
            aiReport: aiReportText,
            createdAt: bloodTest.createdAt || new Date().toISOString()
          };
        }
      }

      if (!report) {
        res.status(404).json({ error: "Rapport introuvable" });
        return;
      }

      // If the AI report is missing, kick off background generation.
      // This unblocks cases where async generation never ran (dyno sleep / crash / seed rows).
      const hasOpenAIKey = Boolean(process.env.OPENAI_API_KEY);
      const aiReportText = typeof (report as any).aiReport === "string" ? (report as any).aiReport : "";
      let effectiveAiReport = canonicalizeBloodReport(aiReportText).trim();
      if (effectiveAiReport && effectiveAiReport !== aiReportText) {
        (report as any).aiReport = effectiveAiReport;
      }

      if (!effectiveAiReport && !hasOpenAIKey) {
        if (ALLOW_DETERMINISTIC_FALLBACK) {
          console.warn(
            `[BloodAnalysis] OpenAI key missing for ${reportId}; fallback mode enabled but disabled for delivery.`
          );
        } else {
          console.warn(
            `[BloodAnalysis] OpenAI key missing for ${reportId}; fallback disabled.`
          );
        }
      }

      const shouldGenerateAi = hasOpenAIKey && effectiveAiReport.length === 0;

      if (shouldGenerateAi && !BLOOD_AI_REPORT_IN_FLIGHT.has(reportId)) {
        BLOOD_AI_REPORT_IN_FLIGHT.add(reportId);

        setImmediate(async () => {
          try {
            const rawProfile = ((report as any).profile || {}) as Record<string, unknown>;
            const gender = rawProfile.gender === "femme" ? "femme" : "homme";

            const rawMarkers = Array.isArray((report as any).markers) ? ((report as any).markers as any[]) : [];
            const resolvedMarkers: BloodMarkerInput[] = rawMarkers
              .map((m) => {
                const rawId = String(m?.markerId || m?.code || m?.name || "");
                const markerId = normalizeMarkerName(rawId);
                const value = Number(m?.value);
                const unit = typeof m?.unit === "string" ? m.unit : undefined;
                return { markerId, value, unit };
              })
              .filter((m) => m.markerId && Number.isFinite(m.value));

            if (!resolvedMarkers.length) {
              console.warn(`[BloodAnalysis] AI generation skipped (no markers) for report ${reportId}`);
              return;
            }

            const analysisResult = await analyzeBloodwork(resolvedMarkers, {
              ...(rawProfile as any),
              gender,
            });

            const knowledgeContext = await getBloodworkKnowledgeContext(
              analysisResult.markers,
              analysisResult.patterns
            );

            const aiReportCandidate = await generateAiReportWithAttempts(
              analysisResult,
              { ...(rawProfile as any), gender } as any,
              knowledgeContext,
              `blood-analysis/report background ${reportId}`
            );
            if (aiReportCandidate === AI_CREDIT_BALANCE_LOW_SENTINEL) {
              const aiError = "AI_CREDIT_BALANCE_LOW";
              console.error(
                `[BloodAnalysis] AI generation blocked by AI_CREDIT_BALANCE_LOW for ${reportId}.`
              );
              if (reportSource === "legacy") {
                await storage.updateBloodReport(reportId, {
                  analysis: analysisResult as any,
                  aiError,
                } as any);
              } else if (reportSource === "blood_tests" && bloodTestRow) {
                const { db } = await import("../db.js");
                const { bloodTests } = await import("../../shared/drizzle-schema.js");
                const { eq } = await import("drizzle-orm");
                const existingAnalysis =
                  bloodTestRow.analysis && typeof bloodTestRow.analysis === "object" && bloodTestRow.analysis !== null
                    ? (bloodTestRow.analysis as Record<string, unknown>)
                    : {};
                const fallbackAnalysis = buildFallbackAnalysis(analysisResult, {
                  gender,
                  age:
                    typeof rawProfile.age === "string" || typeof rawProfile.age === "number"
                      ? String(rawProfile.age)
                      : undefined,
                });
                const refreshedAnalysis: Record<string, unknown> = {
                  ...existingAnalysis,
                  ...analysisResult,
                  aiReport: fallbackAnalysis,
                  aiAnalysis: fallbackAnalysis,
                  aiError: null,
                  ...deriveBloodTestAiMeta(fallbackAnalysis, "credit_balance_low_fallback"),
                };
                await db
                  .update(bloodTests)
                  .set({
                    analysis: refreshedAnalysis as any,
                    status: "completed",
                    completedAt: new Date(),
                  })
                  .where(eq(bloodTests.id, reportId));
              }
              return;
            }
            const aiReport = aiReportCandidate;
            const aiError =
              aiReport.length > 0
                ? null
                : "AI_UNAVAILABLE_AFTER_RETRIES";

            if (reportSource === "legacy") {
              if (aiError) {
                console.error(
                  `[BloodAnalysis] AI generation failed for ${reportId}, keeping report in processing state.`
                );
              }
              const updatePayload: Record<string, unknown> = {
                analysis: analysisResult as any,
                ...(aiError ? { aiError } : {}),
              };
              if (aiReport) updatePayload.aiReport = aiReport;
              await storage.updateBloodReport(reportId, updatePayload as any);
              if (aiReport) {
                console.log(`[BloodAnalysis] AI report generated for legacy report ${reportId} (${aiReport.length} chars)`);
              } else {
                console.warn(`[BloodAnalysis] No AI report generated for legacy report ${reportId}; awaiting retry.`);
              }
              return;
            }

            if (reportSource === "blood_tests" && bloodTestRow) {
              const { db } = await import("../db.js");
              const { bloodTests } = await import("../../shared/drizzle-schema.js");
              const { eq } = await import("drizzle-orm");

              const existingAnalysis =
                bloodTestRow.analysis && typeof bloodTestRow.analysis === "object" && bloodTestRow.analysis !== null
                  ? (bloodTestRow.analysis as Record<string, unknown>)
                  : {};
              const refreshedAnalysis: Record<string, unknown> = {
                ...existingAnalysis,
                ...analysisResult,
                ...(aiError ? { aiError: null } : {}),
              };
              const finalAiReport =
                aiReport ||
                buildFallbackAnalysis(analysisResult, {
                  gender,
                  age:
                    typeof rawProfile.age === "string" || typeof rawProfile.age === "number"
                      ? String(rawProfile.age)
                      : undefined,
                });
              refreshedAnalysis.aiReport = finalAiReport;
              refreshedAnalysis.aiAnalysis = finalAiReport;
              Object.assign(
                refreshedAnalysis,
                deriveBloodTestAiMeta(
                  finalAiReport,
                  aiError ? "ai_unavailable_after_retries_fallback" : undefined
                )
              );

              await db
                .update(bloodTests)
                .set({
                  analysis: refreshedAnalysis as any,
                  status: "completed",
                  completedAt: new Date(),
                })
                .where(eq(bloodTests.id, reportId));

              if (aiReport) {
                console.log(`[BloodAnalysis] AI report generated for blood_tests ${reportId} (${aiReport.length} chars)`);
              } else {
                console.warn(
                  `[BloodAnalysis] No AI report generated for blood_tests ${reportId}; fallback completed instead of keeping processing.`
                );
              }
            }
          } catch (err) {
            console.error(`[BloodAnalysis] Background AI generation failed for ${reportId}:`, err);
          } finally {
            BLOOD_AI_REPORT_IN_FLIGHT.delete(reportId);
          }
        });
      }

      // Always recompute marker statuses/scores from raw values to avoid stale 100/100 legacy payloads.
      const reportProfile = (((report as any).profile || {}) as Record<string, unknown>);
      const reportGender = reportProfile.gender === "femme" ? "femme" : "homme";
      const reportMarkers = Array.isArray((report as any).markers) ? ((report as any).markers as Array<Record<string, unknown>>) : [];
      const recomputeInputs: BloodMarkerInput[] = reportMarkers
        .map((marker) => {
          const markerId = normalizeMarkerName(String(marker.markerId || marker.code || marker.name || ""));
          const value = Number(marker.value);
          const unit = typeof marker.unit === "string" ? marker.unit : undefined;
          return { markerId, value, unit };
        })
        .filter((marker) => marker.markerId && Number.isFinite(marker.value));

      if (recomputeInputs.length) {
        const recomputedAnalysis = await analyzeBloodwork(recomputeInputs, {
          gender: reportGender,
          age: typeof reportProfile.age === "string" ? reportProfile.age : undefined,
          objectives: undefined,
          medications: undefined,
        });
        const analysisByMarkerId = new Map(
          recomputedAnalysis.markers.map((marker) => [
            marker.markerId,
            {
              status: marker.status,
              interpretation: marker.interpretation,
              name: marker.name,
            },
          ])
        );

        const normalizedMarkers = reportMarkers
          .map((marker) => normalizeLegacyReportMarker(marker, analysisByMarkerId, reportGender as "homme" | "femme"))
          .filter((marker): marker is NonNullable<ReturnType<typeof normalizeLegacyReportMarker>> => Boolean(marker));

        const fallbackMarkers = recomputedAnalysis.markers.map((marker) => {
          // Route markerId for correct range lookup (e.g., testosterone_total_femme, magnesium_serum)
          let rangeId = marker.markerId;
          if (rangeId === "testosterone_total" && reportGender === "femme") rangeId = "testosterone_total_femme";
          if ((rangeId === "magnesium_rbc" || rangeId === "magnesium") && marker.value < 4) rangeId = "magnesium_serum";
          const range = BIOMARKER_RANGES[rangeId] || BIOMARKER_RANGES[marker.markerId];
          return {
            markerId: marker.markerId,
            name: marker.name,
            value: marker.value,
            unit: marker.unit || range?.unit || "",
            status: marker.status,
            normalRange: range ? `${range.normalMin} - ${range.normalMax}` : undefined,
            optimalRange: range ? `${range.optimalMin} - ${range.optimalMax}` : undefined,
            interpretation: marker.interpretation || "",
            category: CATEGORY_BY_MARKER[marker.markerId] || "general",
          };
        });

        const effectiveMarkers = normalizedMarkers.length ? normalizedMarkers : fallbackMarkers;
        const globalScore = computeGlobalScoreWeighted(
          effectiveMarkers.map((marker) => ({ markerId: marker.markerId, status: marker.status }))
        );
        const globalLevel = getGlobalLevel(globalScore);
        const existingAnalysis =
          (report as any).analysis && typeof (report as any).analysis === "object"
            ? ((report as any).analysis as Record<string, unknown>)
            : {};

        (report as any).markers = effectiveMarkers;
        (report as any).analysis = {
          ...existingAnalysis,
          summary: recomputedAnalysis.summary,
          patterns: recomputedAnalysis.patterns,
          recommendations: existingAnalysis.recommendations ?? recomputedAnalysis.recommendations,
          followUp: existingAnalysis.followUp ?? recomputedAnalysis.followUp,
          alerts: existingAnalysis.alerts ?? recomputedAnalysis.alerts,
          markers: effectiveMarkers,
          globalScore,
          globalLevel,
        };
      }

      if (!effectiveAiReport && !hasOpenAIKey) {
        if (ALLOW_DETERMINISTIC_FALLBACK) {
          console.warn(
            `[BloodAnalysis] OpenAI key missing for ${reportId}; fallback mode enabled but disabled for delivery.`
          );
        } else {
          console.warn(
            `[BloodAnalysis] OpenAI key missing for ${reportId}; fallback disabled.`
          );
        }
      }

      res.json({ success: true, report });
    } catch (error) {
      console.error("[BloodAnalysis] Report fetch error:", error);
      res.status(500).json({ error: "Erreur serveur" });
    }
  });

  /**
   * GET /api/blood-tests/:id (BRIDGE)
   * Returns blood-analysis report in blood-tests format for frontend compatibility
   * This endpoint is registered BEFORE the main blood-tests routes (which require auth)
   */
  app.get("/api/blood-tests/:id", async (req, res, next) => {
    try {
      // SECURITY: Verify user owns this blood report (IDOR protection)
      const report = await storage.getBloodReport(req.params.id);
      if (!report) {
        // Fall through to the authenticated blood-tests route
        return next();
      }

      // Verify ownership
      if (!(await checkBloodReportOwnership(req, res, req.params.id))) {
        return;
      }

        console.log(`[BloodAnalysis] Serving report ${req.params.id} via bridge endpoint`);

        // Transform blood-analysis format to blood-tests format
        const profile = report.profile as Record<string, unknown> || {};
        const analysis = report.analysis as Record<string, unknown> || {};
        const markers = report.markers as Array<Record<string, unknown>> || [];
        const markerInputs: BloodMarkerInput[] = markers
          .map((marker) => {
            const markerId = normalizeMarkerName(String(marker.markerId || marker.code || marker.name || ""));
            const value = Number(marker.value);
            const unit = typeof marker.unit === "string" ? marker.unit : undefined;
            return { markerId, value, unit };
          })
          .filter((marker) => marker.markerId && Number.isFinite(marker.value));

        const profileGender = profile.gender === "femme" ? "femme" : "homme";
        const profileAge =
          typeof profile.age === "string"
            ? profile.age
            : typeof profile.dob === "string"
            ? (() => {
                const dob = new Date(profile.dob);
                if (Number.isNaN(dob.getTime())) return undefined;
                return String(Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000)));
              })()
            : undefined;

        const recomputedAnalysis =
          markerInputs.length > 0
            ? await analyzeBloodwork(markerInputs, {
                gender: profileGender,
                age: profileAge,
                objectives: undefined,
                medications: undefined,
              })
            : null;

        const recomputedByMarkerId = new Map(
          (recomputedAnalysis?.markers || []).map((marker) => [marker.markerId, marker])
        );

        let formattedMarkers = markers
          .map((marker) => {
            let markerId = normalizeMarkerName(String(marker.markerId || marker.code || marker.name || ""));
            if (!markerId) return null;
            const rawValue = Number(marker.value);
            if (!Number.isFinite(rawValue)) return null;
            const inputUnit = typeof marker.unit === "string" ? marker.unit : undefined;

            // Normalize value and route markerId for correct range lookup
            const normalizedValue = normalizeMarkerValue(markerId, rawValue, inputUnit);
            let rangeId = markerId;
            if (rangeId === "testosterone_total" && profileGender === "femme") rangeId = "testosterone_total_femme";
            if ((rangeId === "magnesium_rbc" || rangeId === "magnesium") && normalizedValue < 4) rangeId = "magnesium_serum";

            const range = BIOMARKER_RANGES[rangeId] || BIOMARKER_RANGES[markerId];
            const displayId = rangeId === "testosterone_total_femme" ? "testosterone_total"
              : rangeId === "magnesium_serum" ? "magnesium"
              : markerId;
            const recomputed = recomputedByMarkerId.get(displayId);
            const status = recomputed?.status || normalizeMarkerStatus(marker.status);
            return {
              name:
                String(marker.name || "").trim() ||
                recomputed?.name ||
                range?.name ||
                displayId,
              code: displayId,
              category: CATEGORY_BY_MARKER[displayId] || "general",
              value: normalizedValue,
              unit: range?.unit || recomputed?.unit || "",
              refMin: range?.normalMin ?? null,
              refMax: range?.normalMax ?? null,
              optimalMin: range?.optimalMin ?? null,
              optimalMax: range?.optimalMax ?? null,
              status,
              interpretation:
                String(marker.interpretation || "").trim() ||
                recomputed?.interpretation ||
                "",
            };
          })
          .filter(Boolean) as Array<{
            name: string;
            code: string;
            category: string;
            value: number;
            unit: string;
            refMin: number | null;
            refMax: number | null;
            optimalMin: number | null;
            optimalMax: number | null;
            status: MarkerStatus;
            interpretation: string;
          }>;

        if (!formattedMarkers.length && recomputedAnalysis) {
          formattedMarkers = recomputedAnalysis.markers.map((marker) => {
            // Route markerId for correct range lookup
            let rangeId = marker.markerId;
            if (rangeId === "testosterone_total" && profileGender === "femme") rangeId = "testosterone_total_femme";
            if ((rangeId === "magnesium_rbc" || rangeId === "magnesium") && marker.value < 4) rangeId = "magnesium_serum";
            const range = BIOMARKER_RANGES[rangeId] || BIOMARKER_RANGES[marker.markerId];
            return {
              name: marker.name,
              code: marker.markerId,
              category: CATEGORY_BY_MARKER[marker.markerId] || "general",
              value: marker.value,
              unit: marker.unit || range?.unit || "",
              refMin: range?.normalMin ?? null,
              refMax: range?.normalMax ?? null,
              optimalMin: range?.optimalMin ?? null,
              optimalMax: range?.optimalMax ?? null,
              status: marker.status,
              interpretation: marker.interpretation || "",
            };
          });
        }

        const globalScore = computeGlobalScoreFromStatuses(
          formattedMarkers.map((marker) => marker.status)
        );
        const globalLevel = getGlobalLevel(globalScore);

        res.json({
          bloodTest: {
          id: report.id,
          fileName: "blood-analysis-submit",
          uploadedAt: report.createdAt,
          status: "completed",
          error: null,
          globalScore,
          globalLevel,
          patient: {
            prenom: profile.prenom as string || "",
            nom: profile.nom as string || "",
            email: report.email,
            gender: profile.gender as string || "homme",
            dob: profile.dob as string || "",
            poids: profile.poids as number || null,
            taille: profile.taille as number || null,
            sleepHours: profile.sleepHours as number || null,
            stressLevel: profile.stressLevel as number || null,
            fastingHours: profile.fastingHours as number || null,
            drawTime: profile.drawTime as string || null,
            lastTraining: profile.lastTraining as string || null,
            alcoholLast72h: profile.alcoholLast72h as string || null,
            nutritionPhase: profile.nutritionPhase as string || null,
            supplementsUsed: Array.isArray(profile.supplementsUsed) ? profile.supplementsUsed : null,
            medications: profile.medications as string || null,
            infectionRecent: profile.infectionRecent as string || null,
          },
        },
          markers: formattedMarkers,
          derivedMetrics: {},
          patterns: (recomputedAnalysis?.patterns || analysis.patterns || []) as any[],
          analysis: {
            globalScore,
            globalLevel,
            summary: recomputedAnalysis?.summary || analysis.summary || { optimal: [], watch: [], action: [] },
            patterns: recomputedAnalysis?.patterns || analysis.patterns || [],
            aiAnalysis: report.aiReport || "",
            comprehensiveData: {
              supplements: [],
            protocols: [],
          },
          patient: {
            prenom: profile.prenom as string || "",
            nom: profile.nom as string || "",
            email: report.email,
            gender: profile.gender as string || "homme",
            dob: profile.dob as string || "",
          },
        },
      });
    } catch (error) {
      console.error("[BloodAnalysis] Bridge endpoint error:", error);
      // Fall through to next handler
      return next();
    }
  });

  // ============================================
  // RISK ASSESSMENT ROUTES
  // ============================================

  /**
   * POST /api/blood-analysis/risk-profile
   * Generate comprehensive risk profile from blood markers
   */
  app.post("/api/blood-analysis/risk-profile", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
          bmi?: number;
          waistCircumference?: number;
          bloodPressure?: { systolic: number; diastolic: number };
          smoker?: boolean;
          hypertension?: boolean;
          familyHistory?: boolean;
        };
      };

      if (!markers || !Array.isArray(markers) || markers.length === 0) {
        res.status(400).json({ error: "Aucun marqueur fourni" });
        return;
      }

      if (!profile || !profile.gender) {
        res.status(400).json({ error: "Profil invalide (gender requis)" });
        return;
      }

      console.log(`[BloodAnalysis] Generating risk profile for ${profile.gender}, ${markers.length} markers`);

      const riskProfile = generateComprehensiveRiskProfile(markers, profile);

      res.json({
        success: true,
        riskProfile,
        summary: {
          overallScore: riskProfile.overallHealth.score,
          overallLevel: riskProfile.overallHealth.level,
          criticalAreas: Object.entries(riskProfile)
            .filter(([key, value]) => key !== 'timestamp' && (value as RiskScore).score < 50)
            .map(([key, value]) => ({ area: key, score: (value as RiskScore).score })),
          recommendations: riskProfile.overallHealth.recommendations
        }
      });
    } catch (error) {
      console.error("[BloodAnalysis] Risk profile error:", error);
      res.status(500).json({ error: "Erreur lors du calcul des risques" });
    }
  });

  /**
   * POST /api/blood-analysis/prediabetes-risk
   * Calculate pre-diabetes risk score only
   */
  app.post("/api/blood-analysis/prediabetes-risk", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
          bmi?: number;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculatePrediabetesRisk(markers, profile || { gender: "homme" });

      res.json({
        success: true,
        risk: riskScore,
        alert: riskScore.score < 50 ? "RISQUE PRÉ-DIABÈTE DÉTECTÉ" : null
      });
    } catch (error) {
      console.error("[BloodAnalysis] Prediabetes risk error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/insulin-resistance
   * Calculate insulin resistance index
   */
  app.post("/api/blood-analysis/insulin-resistance", async (req, res) => {
    try {
      const { markers } = req.body as { markers: BloodMarkerInput[] };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateInsulinResistanceIndex(markers);

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Insulin resistance error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/cardiovascular-risk
   * Calculate cardiovascular risk score
   */
  app.post("/api/blood-analysis/cardiovascular-risk", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
          smoker?: boolean;
          hypertension?: boolean;
          familyHistory?: boolean;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateCardiovascularRisk(markers, profile || { gender: "homme" });

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] CV risk error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/metabolic-syndrome
   * Detect metabolic syndrome (ATP III criteria)
   */
  app.post("/api/blood-analysis/metabolic-syndrome", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          waistCircumference?: number;
          bloodPressure?: { systolic: number; diastolic: number };
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = detectMetabolicSyndrome(markers, profile || { gender: "homme" });

      res.json({
        success: true,
        risk: riskScore,
        hasMetabolicSyndrome: riskScore.score < 40
      });
    } catch (error) {
      console.error("[BloodAnalysis] Metabolic syndrome error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/thyroid-health
   * Calculate thyroid function score
   */
  app.post("/api/blood-analysis/thyroid-health", async (req, res) => {
    try {
      const { markers } = req.body as { markers: BloodMarkerInput[] };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateThyroidScore(markers);

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Thyroid health error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/inflammation-index
   * Calculate inflammation index
   */
  app.post("/api/blood-analysis/inflammation-index", async (req, res) => {
    try {
      const { markers } = req.body as { markers: BloodMarkerInput[] };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateInflammationIndex(markers);

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Inflammation error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/hormonal-health
   * Calculate hormonal health score
   */
  app.post("/api/blood-analysis/hormonal-health", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateHormonalHealthScore(markers, profile || { gender: "homme" });

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Hormonal health error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/anemia-risk
   * Calculate anemia risk score
   */
  app.post("/api/blood-analysis/anemia-risk", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: { gender: "homme" | "femme" };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateAnemiaRiskScore(markers, profile || { gender: "homme" });

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Anemia risk error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/liver-health
   * Calculate liver health score
   */
  app.post("/api/blood-analysis/liver-health", async (req, res) => {
    try {
      const { markers } = req.body as { markers: BloodMarkerInput[] };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateLiverHealthScore(markers);

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Liver health error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/kidney-function
   * Calculate kidney function score
   */
  app.post("/api/blood-analysis/kidney-function", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: { age?: string };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskScore = calculateKidneyFunctionScore(markers, profile || {});

      res.json({
        success: true,
        risk: riskScore
      });
    } catch (error) {
      console.error("[BloodAnalysis] Kidney function error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * GET /api/blood-analysis/extended-biomarkers
   * Get all biomarker ranges including extended panel
   */
  app.get("/api/blood-analysis/extended-biomarkers", async (req, res) => {
    try {
      res.json({
        success: true,
        standardBiomarkers: BIOMARKER_RANGES,
        extendedBiomarkers: EXTENDED_BIOMARKER_RANGES,
        totalCount: Object.keys(BIOMARKER_RANGES).length + Object.keys(EXTENDED_BIOMARKER_RANGES).length
      });
    } catch (error) {
      res.status(500).json({ error: "Erreur serveur" });
    }
  });

  /**
   * POST /api/blood-analysis/full-analysis
   * Complete analysis with all risk scores + AI report
   */
  app.post("/api/blood-analysis/full-analysis", async (req, res) => {
    // Appels IA payants sans paiement ni propriétaire : réservé à l'admin
    // (aucun appel depuis le front ; le parcours client passe par /submit).
    if (!isAdminRequestAuthorized(req)) {
      res.status(401).json({ error: "Unauthorized - admin key required" });
      return;
    }
    try {
      const { markers, profile, pdfBase64, pdfName } = req.body as {
        markers?: BloodMarkerInput[];
        profile: {
          prenom?: string;
          nom?: string;
          email?: string;
          gender: "homme" | "femme";
          age?: string;
          dob?: string;
          bmi?: number;
          waistCircumference?: number;
          bloodPressure?: { systolic: number; diastolic: number };
          smoker?: boolean;
          hypertension?: boolean;
          familyHistory?: boolean;
        };
        pdfBase64?: string;
        pdfName?: string;
      };

      // Save the file FIRST, before validation / parsing / AI.
      const sourcePdfBuffer = decodeBase64File(pdfBase64);
      const sourceFileId = sourcePdfBuffer
        ? await saveBloodSourceFile({
            email: profile?.email || null,
            fileName: pdfName || "bilan.pdf",
            mimeType: "application/pdf",
            buffer: sourcePdfBuffer,
            sourceRoute: "POST /api/blood-analysis/full-analysis",
          })
        : null;

      if (!profile || !profile.gender) {
        void markBloodSourceFileFailed(sourceFileId, "profil invalide");
        res.status(400).json({ error: "Profil invalide" });
        return;
      }

      // Extract markers from PDF if provided
      let resolvedMarkers = markers || [];
      let extractedPatient = {};

      if ((!resolvedMarkers || resolvedMarkers.length === 0) && pdfBase64) {
        try {
          const pdfBuffer = sourcePdfBuffer || Buffer.from(pdfBase64, "base64");
          const parsed = await pdf(pdfBuffer);
          void updateBloodSourceFile(sourceFileId, { pdfText: parsed.text || "" });
          resolvedMarkers = await extractMarkersFromPdfText(parsed.text || "", pdfName || "bilan.pdf");
          extractedPatient = extractPatientInfoFromPdfText(parsed.text || "");
        } catch (parseError) {
          console.error("[BloodAnalysis] PDF parse error:", parseError);
          void markBloodSourceFileFailed(sourceFileId, `PDF illisible: ${(parseError as any)?.message || parseError}`);
          res.status(400).json({ error: "PDF illisible" });
          return;
        }
      }

      if (!resolvedMarkers || resolvedMarkers.length === 0) {
        void markBloodSourceFileFailed(sourceFileId, "aucun biomarqueur detecte");
        res.status(400).json({ error: "Aucun biomarqueur détecté" });
        return;
      }

      // Calculate age from DOB if provided
      let computedAge = profile.age;
      if (!computedAge && profile.dob) {
        const dobDate = new Date(profile.dob);
        if (!Number.isNaN(dobDate.getTime())) {
          computedAge = String(Math.floor((Date.now() - dobDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000)));
        }
      }

      const profileWithAge = { ...profile, age: computedAge };

      console.log(`[BloodAnalysis] Full analysis: ${resolvedMarkers.length} markers, ${profile.gender}, age ${computedAge || 'unknown'}`);

      // 1. Basic analysis
      const basicAnalysis = await analyzeBloodwork(resolvedMarkers, {
        gender: profile.gender,
        age: computedAge,
        objectives: undefined,
        medications: undefined
      });

      // 2. Comprehensive risk profile
      const riskProfile = generateComprehensiveRiskProfile(resolvedMarkers, profileWithAge);

      // 3. AI-powered narrative report
      const knowledgeContext = await getBloodworkKnowledgeContext(
        basicAnalysis.markers,
        basicAnalysis.patterns
      );

      const hasOpenAIKey = Boolean(process.env.OPENAI_API_KEY);
      let aiReport = "";
      let aiCreditBalanceLow = false;
      if (hasOpenAIKey) {
        const aiCandidate = await generateAiReportWithAttempts(
          basicAnalysis,
          profileWithAge,
          knowledgeContext,
          "blood-analysis/full-analysis"
        );
        if (aiCandidate === AI_CREDIT_BALANCE_LOW_SENTINEL) {
          aiCreditBalanceLow = true;
          aiReport = "";
        } else {
          aiReport = aiCandidate;
        }
      } else {
        aiReport = "";
        if (ALLOW_DETERMINISTIC_FALLBACK) {
          console.warn(
            "[BloodAnalysis] Full analysis: OpenAI key missing; fallback mode enabled by env but disabled for delivery."
          );
        } else {
          console.warn("[BloodAnalysis] Full analysis: OpenAI key missing; fallback disabled.");
        }
      }

      const aiStatus =
        !aiReport && (!hasOpenAIKey || aiCreditBalanceLow)
          ? "unavailable"
          : hasOpenAIKey && !aiReport
          ? "processing"
          : "completed";

      res.json({
        success: true,
        extractedPatient,
        markersFound: resolvedMarkers.length,
        markers: resolvedMarkers,
        basicAnalysis: {
          summary: basicAnalysis.summary,
          patterns: basicAnalysis.patterns,
          markerDetails: basicAnalysis.markers
        },
        riskProfile,
        aiReport,
        aiStatus,
        priorityActions: [
          ...riskProfile.overallHealth.recommendations,
          ...riskProfile.prediabetes.recommendations.slice(0, 2),
          ...riskProfile.cardiovascular.recommendations.slice(0, 2)
        ].slice(0, 8)
      });
    } catch (error) {
      console.error("[BloodAnalysis] Full analysis error:", error);
      res.status(500).json({ error: "Erreur lors de l'analyse complète" });
    }
  });

  // ============================================
  // COMPREHENSIVE REPORT ROUTES
  // ============================================

  /**
   * POST /api/blood-analysis/comprehensive-report
   * Generate the full comprehensive blood analysis report
   * Includes: radar chart, risk scores, supplements, protocols, action plan
   */
  app.post("/api/blood-analysis/comprehensive-report", async (req, res) => {
    // Appels IA payants sans paiement ni propriétaire : réservé à l'admin
    // (aucun appel depuis le front ; le parcours client passe par /submit).
    if (!isAdminRequestAuthorized(req)) {
      res.status(401).json({ error: "Unauthorized - admin key required" });
      return;
    }
    try {
      const { markers, profile, pdfBase64, pdfName } = req.body as {
        markers?: BloodMarkerInput[];
        profile: {
          prenom?: string;
          nom?: string;
          email?: string;
          gender: "homme" | "femme";
          age?: string;
          dob?: string;
          bmi?: number;
          waistCircumference?: number;
          bloodPressure?: { systolic: number; diastolic: number };
          smoker?: boolean;
          hypertension?: boolean;
          familyHistory?: boolean;
        };
        pdfBase64?: string;
        pdfName?: string;
      };

      // Save the file FIRST, before validation / parsing / AI.
      const sourcePdfBuffer = decodeBase64File(pdfBase64);
      const sourceFileId = sourcePdfBuffer
        ? await saveBloodSourceFile({
            email: profile?.email || null,
            fileName: pdfName || "bilan.pdf",
            mimeType: "application/pdf",
            buffer: sourcePdfBuffer,
            sourceRoute: "POST /api/blood-analysis/comprehensive-report",
          })
        : null;

      if (!profile || !profile.gender) {
        void markBloodSourceFileFailed(sourceFileId, "profil invalide");
        res.status(400).json({ error: "Profil invalide (gender requis)" });
        return;
      }

      // Extract markers from PDF if provided
      let resolvedMarkers = markers || [];
      let extractedPatient = {};

      if ((!resolvedMarkers || resolvedMarkers.length === 0) && pdfBase64) {
        try {
          const pdfBuffer = sourcePdfBuffer || Buffer.from(pdfBase64, "base64");
          const parsed = await pdf(pdfBuffer);
          void updateBloodSourceFile(sourceFileId, { pdfText: parsed.text || "" });
          resolvedMarkers = await extractMarkersFromPdfText(parsed.text || "", pdfName || "bilan.pdf");
          extractedPatient = extractPatientInfoFromPdfText(parsed.text || "");
        } catch (parseError) {
          console.error("[BloodAnalysis] PDF parse error:", parseError);
          void markBloodSourceFileFailed(sourceFileId, `PDF illisible: ${(parseError as any)?.message || parseError}`);
          res.status(400).json({ error: "PDF illisible" });
          return;
        }
      }

      if (!resolvedMarkers || resolvedMarkers.length === 0) {
        void markBloodSourceFileFailed(sourceFileId, "aucun biomarqueur detecte");
        res.status(400).json({ error: "Aucun biomarqueur détecté" });
        return;
      }

      // Calculate age from DOB if provided
      let computedAge = profile.age;
      if (!computedAge && profile.dob) {
        const dobDate = new Date(profile.dob);
        if (!Number.isNaN(dobDate.getTime())) {
          computedAge = String(Math.floor((Date.now() - dobDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000)));
        }
      }

      const profileWithAge = { ...profile, age: computedAge };
      const patientName = profile.prenom ? `${profile.prenom} ${profile.nom || ""}`.trim() : undefined;

      console.log(`[BloodAnalysis] Comprehensive report: ${resolvedMarkers.length} markers for ${patientName || 'anonymous'}`);

      // 1. Basic analysis
      const basicAnalysis = await analyzeBloodwork(resolvedMarkers, {
        gender: profile.gender,
        age: computedAge,
        objectives: undefined,
        medications: undefined
      });

      // 2. Risk profile
      const riskProfile = generateComprehensiveRiskProfile(resolvedMarkers, profileWithAge);

      // 3. Generate comprehensive report with recommendations
      const comprehensiveReport = await generateComprehensiveBloodReport(
        resolvedMarkers,
        basicAnalysis,
        riskProfile,
        patientName
      );

      // 4. AI narrative report
      const knowledgeContext = await getBloodworkKnowledgeContext(
        basicAnalysis.markers,
        basicAnalysis.patterns
      );

      const hasOpenAIKey = Boolean(process.env.OPENAI_API_KEY);
      let aiReport = "";
      let aiCreditBalanceLow = false;
      if (hasOpenAIKey) {
        const aiCandidate = await generateAiReportWithAttempts(
          basicAnalysis,
          profileWithAge,
          knowledgeContext,
          "blood-analysis/comprehensive-report"
        );
        if (aiCandidate === AI_CREDIT_BALANCE_LOW_SENTINEL) {
          aiCreditBalanceLow = true;
          aiReport = "";
        } else {
          aiReport = aiCandidate;
        }
      } else {
        aiReport = "";
        if (ALLOW_DETERMINISTIC_FALLBACK) {
          console.warn(
            "[BloodAnalysis] Comprehensive report: OpenAI key missing; fallback mode enabled by env but disabled for delivery."
          );
        } else {
          console.warn("[BloodAnalysis] Comprehensive report: OpenAI key missing; fallback disabled.");
        }
      }

      const aiStatus =
        !aiReport && (!hasOpenAIKey || aiCreditBalanceLow)
          ? "unavailable"
          : hasOpenAIKey && !aiReport
          ? "processing"
          : "completed";

      res.json({
        success: true,
        extractedPatient,
        markersFound: resolvedMarkers.length,
        report: comprehensiveReport,
        aiNarrative: aiReport,
        aiStatus,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error("[BloodAnalysis] Comprehensive report error:", error);
      res.status(500).json({ error: "Erreur lors de la génération du rapport" });
    }
  });

  /**
   * POST /api/blood-analysis/supplements
   * Get supplement recommendations only
   */
  app.post("/api/blood-analysis/supplements", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const basicAnalysis = await analyzeBloodwork(markers, {
        gender: profile?.gender || "homme",
        age: profile?.age
      });

      const riskProfile = generateComprehensiveRiskProfile(markers, profile || { gender: "homme" });
      const supplements = generateSupplementRecommendations(basicAnalysis.markers, riskProfile);

      res.json({
        success: true,
        supplements,
        priority1Count: supplements.filter(s => s.priority === 1).length,
        priority2Count: supplements.filter(s => s.priority === 2).length,
        priority3Count: supplements.filter(s => s.priority === 3).length
      });
    } catch (error) {
      console.error("[BloodAnalysis] Supplements error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/protocols
   * Get protocol recommendations only
   */
  app.post("/api/blood-analysis/protocols", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const riskProfile = generateComprehensiveRiskProfile(markers, profile || { gender: "homme" });
      const protocols = generateProtocolRecommendations(riskProfile);

      res.json({
        success: true,
        protocols,
        categories: [...new Set(protocols.map(p => p.category))]
      });
    } catch (error) {
      console.error("[BloodAnalysis] Protocols error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/radar-chart
   * Get radar chart data only
   */
  app.post("/api/blood-analysis/radar-chart", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const basicAnalysis = await analyzeBloodwork(markers, {
        gender: profile?.gender || "homme",
        age: profile?.age
      });

      const riskProfile = generateComprehensiveRiskProfile(markers, profile || { gender: "homme" });
      const radarChart = generateBloodRadarChart(basicAnalysis.markers, riskProfile);

      res.json({
        success: true,
        radarChart
      });
    } catch (error) {
      console.error("[BloodAnalysis] Radar chart error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * POST /api/blood-analysis/action-plan
   * Get action plan only
   */
  app.post("/api/blood-analysis/action-plan", async (req, res) => {
    try {
      const { markers, profile } = req.body as {
        markers: BloodMarkerInput[];
        profile: {
          gender: "homme" | "femme";
          age?: string;
        };
      };

      if (!markers || markers.length === 0) {
        res.status(400).json({ error: "Marqueurs requis" });
        return;
      }

      const basicAnalysis = await analyzeBloodwork(markers, {
        gender: profile?.gender || "homme",
        age: profile?.age
      });

      const riskProfile = generateComprehensiveRiskProfile(markers, profile || { gender: "homme" });
      const supplements = generateSupplementRecommendations(basicAnalysis.markers, riskProfile);
      const protocols = generateProtocolRecommendations(riskProfile);
      const actionPlan = generateActionPlan(riskProfile, supplements, protocols);

      res.json({
        success: true,
        actionPlan
      });
    } catch (error) {
      console.error("[BloodAnalysis] Action plan error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * GET /api/blood-analysis/knowledge/:markerId
   * Get knowledge base articles for a specific marker
   */
  app.get("/api/blood-analysis/knowledge/:markerId", async (req, res) => {
    try {
      const { markerId } = req.params;
      const articles = await searchKnowledgeForMarker(markerId, 5);

      res.json({
        success: true,
        markerId,
        articleCount: articles.length,
        articles: articles.map(a => ({
          title: a.title,
          source: a.source,
          category: a.category,
          excerpt: a.content.substring(0, 500) + "..."
        }))
      });
    } catch (error) {
      console.error("[BloodAnalysis] Knowledge search error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  /**
   * GET /api/blood-analysis/knowledge-risk/:riskType
   * Get knowledge base articles for a risk type
   */
  app.get("/api/blood-analysis/knowledge-risk/:riskType", async (req, res) => {
    try {
      const { riskType } = req.params;
      const articles = await searchKnowledgeForRisk(riskType, 5);

      res.json({
        success: true,
        riskType,
        articleCount: articles.length,
        articles: articles.map(a => ({
          title: a.title,
          source: a.source,
          category: a.category,
          excerpt: a.content.substring(0, 500) + "..."
        }))
      });
    } catch (error) {
      console.error("[BloodAnalysis] Knowledge risk search error:", error);
      res.status(500).json({ error: "Erreur" });
    }
  });

  console.log("[BloodAnalysis] Routes registered (comprehensive with recommendations engine)");
}
