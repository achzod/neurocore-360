/**
 * Ebook « Anabolic Code » (PDF, 59 € TTC) : page de vente.
 * Texte repris de la fiche produit achzodcoaching.com (Webflow), offre déplacée sur Apex le 16/12/2026.
 * Paiement : POST /api/anabolic-code/checkout (Whop si PAYMENT_PROVIDER=whop, sinon Stripe), sans compte.
 * Livraison : lien de téléchargement privé par email (server/anabolicCode).
 * Même design clair que le Guide Peptides.
 */

import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight, Check, ChevronDown, FileText, Loader2, Lock, MailCheck } from "lucide-react";
import { AchzodWordmark, GP, GuideFooter, GuidePeptidesFonts, POPPINS } from "@/pages/offers/GuidePeptides";
import { PaymentProviderName } from "@/components/PaymentProviderName";

export const ANABOLIC_CODE_COVER =
  "https://cdn.prod.website-files.com/5fd0a9c447b7bb9814a00d71/6851ebc888d485c358317cfe_Ebook%20Anabolic%20Code%20Cover-min.jpg";
const PRICE = "59\u00a0€";
const CTA_LABEL = `Je veux l'ebook · ${PRICE}`;
const TITLE = "Anabolic Code : la science interdite de l'HGH, de l'IGF-1 et des peptides au service de ta mutation corporelle";

const STEPS: Array<{ title: string; body: ReactNode }> = [
  {
    title: "Étape 1 : Maîtriser l'Axe GH/IGF-1 – Le Chef d'Orchestre Métabolique.",
    body: <>Vous apprendrez pourquoi la GH n'est PAS une hormone de l'hypertrophie, mais le véritable <strong>maître de la perte de graisse</strong>. Nous démystifierons son action et vous donnerons les clés pour comprendre son rythme, ses limites, et son lien fascinant avec la longévité.</>,
  },
  {
    title: "Étape 2 : Décoder les Stéroïdes Androgènes – La Puissance Directe.",
    body: <>Nous plongerons au cœur de la cellule musculaire pour voir comment les stéroïdes <strong>forcent la croissance en reprogrammant votre ADN</strong>. Vous comprendrez enfin la chimie qui se cache derrière chaque molécule, comment ils agissent sur les cellules souches musculaires, et quel est le coût hormonal inévitable de cette puissance.</>,
  },
  {
    title: "Étape 3 : Explorer le Monde des Peptides – La Précision Chirurgicale.",
    body: <>Vous entrerez dans la nouvelle frontière de l'optimisation. Ce compendium détaillé vous servira de guide de référence pour la <strong>réparation des tissus</strong> (BPC-157, TB-500), la <strong>stimulation "propre" de la GH</strong> (Ipamorelin), l'<strong>optimisation métabolique</strong> (agonistes GLP-1) et la <strong>performance cognitive</strong>.</>,
  },
  {
    title: "Étape 4 : L'Art de la Synergie – Le Niveau Expert.",
    body: <>C'est l'étape finale de votre transformation. Vous découvrirez les interactions secrètes entre ces systèmes et apprendrez à penser de manière holistique pour construire des stratégies où <strong>1 + 1 = 3</strong>. C'est le niveau de compréhension qui sépare ceux qui subissent leur biologie de ceux qui la pilotent.</>,
  },
];

const AUDIENCE: ReactNode[] = [
  <>Aux <strong>athlètes et pratiquants de musculation sérieux</strong>, qui sentent qu'ils ont atteint les limites de la "bro-science" et qui veulent comprendre les mécanismes biochimiques qui sous-tendent leur progression pour dépasser leurs plateaux.</>,
  <>Aux <strong>coachs et préparateurs physiques</strong> qui désirent apporter une profondeur scientifique inégalée à leur approche, afin d'offrir des conseils plus pointus et plus sécuritaires à leurs clients.</>,
  <>Aux <strong>passionnés de bio-hacking et de longévité</strong> qui cherchent à optimiser leur santé via une compréhension fine des voies hormonales et de la signalisation cellulaire.</>,
  <>Aux <strong>étudiants en sciences, en médecine ou en STAPS</strong>, qui trouveront ici une synthèse pratique et approfondie qui fait le pont entre la théorie universitaire et l'application concrète.</>,
  <>À tous les <strong>esprits curieux et autodidactes</strong>, fascinés par la complexité du corps humain et qui refusent les réponses simplistes.</>,
];

const FAQ = [
  {
    q: "Comment ça marche ?",
    a: "Le fichier est un PDF, vous pouvez le lire sur votre téléphone ou ordinateur et le garder à vie. Le fichier est lourd (environ 300 Mo) : téléchargez-le de préférence en Wi-Fi.",
  },
  {
    q: "Quand est-ce que je le reçois ?",
    a: "Tout de suite. Dès que le paiement est validé, le téléchargement est disponible sur la page de confirmation, et le lien part aussi par email. Pas de compte à créer.",
  },
  {
    q: "Le lien de téléchargement expire-t-il ?",
    a: "Il est valable 30 jours et vous pouvez vous en servir autant de fois que vous voulez. Passé ce délai, redemandez un lien neuf sur cette page avec votre email d'achat.",
  },
  {
    q: "Je peux être remboursé ?",
    a: "L'ebook est un contenu numérique livré immédiatement. En commandant, vous demandez cette livraison immédiate et renoncez à votre droit de rétractation : aucun remboursement après livraison (article L221-28 du Code de la consommation, CGV article 7).",
  },
  {
    q: "Est-ce un avis médical ?",
    a: "Non. C'est un contenu éducatif. Il ne remplace pas un médecin et ne constitue ni une prescription ni une incitation à l'usage d'une substance.",
  },
];

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ backgroundColor: GP.yellow, color: GP.ink }}>
      {children}
    </span>
  );
}

function CTAButton({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <a
      href="#commander"
      data-testid={testId}
      className="group inline-flex items-center justify-center gap-2 rounded-md px-7 py-4 text-base font-semibold transition-transform active:scale-[0.98]"
      style={{ backgroundColor: GP.yellow, color: GP.ink, boxShadow: `0 0 0 2px ${GP.ink}, 4px 4px 0 2px ${GP.ink}` }}
    >
      {children}
      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
    </a>
  );
}

function FAQItem({ q, a, id }: { q: string; a: string; id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b" style={{ borderColor: GP.line }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} className="flex w-full items-start justify-between gap-6 px-0 py-5 text-left">
        <h3 className="text-base font-semibold sm:text-lg" style={{ color: GP.ink }}>{q}</h3>
        <ChevronDown className={`mt-1 h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} style={{ color: GP.ink }} />
      </button>
      {open && <p id={id} className="pb-6 text-[15px] leading-relaxed sm:text-base" style={{ color: GP.muted }}>{a}</p>}
    </div>
  );
}

export function AnabolicCodeTopBar({ showCta = true }: { showCta?: boolean }) {
  return (
    <header className="sticky top-0 z-40 border-b backdrop-blur" style={{ backgroundColor: "rgba(255,253,247,0.92)", borderColor: GP.line }}>
      <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3 sm:px-6">
        <Link href="/offers/anabolic-code" aria-label="AchZod, Anabolic Code">
          <AchzodWordmark />
        </Link>
        {showCta && (
          <a href="#commander" className="rounded-md px-4 py-2 text-sm font-semibold" style={{ backgroundColor: GP.ink, color: GP.yellow }}>
            L'ebook · {PRICE}
          </a>
        )}
      </div>
    </header>
  );
}

export default function AnabolicCode() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendEmail, setResendEmail] = useState("");
  const [resendState, setResendState] = useState<"idle" | "loading" | "done">("idle");
  const cancelled = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("cancelled") === "true";

  const startCheckout = async () => {
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      setError("Indique ton email : c'est là que tu recevras ton ebook.");
      document.getElementById("ac-email")?.focus();
      return;
    }
    if (!consent) {
      setError("Coche la case pour recevoir ton ebook tout de suite après le paiement.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/anabolic-code/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), consent: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.message || "Le paiement n'a pas pu démarrer.");
      window.location.href = data.url;
    } catch (e: any) {
      setError(e?.message || "Le paiement n'a pas pu démarrer. Réessaie dans un instant.");
      setLoading(false);
    }
  };

  const requestLink = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(resendEmail.trim())) return;
    setResendState("loading");
    await fetch("/api/anabolic-code/access-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: resendEmail.trim() }),
    }).catch(() => null);
    setResendState("done");
  };

  return (
    <div className="gp-root min-h-screen overflow-x-hidden" style={{ backgroundColor: GP.cream, color: GP.ink, fontFamily: POPPINS }}>
      <GuidePeptidesFonts />
      <AnabolicCodeTopBar />

      {/* HERO */}
      <section className="px-5 pb-16 pt-10 sm:px-6 sm:pt-16 lg:pb-24">
        <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14">
          <div>
            <Eyebrow>Ebook PDF</Eyebrow>
            <h1 className="gp-anton mt-6 text-[56px] leading-[0.92] sm:text-[88px] lg:text-[104px]" data-testid="ac-title">
              Anabolic Code
            </h1>
            <p className="gp-anton mt-3 text-[22px] leading-tight sm:text-[30px]">La science interdite de l'HGH, de l'IGF-1 et des peptides au service de ta mutation corporelle</p>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed sm:text-lg" style={{ color: GP.muted }}>
              Le guide de référence définitif pour maîtriser les mécanismes scientifiques de la GH, des stéroïdes anabolisants et des peptides. Débloquez les stratégies avancées pour la perte de graisse ciblée, l'hypertrophie musculaire et la maîtrise de votre métabolisme. Passez de la théorie à l'application et devenez l'architecte de votre propre physiologie.
            </p>
            <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center">
              <CTAButton testId="ac-hero-cta">{CTA_LABEL}</CTAButton>
              <a href="#programme" className="self-start text-sm font-semibold underline underline-offset-4 sm:self-auto" style={{ color: GP.ink }}>
                Voir le programme
              </a>
            </div>
            <ul className="mt-8 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2" style={{ color: GP.ink }}>
              {[
                { icon: MailCheck, text: "Téléchargement immédiat, par email" },
                { icon: Lock, text: "Paiement unique et sécurisé, sans compte" },
                { icon: FileText, text: "PDF à lire sur téléphone ou ordinateur, à garder à vie" },
              ].map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: GP.yellow }}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  {text}
                </li>
              ))}
            </ul>
          </div>
          <div className="relative mx-auto w-full max-w-[420px]">
            <div className="absolute -right-4 -top-4 h-full w-full rounded-sm" style={{ backgroundColor: GP.yellow }} aria-hidden />
            <img src={ANABOLIC_CODE_COVER} alt="Couverture de l'ebook Anabolic Code par AchZod" className="relative w-full" loading="eager" />
          </div>
        </div>
      </section>

      {/* 01 PROGRAMME */}
      <section id="programme" className="scroll-mt-20 border-y px-5 py-16 sm:px-6 sm:py-24" style={{ backgroundColor: GP.sand, borderColor: GP.line }}>
        <div className="mx-auto max-w-4xl">
          <Eyebrow>01 · Quel programme ?</Eyebrow>
          <div className="mt-6 space-y-5 text-[17px] leading-relaxed">
            <p>Cet ebook n'est pas une encyclopédie de faits, c'est un <strong>système d'apprentissage structuré</strong>. Il est conçu pour vous prendre par la main et vous guider, étape par étape, d'une connaissance parcellaire à une maîtrise complète.</p>
            <p>Voici le programme que vous allez suivre :</p>
          </div>
          <ol className="mt-8 space-y-5">
            {STEPS.map((s) => (
              <li key={s.title} className="rounded-sm border bg-white p-6" style={{ borderColor: GP.line }}>
                <h2 className="text-lg font-semibold sm:text-xl">{s.title}</h2>
                <p className="mt-3 text-[16px] leading-relaxed" style={{ color: GP.muted }}>{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-8 text-[17px] leading-relaxed">Chaque étape de ce programme est validée par des <strong>quiz interactifs</strong> pour vous assurer d'ancrer solidement chaque concept, le tout culminant avec une <strong>évaluation finale de 100 questions</strong> pour certifier votre expertise.</p>
        </div>
      </section>

      {/* 02 COMMENT */}
      <section className="px-5 py-16 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-4xl">
          <Eyebrow>02 · Comment ça marche ?</Eyebrow>
          <p className="mt-6 text-[17px] leading-relaxed">Le fichier est un PDF, vous pouvez le lire sur votre téléphone ou ordinateur et le garder à vie.</p>
        </div>
      </section>

      {/* 03 POUR QUI */}
      <section className="border-t px-5 py-16 sm:px-6 sm:py-24" style={{ borderColor: GP.line }}>
        <div className="mx-auto max-w-4xl">
          <Eyebrow>03 · Pour qui ?</Eyebrow>
          <div className="mt-6 space-y-5 text-[17px] leading-relaxed">
            <p>Ce guide a été conçu pour un large éventail de passionnés, mais tous unis par une même quête : celle de la compréhension.</p>
            <p>Il s'adresse :</p>
          </div>
          <ul className="mt-6 space-y-4">
            {AUDIENCE.map((a, i) => (
              <li key={i} className="flex items-start gap-3 text-[16px] leading-relaxed">
                <Check className="mt-1 h-4 w-4 shrink-0" />
                <span>{a}</span>
              </li>
            ))}
          </ul>
          <div className="mt-10 rounded-sm border-l-[6px] p-7" style={{ borderColor: GP.yellow, backgroundColor: GP.sand }}>
            <p className="font-semibold">Une chose doit être claire :</p>
            <div className="mt-3 space-y-4 text-[16px] leading-relaxed">
              <p>Bien que chaque concept soit expliqué depuis ses bases, le niveau de détail et de rigueur scientifique de cet ouvrage est <strong>élevé</strong>. Ce n'est pas un recueil de "5 astuces miracles" ou de solutions rapides.</p>
              <p>Ce livre demande un désir sincère d'apprendre et une volonté d'investir son intellect. Si vous êtes prêt à faire cet effort pour acquérir une maîtrise réelle et durable qui vous servira toute votre vie, alors ce livre a été écrit pour vous. Si vous cherchez des raccourcis magiques, il ne répondra probablement pas à vos attentes.</p>
            </div>
          </div>
        </div>
      </section>

      {/* COMMANDE */}
      <section id="commander" className="scroll-mt-20 border-t px-5 py-16 sm:px-6 sm:py-24" style={{ borderColor: GP.line, backgroundColor: GP.sand }}>
        <div className="mx-auto grid max-w-5xl items-center gap-10 lg:grid-cols-[0.8fr_1.2fr]">
          <img src={ANABOLIC_CODE_COVER} alt="Couverture de l'ebook Anabolic Code" loading="lazy" className="mx-auto w-full max-w-[300px]" />
          <div className="rounded-sm border-2 p-6 sm:p-8" style={{ borderColor: GP.ink, backgroundColor: "#fff" }}>
            <h2 className="gp-anton text-3xl sm:text-4xl">Anabolic Code</h2>
            <p className="mt-1 text-sm" style={{ color: GP.muted }}>{TITLE}</p>
            <div className="mt-3 flex flex-wrap items-baseline gap-3">
              <span className="gp-anton text-6xl" data-testid="ac-final-price">{PRICE}</span>
              <span className="text-sm" style={{ color: GP.muted }}>TTC, paiement unique</span>
            </div>
            <ul className="mt-6 space-y-2.5 text-[15px]">
              {["L'ebook PDF, à lire sur téléphone ou ordinateur et à garder à vie", "Le téléchargement immédiat, et le lien par email"].map((f) => (
                <li key={f} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0" />
                  {f}
                </li>
              ))}
            </ul>
            <label htmlFor="ac-email" className="mt-7 block text-sm font-semibold">Ton email (pour recevoir l'ebook)</label>
            <input
              id="ac-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="toi@exemple.com"
              className="mt-2 w-full rounded-md border-2 px-4 py-3 text-base outline-none focus:ring-2"
              style={{ borderColor: GP.ink, backgroundColor: GP.cream }}
              data-testid="ac-email"
            />
            <label className="mt-4 flex cursor-pointer items-start gap-3 text-[13px] leading-relaxed" style={{ color: GP.muted }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-black" data-testid="ac-consent" />
              <span>
                Je veux recevoir l'ebook immédiatement après le paiement et je renonce à mon droit de rétractation pour ce contenu numérique (article L221-28 du Code de la consommation). J'accepte les <Link href="/cgv" className="underline">CGV</Link>.
              </span>
            </label>
            {cancelled && !error && (
              <p className="mt-4 rounded-md px-3 py-2 text-sm" style={{ backgroundColor: GP.sand }}>Paiement annulé, rien n'a été débité. Tu peux reprendre quand tu veux.</p>
            )}
            {error && <p className="mt-4 rounded-md border px-3 py-2 text-sm font-semibold" style={{ borderColor: "#c0392b", color: "#a93226", backgroundColor: "#fdf0ee" }}>{error}</p>}
            <button
              type="button"
              onClick={startCheckout}
              disabled={loading}
              data-testid="ac-checkout"
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-md px-7 py-4 text-base font-semibold transition-transform active:scale-[0.98] disabled:opacity-70"
              style={{ backgroundColor: GP.yellow, color: GP.ink, boxShadow: `0 0 0 2px ${GP.ink}, 4px 4px 0 2px ${GP.ink}` }}
            >
              {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
              {loading ? "Redirection vers le paiement" : CTA_LABEL}
            </button>
            <p className="mt-4 flex items-center justify-center gap-2 text-xs" style={{ color: GP.muted }}>
              <Lock className="h-3.5 w-3.5" /> Paiement sécurisé par <PaymentProviderName />. Aucun compte à créer.
            </p>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="px-5 py-16 sm:px-6 sm:py-24">
        <div className="mx-auto max-w-3xl">
          <Eyebrow>Questions fréquentes</Eyebrow>
          <h2 className="gp-anton mt-5 text-[40px] leading-[1.02] sm:text-6xl">Avant de commander</h2>
          <div className="mt-8 border-t" style={{ borderColor: GP.line }}>
            {FAQ.map((f, i) => (
              <FAQItem key={f.q} q={f.q} a={f.a} id={`ac-faq-${i}`} />
            ))}
          </div>

          <div id="lien" className="mt-12 scroll-mt-24 rounded-sm border p-6" style={{ borderColor: GP.line, backgroundColor: GP.sand }}>
            <h3 className="text-lg font-semibold">Déjà acheté ? Reçois un nouveau lien</h3>
            <p className="mt-1 text-sm" style={{ color: GP.muted }}>Lien expiré ou email introuvable : indique ton email d'achat, un lien neuf part tout de suite.</p>
            {resendState === "done" ? (
              <p className="mt-4 text-sm font-semibold">Si un achat existe pour cette adresse, ton nouveau lien vient de partir. Pense à regarder dans tes spams.</p>
            ) : (
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <input
                  type="email"
                  autoComplete="email"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="Ton email d'achat"
                  className="w-full rounded-md border-2 px-4 py-3 text-base outline-none"
                  style={{ borderColor: GP.ink, backgroundColor: "#fff" }}
                />
                <button type="button" onClick={requestLink} disabled={resendState === "loading"} className="shrink-0 rounded-md px-5 py-3 text-sm font-semibold" style={{ backgroundColor: GP.ink, color: GP.yellow }}>
                  {resendState === "loading" ? "Envoi" : "Recevoir mon lien"}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* NOTE LÉGALE */}
      <section className="px-5 py-10 sm:px-6">
        <p className="mx-auto max-w-3xl text-center text-xs leading-relaxed" style={{ color: GP.muted }}>
          Note légale : cet ebook est un contenu éducatif et informatif. Il ne constitue ni un avis médical, ni une prescription, ni une incitation à l'usage d'une substance. Renseigne-toi sur la législation qui s'applique à toi et consulte un professionnel de santé avant toute décision. Licence personnelle, non cessible.
        </p>
      </section>

      <GuideFooter />
    </div>
  );
}
