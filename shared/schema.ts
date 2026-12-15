import { z } from "zod";

// Audit Types (internal DB names - DO NOT CHANGE, used in existing DB records)
export const AuditType = {
  GRATUIT: "GRATUIT",
  PREMIUM: "PREMIUM",
  ELITE: "ELITE",
} as const;

// Display names mapping (frontend)
export const AuditTypeDisplayNames = {
  GRATUIT: "Discovery Scan",
  PREMIUM: "Anabolic Bioscan",
  ELITE: "Ultimate Scan",
} as const;

// Reverse mapping for URL slugs
export const AuditTypeFromSlug = {
  "discovery-scan": "GRATUIT",
  "anabolic-bioscan": "PREMIUM",
  "ultimate-scan": "ELITE",
} as const;

export type AuditTypeEnum = (typeof AuditType)[keyof typeof AuditType];

// Audit Status
export const AuditStatus = {
  STARTED: "STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  COMPLETED: "COMPLETED",
  ABANDONED: "ABANDONED",
} as const;

// Report Delivery Status
export const ReportDeliveryStatus = {
  PENDING: "PENDING",
  GENERATING: "GENERATING",
  SCHEDULED: "SCHEDULED",
  READY: "READY",
  SENT: "SENT",
  FAILED: "FAILED",
  EMAIL_FAILED: "EMAIL_FAILED",
  NEEDS_REVIEW: "NEEDS_REVIEW",
  NEED_PHOTOS: "NEED_PHOTOS",
  BATCH_REVIEW: "BATCH_REVIEW",
  BATCH_READY: "BATCH_READY",
  SENDING: "SENDING",
  SUPERSEDED: "SUPERSEDED",
} as const;

export type ReportDeliveryStatusEnum = (typeof ReportDeliveryStatus)[keyof typeof ReportDeliveryStatus];

// Report Job Status
export const ReportJobStatus = {
  PENDING: "pending",
  GENERATING: "generating",
  COMPLETED: "completed",
  FAILED: "failed",
} as const;

export type ReportJobStatusEnum = (typeof ReportJobStatus)[keyof typeof ReportJobStatus];

// Report Job (persisted in DB)
export interface ReportJob {
  auditId: string;
  status: ReportJobStatusEnum;
  progress: number;
  currentSection: string;
  error: string | null;
  attemptCount: number;
  startedAt: Date | string;
  updatedAt: Date | string;
  lastProgressAt: Date | string;
  completedAt: Date | string | null;
}

export type AuditStatusEnum = (typeof AuditStatus)[keyof typeof AuditStatus];

// User
export interface User {
  id: string;
  email: string;
  name?: string;
  credits?: number;
  createdAt: string | Date;
}

export const insertUserSchema = z.object({
  email: z.string().email(),
  name: z.string().optional(),
  credits: z.number().int().nonnegative().optional(),
});

export type InsertUser = z.infer<typeof insertUserSchema>;

// Audit
export interface Audit {
  id: string;
  userId: string;
  email: string;
  type: AuditTypeEnum;
  status: AuditStatusEnum;
  responses: Record<string, unknown>;
  scores: Record<string, number>;
  narrativeReport?: unknown;
  // Optionnels: utilisés pour cache/traçabilité (peuvent être absents selon stockage)
  reportTxt?: string;
  reportHtml?: string;
  reportGeneratedAt?: string | Date | null;
  reportDeliveryStatus: ReportDeliveryStatusEnum;
  reportScheduledFor?: string | Date | null;
  reportSentAt?: string | Date;
  createdAt: string | Date;
  completedAt?: string | Date;
}

export const insertAuditSchema = z.object({
  userId: z.string(),
  type: z.enum(["GRATUIT", "PREMIUM", "ELITE"]),
  responses: z.record(z.unknown()).optional().default({}),
});

export type InsertAudit = z.infer<typeof insertAuditSchema>;

// Questionnaire Progress
export interface QuestionnaireProgress {
  id: string;
  email: string;
  currentSection: number;
  totalSections: number;
  percentComplete: number;
  responses: Record<string, unknown>;
  status: AuditStatusEnum;
  startedAt: string | Date;
  lastActivityAt: string | Date;
}

export const saveProgressSchema = z.object({
  email: z.string().email(),
  currentSection: z.number().min(0).max(50),
  totalSections: z.number().min(1).max(50).optional(),
  responses: z.record(z.unknown()),
});

export type SaveProgressInput = z.infer<typeof saveProgressSchema>;

// Questionnaire sections configuration
export const QUESTIONNAIRE_SECTIONS = [
  {
    id: "profil-base",
    title: "Profil de Base",
    icon: "User",
    description: "Informations personnelles de base",
  },
  {
    id: "composition-corporelle",
    title: "Composition Corporelle",
    icon: "Scale",
    description: "Mesures et proportions corporelles",
  },
  {
    id: "metabolisme-energie",
    title: "Métabolisme & Énergie",
    icon: "Zap",
    description: "Niveau d'énergie et métabolisme",
  },
  {
    id: "nutrition-tracking",
    title: "Nutrition & Tracking",
    icon: "Apple",
    description: "Habitudes alimentaires",
  },
  {
    id: "digestion-microbiome",
    title: "Digestion & Microbiome",
    icon: "Beaker",
    description: "Santé digestive",
  },
  {
    id: "activite-performance",
    title: "Activité & Performance",
    icon: "Dumbbell",
    description: "Exercice et performance physique",
  },
  {
    id: "sommeil-recuperation",
    title: "Sommeil & Récupération",
    icon: "Moon",
    description: "Qualité du sommeil",
  },
  {
    id: "hrv-cardiaque",
    title: "HRV & Cardiaque",
    icon: "Heart",
    description: "Variabilité cardiaque",
  },
  {
    id: "cardio-endurance",
    title: "Cardio & Endurance",
    icon: "Timer",
    description: "Capacité aérobique et Zone 2",
  },
  {
    id: "analyses-biomarqueurs",
    title: "Analyses & Biomarqueurs",
    icon: "TestTube",
    description: "Analyses sanguines",
  },
  {
    id: "hormones-stress",
    title: "Hormones & Stress",
    icon: "Activity",
    description: "Profil hormonal et stress",
  },
  {
    id: "lifestyle-substances",
    title: "Lifestyle & Substances",
    icon: "Coffee",
    description: "Mode de vie",
  },
  {
    id: "biomecanique-mobilite",
    title: "Biomécanique & Mobilité",
    icon: "Bone",
    description: "Posture et mobilité",
  },
  {
    id: "psychologie-mental",
    title: "Psychologie & Mental",
    icon: "HeartHandshake",
    description: "Équilibre psychologique",
  },
  {
    id: "neurotransmetteurs",
    title: "Neurotransmetteurs",
    icon: "Brain",
    description: "Équilibre cérébral",
  },
  {
    id: "analyse-posturale",
    title: "Analyse Posturale",
    icon: "Camera",
    description: "Photos pour analyse biomécanique complète",
  },
] as const;

// Question types
export type QuestionType = "text" | "number" | "select" | "radio" | "checkbox" | "scale" | "textarea" | "photo";

export interface Question {
  id: string;
  sectionId: string;
  type: QuestionType;
  label: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  min?: number;
  max?: number;
  unit?: string;
  helpText?: string;
  showFor?: "homme" | "femme" | "all";
}

// Pricing Plans

export const PRICING_PLANS = [
  {
    id: "gratuit",
    name: "Discovery Scan",
    price: 0,
    priceLabel: "Gratuit",
    subtitle: "Pour tester",
    description: "Questionnaire 66 questions + rapport decouverte",
    icon: "Star",
    color: "slate",
    href: "/offers/discovery-scan",
    features: [
      "Résumé Exécutif",
      "Analyse Anthropométrique",
      "Profil Métabolique de Base",
      "Plan d'Action 30 Jours",
    ],
    lockedFeatures: ["10 sections verrouillées"],
    popular: false,
    cta: "Commencer gratuitement",
  },
  {
    id: "anabolic",
    name: "Anabolic Bioscan",
    price: 59,
    priceLabel: "59€",
    subtitle: "Paiement unique",
    description: "Analyse complete 16 domaines + protocoles personnalises",
    icon: "Crown",
    color: "emerald",
    href: "/offers/anabolic-bioscan",
    coachingNote: "Deduit de ton coaching",
    features: [
      "16 sections d'analyse completes",
      "Profil Hormonal complet",
      "Digestion & Microbiome",
      "Protocole Nutrition detaille",
      "Protocole Supplements",
      "Feuille de Route 90 Jours",
    ],
    lockedFeatures: [],
    popular: true,
    cta: "Choisir Anabolic Bioscan",
  },
  {
    id: "blood",
    name: "Blood Analysis",
    price: 99,
    priceLabel: "99€",
    subtitle: "Paiement unique · 2 analyses",
    description: "2 crédits utilisables quand tu veux pour comparer tes bilans",
    icon: "Beaker",
    color: "red",
    href: "/offers/blood-analysis",
    features: [
      "2 crédits Blood Analysis sans expiration",
      "Bilan initial + contrôle à 2-3 mois",
      "Upload PDF bilan sanguin",
      "Ranges OPTIMAUX vs normaux",
      "Détection patterns (Low T, Thyroid...)",
      "Radar de risques par catégorie",
      "Protocole suppléments personnalisé",
      "Sources scientifiques citées",
    ],
    lockedFeatures: [],
    popular: false,
    cta: "Analyser mon sang",
  },
  {
    id: "ultimate",
    name: "Ultimate Scan",
    price: 79,
    priceLabel: "79€",
    subtitle: "Paiement unique",
    description: "Anabolic Bioscan + analyse posturale + blessures",
    icon: "Zap",
    color: "cyan",
    href: "/offers/ultimate-scan",
    coachingNote: "Deduit de ton coaching Private Lab",
    features: [
      "Tout l'Anabolic Bioscan inclus",
      "Analyse HRV avancee",
      "Questions blessures & douleurs",
      "Protocole rehabilitation",
      "Acces coach prioritaire",
    ],
    lockedFeatures: [],
    popular: false,
    cta: "Choisir Ultimate Scan",
  },
  {
    id: "formcheck",
    name: "FormCheck",
    price: 9.9,
    priceLabel: "Dès 9,90 €",
    subtitle: "Analyse vidéo automatique",
    description: "Analyse technique de ta série en vidéo, rapport PDF annoté par email",
    icon: "Video",
    color: "green",
    href: "/offers/formcheck",
    features: [
      "Note technique sur 100",
      "Contrôle de l'exercice filmé",
      "3 corrections prioritaires",
      "Captures annotées de ta vidéo",
      "Rapport PDF par email",
      "Packs de 1, 3 ou 6 analyses",
    ],
    lockedFeatures: [],
    popular: false,
    cta: "Découvrir FormCheck",
  },
] as const;

// Review system
export const ReviewStatus = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
} as const;

export type ReviewStatusEnum = (typeof ReviewStatus)[keyof typeof ReviewStatus];

export const ReviewAuditType = {
  DISCOVERY: "DISCOVERY",
  ANABOLIC_BIOSCAN: "ANABOLIC_BIOSCAN",
  ULTIMATE_SCAN: "ULTIMATE_SCAN",
  BLOOD_ANALYSIS: "BLOOD_ANALYSIS",
  PEPTIDES_ENGINE: "PEPTIDES_ENGINE",
} as const;

export type ReviewAuditTypeEnum = (typeof ReviewAuditType)[keyof typeof ReviewAuditType];

export interface Review {
  id: string;
  auditId: string;
  userId?: string;
  email: string;
  auditType: ReviewAuditTypeEnum;
  rating: number;
  comment: string;
  status: ReviewStatusEnum;
  promoCode?: string;
  promoCodeSentAt?: string | Date;
  adminNotes?: string;
  createdAt: string | Date;
  reviewedAt?: string | Date;
  reviewedBy?: string;
}

export const insertReviewSchema = z.object({
  auditId: z.string(),
  userId: z.string().optional(),
  email: z.string().email("Email invalide"),
  auditType: z.enum(["DISCOVERY", "ANABOLIC_BIOSCAN", "ULTIMATE_SCAN", "BLOOD_ANALYSIS", "PEPTIDES_ENGINE"]),
  rating: z.number().min(1).max(5),
  comment: z.string().min(10, "Le commentaire doit contenir au moins 10 caractères"),
});

export type InsertReview = z.infer<typeof insertReviewSchema>;

// ==================== ORDER MANAGEMENT ====================

export const OrderStatus = {
  PENDING: "pending",
  PAID: "paid",
  REFUNDED: "refunded",
  PARTIAL_REFUND: "partial_refund",
  PAYMENT_REVIEW: "payment_review",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const;

export type OrderStatusEnum = (typeof OrderStatus)[keyof typeof OrderStatus];

export const ProductType = {
  GRATUIT: "GRATUIT",
  PREMIUM: "PREMIUM",
  ELITE: "ELITE",
  BURNOUT: "BURNOUT",
  BLOOD_ANALYSIS: "BLOOD_ANALYSIS",
  PEPTIDES_ENGINE: "PEPTIDES_ENGINE",
} as const;

export type ProductTypeEnum = (typeof ProductType)[keyof typeof ProductType];

export const ProductDisplayNames: Record<ProductTypeEnum, string> = {
  GRATUIT: "Discovery Scan",
  PREMIUM: "Anabolic Bioscan",
  ELITE: "Ultimate Scan",
  BURNOUT: "Burnout Engine",
  BLOOD_ANALYSIS: "Blood Analysis",
  PEPTIDES_ENGINE: "Peptides Engine",
};

export const ProductPriceCents: Record<ProductTypeEnum, number> = {
  GRATUIT: 0,
  PREMIUM: 5900,
  ELITE: 7900,
  BURNOUT: 3900,
  BLOOD_ANALYSIS: 9900,
  PEPTIDES_ENGINE: 39900,
};

export interface Order {
  id: string;
  userId: string | null;
  email: string;
  productType: ProductTypeEnum;
  productName: string;
  amountCents: number;
  currency: string;
  discountCents: number;
  promoCode: string | null;
  promoCodeId: string | null;
  finalAmountCents: number;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripeCustomerId: string | null;
  paypalOrderId: string | null;
  /** "stripe" (historique), "paypal" ou "whop". Absent sur les anciennes lignes = Stripe/PayPal selon les colonnes. */
  paymentProvider?: string | null;
  /** Whop : id de la checkout configuration (`ch_…`). */
  providerCheckoutId?: string | null;
  /** Whop : id du paiement (`pay_…`). */
  providerPaymentId?: string | null;
  /** Whop : id du dernier remboursement (`rf_…`) ou du paiement remboursé. */
  providerRefundId?: string | null;
  status: OrderStatusEnum;
  refundAmountCents: number;
  refundReason: string | null;
  refundStripeId: string | null;
  refundedAt: Date | string | null;
  refundedBy: string | null;
  auditId: string | null;
  bloodReportId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date | string;
  paidAt: Date | string | null;
  updatedAt: Date | string;
}

export interface CreateOrderInput {
  email: string;
  userId?: string | null;
  productType: ProductTypeEnum;
  productName?: string;
  amountCents: number;
  currency?: string;
  discountCents?: number;
  promoCode?: string | null;
  promoCodeId?: string | null;
  finalAmountCents?: number;
  stripeCheckoutSessionId?: string | null;
  paypalOrderId?: string | null;
  paymentProvider?: string | null;
  providerCheckoutId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface OrderSummary {
  totalOrders: number;
  totalRevenueCents: number;
  totalRefundedCents: number;
  netRevenueCents: number;
  byProduct: Record<string, { count: number; revenueCents: number }>;
  byStatus: Record<string, number>;
}

export interface PromoCodeUsage {
  id: string;
  promoCodeId: string;
  promoCode: string;
  userId: string | null;
  email: string;
  orderId: string;
  discountPercent: number;
  discountAmountCents: number;
  usedAt: Date | string;
}
