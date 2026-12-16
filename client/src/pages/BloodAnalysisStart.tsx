import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { usePaymentConfig } from "@/hooks/use-payment-config";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Loader2, ArrowRight, Check, Shield } from "lucide-react";
import { getMetaAttribution } from "@/lib/analytics";
import { LiveStatsBar } from "@/components/LiveStatsBar";
import { PaymentProviderName } from "@/components/PaymentProviderName";

const PRIMARY_BLUE = "rgb(2,121,232)";
type PaymentRail = "card" | "klarna";

export default function BloodAnalysisStart() {
  const [, navigate] = useLocation();
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [selectedPaymentRail, setPaymentRail] = useState<PaymentRail>("card");
  // Klarna n'existe que côté Stripe : en mode Whop (ou config inconnue), seule la carte reste.
  const { klarnaAvailable } = usePaymentConfig();
  const paymentRail: PaymentRail = klarnaAvailable ? selectedPaymentRail : "card";
  const [healthConsent, setHealthConsent] = useState(false);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const sessionId = urlParams.get("session_id");

    // Stripe return
    if (sessionId) {
      setConfirming(true);
      window.history.replaceState({}, "", "/blood-analysis");
      (async () => {
        try {
          const response = await fetch("/api/stripe/confirm-session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId }),
          });
          const data = await response.json();
          if (response.ok && data.success) {
            if (data.email) localStorage.setItem("neurocore_email", data.email);
            navigate("/auth/login?next=/blood-dashboard&paid=true");
            return;
          }
          setConfirmError(data?.error || "Erreur de confirmation du paiement.");
        } catch {
          setConfirmError("Erreur de confirmation du paiement.");
        } finally {
          setConfirming(false);
        }
      })();
      return;
    }

    // Already logged in → go to dashboard
    const token = typeof window !== "undefined" ? localStorage.getItem("apexlabs_token") : null;
    if (token) {
      navigate("/blood-dashboard");
    }

    // Pre-fill email if stored
    const stored = localStorage.getItem("neurocore_email");
    if (stored) setEmail(stored);
  }, [navigate]);

  const handleCheckout = async () => {
    if (!email || !email.includes("@") || !healthConsent) {
      setConfirmError("Renseigne un email valide et confirme ton consentement au traitement de tes données de santé.");
      return;
    }
    setCheckoutLoading(true);
    try {
      const res = await fetch("/api/stripe/create-checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          planType: "BLOOD_ANALYSIS",
          promoCode: promoCode.trim() || undefined,
          paymentRail,
          healthDataConsent: {
            accepted: true,
            version: "blood-health-consent-v1",
            acceptedAt: new Date().toISOString(),
          },
          ...getMetaAttribution(),
        }),
      });
      const data = await res.json();
      if (data.url) {
        localStorage.setItem("neurocore_email", email);
        window.location.href = data.url;
      } else if (data.free) {
        // Free via promo code
        localStorage.setItem("neurocore_email", email);
        navigate("/auth/login?next=/blood-dashboard&paid=true");
      } else {
        setConfirmError(data.error || "Erreur de création du paiement.");
      }
    } catch {
      setConfirmError("Erreur serveur. Reessaie dans quelques instants.");
    } finally {
      setCheckoutLoading(false);
    }
  };

  if (confirming) {
    return (
      <div className="min-h-screen bg-black text-white">
        <Header />
        <div className="mx-auto max-w-xl px-6 py-20">
          <Card className="border border-white/10 bg-white/5 p-8 text-center space-y-4">
            <Loader2 className="h-8 w-8 animate-spin mx-auto" style={{ color: PRIMARY_BLUE }} />
            <p className="text-sm text-white/60">Confirmation du paiement en cours...</p>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <Header />
      <div className="mx-auto max-w-lg px-6 py-20">
        <div className="text-center mb-8">
          <p className="text-xs uppercase tracking-[0.3em] mb-3" style={{ color: PRIMARY_BLUE }}>Blood Analysis</p>
          <h1 className="text-3xl font-bold mb-3">Obtiens tes 2 analyses sanguines</h1>
          <p className="text-white/50 text-sm">2 crédits sans expiration · 39 biomarqueurs · 6 panels</p>
        </div>

        <Card className="border border-white/10 bg-[#0a0a0a] p-8 space-y-6">
          {/* Price */}
          <div className="text-center">
            <p className="text-4xl font-bold text-white">99€</p>
            <p className="text-white/70 text-sm font-semibold mt-2">Paiement unique, 2 crédits, soit 2 analyses complètes</p>
            <p className="text-white/40 text-xs mt-2">
              Utilisables quand tu veux : idéalement avant les recommandations, puis 2 à 3 mois après.
            </p>
          </div>

          {/* Live social proof */}
          <LiveStatsBar variant="blood" />

          {/* Features */}
          <div className="space-y-2.5">
            {[
              "2 crédits Blood Analysis sans expiration",
              "Comparaison avant / après recommandations",
              "39 biomarqueurs analyses sur 6 panels",
              "Ranges optimaux vs normaux",
              "Plan d'action personnalise et priorise",
              "Dashboard interactif + export PDF",
              "Liste des marqueurs a demander au labo",
            ].map((f) => (
              <div key={f} className="flex items-start gap-2 text-sm text-white/70">
                <Check className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: PRIMARY_BLUE }} />
                <span>{f}</span>
              </div>
            ))}
          </div>

          {/* Email */}
          <div>
            <label className="text-xs text-white/40 block mb-1.5">Ton email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ton@email.com"
              aria-label="Ton adresse email"
              className="w-full px-4 py-3 rounded-lg bg-white/5 border border-white/10 text-white text-sm placeholder:text-white/30 focus:outline-none focus:border-blue-500 transition-colors"
            />
          </div>

          {/* Promo code */}
          <div>
            <label className="text-xs text-white/40 block mb-1.5">Code promo (optionnel)</label>
            <input
              type="text"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              placeholder="Ex: PEPBLOOD-XXXXXX"
              aria-label="Code d'accès Blood Analysis"
              className="w-full px-4 py-3 rounded-lg bg-white/5 border border-white/10 text-white text-sm placeholder:text-white/30 focus:outline-none focus:border-blue-500 transition-colors font-mono"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-4 text-xs leading-5 text-white/65">
            <input
              type="checkbox"
              checked={healthConsent}
              onChange={(event) => {
                setHealthConsent(event.target.checked);
                if (event.target.checked) setConfirmError(null);
              }}
              className="mt-1 h-4 w-4 shrink-0 accent-blue-500"
              required
            />
            <span>
              J’accepte explicitement que mes <strong className="text-white/85">données de santé</strong>, notamment mes résultats biologiques, soient collectées et traitées par APEXLABS pour produire mes analyses personnalisées, conformément à la{" "}
              <a href="/politique-confidentialite" target="_blank" rel="noreferrer" className="text-blue-400 underline">
                politique de confidentialité
              </a>.
            </span>
          </label>

          {confirmError && (
            <p className="text-sm text-red-400 text-center">{confirmError}</p>
          )}

          <div className={`grid ${klarnaAvailable ? "grid-cols-2" : "grid-cols-1"} gap-2`}>
            <button
              type="button"
              onClick={() => setPaymentRail("card")}
              className={`rounded-lg border px-4 py-3 text-sm font-semibold transition-colors ${
                paymentRail === "card"
                  ? "border-blue-500 bg-blue-500/15 text-white"
                  : "border-white/10 bg-white/5 text-white/50 hover:border-white/30"
              }`}
              aria-pressed={paymentRail === "card"}
            >
              Carte
            </button>
            {klarnaAvailable && (
              <button
                type="button"
                onClick={() => setPaymentRail("klarna")}
                className={`rounded-lg border px-4 py-3 text-sm font-semibold transition-colors ${
                  paymentRail === "klarna"
                    ? "border-blue-500 bg-blue-500/15 text-white"
                    : "border-white/10 bg-white/5 text-white/50 hover:border-white/30"
                }`}
                aria-pressed={paymentRail === "klarna"}
              >
                Klarna
              </button>
            )}
          </div>

          {/* CTA */}
          <Button
            className="w-full py-6 text-sm font-semibold rounded-lg flex items-center justify-center gap-2"
            style={{ backgroundColor: PRIMARY_BLUE, color: "#fff" }}
            onClick={handleCheckout}
            disabled={checkoutLoading || !email.includes("@") || !healthConsent}
          >
            {checkoutLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                {promoCode.trim()
                  ? "Utiliser mon code promo"
                  : paymentRail === "klarna"
                  ? "Payer 99€ avec Klarna"
                  : "Payer 99€ par carte"}
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>

          <div className="flex items-center justify-center gap-3 text-[10px] text-white/30">
            <Shield className="w-3 h-3" />
            <span>Paiement sécurisé par <PaymentProviderName /> · RGPD</span>
          </div>
        </Card>
      </div>
      <Footer />
    </div>
  );
}
