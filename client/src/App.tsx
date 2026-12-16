import { Switch, Route, useLocation } from "wouter";
import { Suspense, lazy, useEffect, Component, type ReactNode } from "react";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/ThemeProvider";
import NotFound from "@/pages/not-found";
import Landing from "@/pages/Landing";
import { CookieConsent } from "@/components/CookieConsent";
import { BlackFridayBar } from "@/components/BlackFridayBar";
import { MedicalDisclaimer } from "@/components/MedicalDisclaimer";
import { WhatsAppConversionHub } from "@/components/WhatsAppConversionHub";
import { isDiscoveryQuestionnaireHref, trackDiscoveryFunnelStep } from "@/lib/analytics";
import { canonicalUrlFor, isNoindexPath } from "@shared/indexingRules";

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center gap-4">
          <h1 className="text-xl font-bold">Une erreur est survenue</h1>
          <button
            className="px-4 py-2 bg-cyan-500 text-black rounded hover:bg-cyan-400"
            onClick={() => { this.setState({ hasError: false }); window.location.href = "/"; }}
          >
            Retour à l'accueil
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const Questionnaire = lazy(() => import("@/pages/Questionnaire"));
const Checkout = lazy(() => import("@/pages/Checkout"));
const DashboardRouter = lazy(() => import("@/pages/DashboardRouter"));
const BloodAnalysisReport = lazy(() => import("@/pages/BloodAnalysisReport"));
const AuditDetail = lazy(() => import("@/pages/AuditDetail"));
const AdminReviews = lazy(() => import("@/pages/AdminReviews"));
const AdminDashboard = lazy(() => import("@/pages/AdminDashboard"));
const Login = lazy(() => import("@/pages/auth/Login"));
const CheckEmail = lazy(() => import("@/pages/auth/CheckEmail"));
const Verify = lazy(() => import("@/pages/auth/Verify"));
const MentionsLegales = lazy(() => import("@/pages/MentionsLegales"));
const CGV = lazy(() => import("@/pages/CGV"));
const TestAudit = lazy(() => import("@/pages/TestAudit"));
const FAQ = lazy(() => import("@/pages/FAQ"));
const PolitiqueConfidentialite = lazy(() => import("@/pages/PolitiqueConfidentialite"));
const Report = lazy(() => import("@/pages/Report"));
const BloodAnalysisDashboard = lazy(() => import("@/pages/BloodAnalysisDashboard"));
const BloodReportModern = lazy(() => import("@/pages/BloodReportModern"));
const BloodAnalysisStart = lazy(() => import("@/pages/BloodAnalysisStart"));
const BloodAnalysisLegacyRedirect = lazy(() => import("@/pages/BloodAnalysisLegacyRedirect"));
const PeptidesEngineOffer = lazy(() => import("@/pages/offers/PeptidesEngineOffer"));
const PeptidesEnginePage = lazy(() => import("@/pages/PeptidesEnginePage"));
const PeptidesPreviewPage = lazy(() => import("@/pages/PeptidesPreviewPage"));
const PeptidesEngineReport = lazy(() => import("@/pages/PeptidesEngineReport"));
const Blog = lazy(() => import("@/pages/Blog"));
const BlogArticle = lazy(() => import("@/pages/BlogArticle"));
const BlogCategory = lazy(() => import("@/pages/BlogCategory"));
const BlogPillar = lazy(() => import("@/pages/BlogPillar"));
const Press = lazy(() => import("@/pages/Press"));
const DeductionCoaching = lazy(() => import("@/pages/DeductionCoaching"));
const ApexLabs = lazy(() => import("@/pages/ApexLabs"));
const DiscoveryScanReport = lazy(() => import("@/pages/DiscoveryScanReport"));
const AnabolicScanReport = lazy(() => import("@/pages/AnabolicScanReport"));
const UltimateScanReport = lazy(() => import("@/pages/UltimateScanReport"));
const BloodClientDashboard = lazy(() => import("@/pages/BloodClientDashboard"));
const ConversionsPublic = lazy(() => import("@/pages/ConversionsPublic"));
const CoachingOffer = lazy(() => import("@/pages/CoachingOffer"));

// Offer Pages
const AuditGratuit = lazy(() => import("@/pages/offers/AuditGratuit"));
const AuditPremium = lazy(() => import("@/pages/offers/AuditPremium"));
const BloodAnalysisOffer = lazy(() => import("@/pages/offers/BloodAnalysisOffer"));
const ProPanel = lazy(() => import("@/pages/offers/ProPanel"));
const FormCheck = lazy(() => import("@/pages/offers/FormCheck"));
const GuidePeptides = lazy(() => import("@/pages/offers/GuidePeptides"));
const GuidePeptidesMerci = lazy(() => import("@/pages/GuidePeptidesMerci"));
const AnabolicCode = lazy(() => import("@/pages/offers/AnabolicCode"));
const AnabolicCodeMerci = lazy(() => import("@/pages/AnabolicCodeMerci"));
const FormCheckUpload = lazy(() => import("@/pages/FormCheckUpload"));
const DiscoveryScanAds = lazy(() => import("@/pages/DiscoveryScanAds"));

const PAGE_TITLES: Record<string, string> = {
  "/": "APEXLABS by Achzod | Optimisation Humaine & Bio-Data",
  "/offers/discovery-scan": "Discovery Scan Gratuit - Diagnostic Santé Complet | APEXLABS",
  "/ads/discovery-scan": "Discovery Scan - Questionnaire Gratuit | APEXLABS",
  "/offers/anabolic-bioscan": "Anabolic Bioscan - Profil Hormonal Complet | APEXLABS",
  "/offers/blood-analysis": "Blood Analysis - Bilan Sanguin Optimisé | APEXLABS",
  "/offers/ultimate-scan": "Ultimate Scan - L'Analyse La Plus Complète | APEXLABS",
  "/offers/formcheck": "FormCheck - Analyse Vidéo de Tes Mouvements | APEXLABS",
  "/formcheck/upload": "Envoyer ma vidéo FormCheck | APEXLABS",
  "/offers/guide-peptides": "Peptides, le guide de référence par AchZod | Ebook PDF 99 €",
  "/guide-peptides/merci": "Merci, ton guide Peptides arrive | AchZod",
  "/offers/anabolic-code": "Anabolic Code : HGH, IGF-1 et peptides | Ebook PDF 59 €",
  "/anabolic-code/merci": "Merci, ton ebook Anabolic Code arrive | AchZod",
  "/offers/peptides-engine": "Peptides Engine - Protocole Peptides Personnalisé | APEXLABS",
  "/peptides-engine": "Questionnaire Peptides | APEXLABS",
  "/peptides-preview": "Aperçu Peptides Personnalisé | APEXLABS",
  "/questionnaire": "Questionnaire | APEXLABS",
  "/audit-complet/questionnaire": "Questionnaire | APEXLABS",
  "/audit-complet/checkout": "Checkout | APEXLABS",
  "/blood-analysis": "Blood Analysis | APEXLABS",
  "/blood-dashboard": "Dashboard Blood | APEXLABS",
  "/dashboard": "Mes Audits | APEXLABS",
  "/blog": "Blog | APEXLABS by Achzod",
  "/press": "Presse | APEXLABS",
  "/faq": "FAQ | APEXLABS",
  "/login": "Connexion | APEXLABS",
  "/auth/login": "Connexion | APEXLABS",
  "/auth/check-email": "Vérifie ton email | APEXLABS",
  "/mentions-legales": "Mentions légales | APEXLABS",
  "/cgv": "Conditions générales de vente | APEXLABS",
  "/politique-confidentialite": "Politique de confidentialité | APEXLABS",
  "/deduction-coaching": "Déduction coaching | APEXLABS",
  "/offre-coaching": "Offre coaching exceptionnelle | AchZod Coaching",
  "/blog/pilier/perte-de-gras": "Perte de Gras | Guides APEXLABS",
  "/blog/pilier/testosterone-hormones": "Testostérone & Hormones | Guides APEXLABS",
  "/blog/pilier/bilan-sanguin": "Bilan Sanguin | Guides APEXLABS",
  "/blog/pilier/peptides-peds": "Peptides & PEDs | Guides APEXLABS",
};

// Titles mirror the server-rendered <title> (server/static.ts) so the tab
// title does not change after hydration.
// Scroll to top + dynamic title + canonical URL + analytics on route change
function ScrollToTop() {
  const [location] = useLocation();

  useEffect(() => {
    const trackQuestionnaireLink = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest('a[href]');
      const href = link?.getAttribute('href');
      if (href && isDiscoveryQuestionnaireHref(href, window.location.origin)) {
        trackDiscoveryFunnelStep('discovery_cta_click');
      }
    };
    // Capture before Wouter changes the URL so page_path remains the CTA source.
    document.addEventListener('click', trackQuestionnaireLink, true);
    return () => document.removeEventListener('click', trackQuestionnaireLink, true);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);

    // Update page title
    const title = PAGE_TITLES[location] || "APEXLABS by Achzod";
    document.title = title;

    // Track page view in GA4. Consent Mode v2 (advanced): sent for every
    // visitor, cookieless until the banner is accepted.
    if (typeof window !== 'undefined' && window.gtag) {
      window.gtag('event', 'page_view', {
        page_path: location,
        page_title: title,
        page_location: window.location.href,
      });
    }
    if (location === '/offers/discovery-scan' || location === '/ads/discovery-scan') {
      trackDiscoveryFunnelStep('discovery_landing_viewed');
    }

    // Update canonical URL dynamically. Flow pages (questionnaires, uploads)
    // keep the canonical of their offer landing and stay noindex, the same as
    // the server-rendered HTML (shared/indexingRules.ts).
    const canonicalHref = canonicalUrlFor(location);
    const canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (canonical) {
      canonical.href = canonicalHref;
    }

    // Update og:url
    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) {
      ogUrl.setAttribute("content", canonicalHref);
    }

    const robots = document.querySelector('meta[name="robots"]');
    if (robots && isNoindexPath(location)) {
      robots.setAttribute("content", "noindex, follow");
      robots.setAttribute("data-flow-noindex", "1");
    } else if (robots?.getAttribute("data-flow-noindex") === "1") {
      // Leaving a flow page inside the SPA: restore the indexable default.
      robots.setAttribute("content", "index, follow");
      robots.removeAttribute("data-flow-noindex");
    }
  }, [location]);

  return null;
}

function ConditionalWhatsAppConversionHub() {
  const [location] = useLocation();
  if (location === "/peptides-preview" || location === "/offers/peptides-engine" || location === "/offre-coaching") return null;
  // Guide Peptides : page de vente claire, un seul appel à l'action.
  if (location === "/offers/guide-peptides" || location === "/guide-peptides/merci") return null;
  if (location === "/offers/anabolic-code" || location === "/anabolic-code/merci") return null;
  return <WhatsAppConversionHub />;
}

function InteractiveMedicalDisclaimer() {
  const [location] = useLocation();
  const needsStandaloneDisclaimer = [
    "/questionnaire",
    "/audit-complet/questionnaire",
    "/audit-complet/checkout",
    "/peptides-preview",
    "/peptides-engine",
  ].includes(location);
  return needsStandaloneDisclaimer ? <MedicalDisclaimer compact /> : null;
}

function Router() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-black text-white flex items-center justify-center">Chargement...</div>}>
      <Switch>
        <Route path="/" component={Landing} />
        <Route path="/apexlabs" component={ApexLabs} />
        <Route path="/audit-complet" component={Landing} />
        <Route path="/audit-complet/questionnaire" component={Questionnaire} />
        <Route path="/questionnaire" component={Questionnaire} />
        <Route path="/audit-complet/checkout" component={Checkout} />
        <Route path="/blood-dashboard" component={BloodClientDashboard} />
        <Route path="/blood-analysis" component={BloodAnalysisStart} />
        <Route path="/blood-analysis/dashboard/:reportId" component={BloodAnalysisLegacyRedirect} />
        <Route path="/blood-analysis/:reportId" component={BloodAnalysisLegacyRedirect} />

        {/* Offer Pages - New Names */}
        <Route path="/offers/discovery-scan" component={AuditGratuit} />
        <Route path="/offers/anabolic-bioscan" component={AuditPremium} />
        <Route path="/offers/blood-analysis" component={BloodAnalysisOffer} />
        <Route path="/offers/ultimate-scan" component={ProPanel} />
        <Route path="/offers/formcheck" component={FormCheck} />
        <Route path="/formcheck/upload" component={FormCheckUpload} />
        <Route path="/offers/guide-peptides" component={GuidePeptides} />
        <Route path="/guide-peptides/merci" component={GuidePeptidesMerci} />
        <Route path="/offers/anabolic-code" component={AnabolicCode} />
        <Route path="/anabolic-code/merci" component={AnabolicCodeMerci} />
        <Route path="/offers/peptides-engine" component={PeptidesEngineOffer} />
        <Route path="/peptides-preview" component={PeptidesPreviewPage} />
        <Route path="/peptides-engine" component={PeptidesEnginePage} />
        <Route path="/peptides/:id" component={PeptidesEngineReport} />

        {/* Google Ads Landing Page - Compliant */}
        <Route path="/ads/discovery-scan" component={DiscoveryScanAds} />

        {/* Legacy routes - redirects */}
        <Route path="/offers/audit-gratuit" component={AuditGratuit} />
        <Route path="/offers/audit-premium" component={AuditPremium} />
        <Route path="/offers/pro-panel" component={ProPanel} />

        {/* Ultrahuman-style Reports */}
        <Route path="/scan/:auditId" component={DiscoveryScanReport} />
        <Route path="/anabolic/:auditId" component={AnabolicScanReport} />
        <Route path="/ultimate/:auditId" component={UltimateScanReport} />

        <Route path="/dashboard" component={DashboardRouter} />
        <Route path="/analysis/:reportId" component={BloodAnalysisDashboard} />
        <Route path="/blood-report/:reportId" component={BloodReportModern} />
        <Route path="/login" component={Login} />
        <Route path="/dashboard/:auditId" component={AuditDetail} />
        <Route path="/auth/login" component={Login} />
        <Route path="/auth/check-email" component={CheckEmail} />
        <Route path="/auth/verify" component={Verify} />
        <Route path="/mentions-legales" component={MentionsLegales} />
        <Route path="/cgv" component={CGV} />
        <Route path="/politique-confidentialite" component={PolitiqueConfidentialite} />
        <Route path="/faq" component={FAQ} />
        <Route path="/blog" component={Blog} />
        <Route path="/blog/pilier/:slug" component={BlogPillar} />
        <Route path="/blog/categorie/:slug" component={BlogCategory} />
        <Route path="/blog/:slug" component={BlogArticle} />
        <Route path="/press" component={Press} />
        <Route path="/deduction-coaching" component={DeductionCoaching} />
        <Route path="/offre-coaching" component={CoachingOffer} />
        <Route path="/test" component={TestAudit} />
        <Route path="/report" component={Report} />
        <Route path="/report/:auditId" component={Report} />
        <Route path="/admin" component={AdminDashboard} />
        <Route path="/admin/reviews" component={AdminReviews} />
        <Route path="/admin/conversions-tracker" component={lazy(() => import("@/pages/ConversionsTracker"))} />
        <Route path="/conversions" component={ConversionsPublic} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <TooltipProvider>
            <ScrollToTop />
            <Toaster />
            <BlackFridayBar />
            <Router />
            <InteractiveMedicalDisclaimer />
            <ConditionalWhatsAppConversionHub />
            <CookieConsent />
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
