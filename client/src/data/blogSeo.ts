export const BLOG_ARTICLE_REDIRECTS = {
  "cyclisme-des-glucides": "cyclage-glucides-efficace",
  "les-squats-sont-ils-mauvais-pour-vos-genoux": "squats-mauvais-genoux-mythe",
  "les-souleves-de-terre-sont-ils-dangereux": "souleve-terre-dangereux",
  "des-souleves-de-terre-le-jour-de-larriere": "souleve-terre-jour-dos",
  "soulevé-terre-dangereux": "souleve-terre-dangereux",
  "soulevé-terre-jour-dos": "souleve-terre-jour-dos",
  "erreurs-courantes-liees-aux-supplements": "erreurs-supplements-courantes",
  "periodisation-en-musculation": "periodisation-musculation",
  "calories-et-bilan-energetique": "calories-balance-energetique",
  "collagene-peau-articulations-guide": "collagene-peau-articulations-guide-complet",
  "ischio-jambiers-dans-le-squat": "ischio-jambiers-squat-activation",
  "amplitude-de-mouvement-et-croissance": "amplitude-mouvement-croissance",
  "entrainement-des-types-de-fibres-musculaires": "entrainer-types-fibres-musculaires",
  "potentiel-genetique": "potentiel-genetique-musculation",
  "lats-dans-le-developpe-couche": "dorsaux-developpe-couche-mythe",
  "proteines-vegetales-ou-animales": "proteine-vegetale-animale",
  "biomecanique-et-croissance": "biomecanique-croissance-musculaire",
  "sentrainer-jusqua-lechec": "entrainement-echec-necessaire",
  "differences-entre-les-sexes-dans-la-formation": "differences-genre-entrainement",
  "hypertrophie-vs-hyperplasie-musculaire": "hypertrophie-vs-hyperplasie",
  "strategies-stimulant-le-metabolisme": "strategies-boost-metabolisme",
  "variation-dexercice": "variation-exercices-necessaire",
  "surcharge-progressive": "surcharge-progressive-guide",
  "quest-ce-qui-cause-la-croissance": "causes-croissance-musculaire",
  "excentriques-et-croissance": "excentriques-croissance-musculaire",
  "entrainement-malade": "entrainement-pendant-la-maladie",
  "yam-the-new-era-of-supplements-mcu-20-ACHZOD-748":
    "la-microencapsulation-dans-les-complements-alimentaires",
  "yam-the-new-era-of-supplements-mcu-20-achzod-748":
    "la-microencapsulation-dans-les-complements-alimentaires",
  // Doublons fusionnés : chaque ancien article redirige vers le guide gardé.
  "creatine-monohydrate-guide-ultime": "creatine-guide-complet",
  "tout-sur-la-creatine": "creatine-guide-complet",
  "yam-creatine-the-queen-of-performance-supplements-76": "creatine-guide-complet",
  "bcaa-eaa-recuperation-musculaire": "bcaa-utiles-inutiles",
  "bcaa-pomper-ou-vider": "bcaa-utiles-inutiles",
  "memoire-musculaire": "memoire-musculaire-science",
  "un-bref-guide-de-la-coupe": "guide-seche-cutting",
} as const;

export const BLOG_REDIRECT_SLUGS = new Set<string>(
  Object.keys(BLOG_ARTICLE_REDIRECTS),
);

// URLs signalees comme inconnues/detectees dans le dernier export GSC et qui
// restent canoniques. Elles sont exposees directement depuis le hub /blog afin
// de ne pas dependre uniquement d'une pagination ou d'un rendu client.
export const BLOG_INDEXATION_PRIORITY_SLUGS = [
  "excentriques-croissance-musculaire",
  "le-livre-de-regles-du-partenaire-de-formation",
  "nerf-vague-hrv-superpower",
  "sarms-vs-steroides-comparatif",
  "stack-sarms-seche-cutting",
  "techniques-intensification-guide",
  "la-microencapsulation-dans-les-complements-alimentaires",
] as const;

export const BLOG_CATEGORY_SLUGS = [
  "musculation",
  "sarms",
  "supplements",
  "hormones",
  "sommeil",
  "stress",
  "nutrition",
  "performance",
  "metabolisme",
  "longevite",
  "biohacking",
  "femmes",
] as const;

// La categorie SARMs/PEDs reste noindex et hors sitemap par defaut.
// Exception ciblee voulue par le proprietaire : ces 7 articles migres sur Apex
// (PR #305) doivent etre indexables (index, follow + sitemap + canonical Apex).
// Ne pas elargir cette liste sans decision explicite.
export const BLOG_SARMS_INDEXABLE_SLUGS = new Set<string>([
  "steroides-et-effets-partie-1",
  "steroides-et-effets-partie-2",
  "sarms-le-guide-complet",
  "sarms-lillusion-dun-anabolisant-sans-danger",
  "sarms-vs-steroides-differences-dangers-resultats",
  "clen-steroides-recepteurs-androgenes-pourquoi-ils-arretent-de-fonctionner",
  "testosterone-steroides-et-coeur-laspect-le-plus-sombre-des-anabolisants",
]);

/** Un article de blog est-il indexable (meta robots, X-Robots-Tag, sitemap) ? */
export function isIndexableBlogArticle(article: { slug: string; category?: string }): boolean {
  if (article.category !== "sarms") return true;
  return BLOG_SARMS_INDEXABLE_SLUGS.has(article.slug);
}

export function isCanonicalBlogArticleSlug(slug: string): boolean {
  return !BLOG_REDIRECT_SLUGS.has(slug);
}
