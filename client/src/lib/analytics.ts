/**
 * Google Analytics 4 + Google Ads tracking utilities
 * Tracks: page_view, click, view_item, begin_checkout, add_payment_info, purchase
 */

declare global {
  interface Window {
    gtag?: (...args: any[]) => void;
    dataLayer: any[];
    fbq?: (...args: any[]) => void;
  }
}

function hasTrackingConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem('apexlabs_cookie_consent') === 'all';
  } catch {
    return false;
  }
}

// Google tag runs in Consent Mode v2 (advanced, see lib/googleTag.ts): events
// are always handed to gtag, and Google itself drops cookies/identifiers while
// consent is denied. Never put personal data (email, answers) in these events.
function gtag(...args: any[]) {
  if (typeof window === 'undefined') return;
  try {
    window.gtag?.(...args);
  } catch {
    // Analytics must never break the page.
  }
}

// Meta Pixel stays strictly behind explicit consent ("Tout accepter").
function fbq(...args: any[]) {
  if (hasTrackingConsent() && window.fbq) {
    window.fbq(...args);
  }
}

// Track page views (called on route change)
export function trackPageView(pagePath: string, pageTitle?: string) {
  gtag('event', 'page_view', {
    page_path: pagePath,
    page_title: pageTitle || document.title,
    page_location: window.location.href,
  });
}

// Track when user views a product/offer page
export function trackViewItem(itemId: string, itemName: string, price: number, currency = 'EUR') {
  gtag('event', 'view_item', {
    currency,
    value: price,
    items: [{
      item_id: itemId,
      item_name: itemName,
      price,
      currency,
      quantity: 1,
    }],
  });

  // Meta Pixel ViewContent
  fbq('track', 'ViewContent', {
    content_ids: [itemId],
    content_name: itemName,
    content_type: 'product',
    value: price,
    currency,
  });
}

// Track CTA / button clicks
export function trackClick(buttonName: string, destination?: string) {
  gtag('event', 'click', {
    event_category: 'engagement',
    event_label: buttonName,
    link_url: destination || '',
  });
}

// Keep the existing click event for historical reports while making blog CTA
// traffic identifiable by event name in GA4's standard Events report.
export function trackBlogCtaClick(
  intent: string,
  placement: 'intro' | 'content' | 'end' | 'category',
  variant: 'primary' | 'offer',
  destination: string,
) {
  const label = `blog_cta_${placement}_${intent}${variant === 'offer' ? '_offer' : ''}`;
  trackClick(label, destination);
  gtag('event', 'blog_cta_click', {
    cta_placement: placement,
    cta_variant: variant,
    offer_intent: intent,
    link_url: destination,
  });
}

// Keep funnel events separate from Lead/Purchase conversions. No email or
// questionnaire answers are sent to analytics.
export type DiscoveryFunnelStep =
  | 'discovery_start'
  | 'discovery_complete'
  | 'discovery_landing_viewed'
  | 'discovery_cta_click'
  | 'discovery_email_submitted'
  | 'discovery_checkout_reached';

export function isDiscoveryQuestionnaireHref(href: string, origin: string): boolean {
  try {
    const url = new URL(href, origin);
    return url.origin === origin
      && (url.pathname === '/questionnaire' || url.pathname === '/audit-complet/questionnaire')
      && ['gratuit', 'discovery', 'free'].includes((url.searchParams.get('plan') || '').toLowerCase());
  } catch {
    return false;
  }
}

export function trackDiscoveryFunnelStep(step: DiscoveryFunnelStep) {
  // Sent for every visitor (Consent Mode v2 handles cookies); never send
  // questionnaire PII.
  if (typeof window === 'undefined') return;
  try {
    gtag('event', step, {
      funnel_name: 'discovery_scan',
      page_path: window.location.pathname,
    });
  } catch {
    // Analytics/storage errors must never interrupt questionnaire navigation.
  }
}

// discovery_offer_click: click on the single offer recommended at the end of
// a Discovery report (and its sticky bar). Only the offer id, the rule's reason
// code and the placement are sent: no email, no answers, no score.
export type DiscoveryOfferClickPlacement = 'report_offer' | 'report_sticky' | 'report_other_formulas';

export function trackDiscoveryOfferClick(
  offerId: string,
  reason: string,
  placement: DiscoveryOfferClickPlacement,
  destination: string,
) {
  if (typeof window === 'undefined') return;
  try {
    gtag('event', placement === 'report_other_formulas' ? 'discovery_other_offers_click' : 'discovery_offer_click', {
      funnel_name: 'discovery_scan',
      offer_id: offerId,
      offer_reason: reason,
      placement,
      link_url: destination,
      page_path: window.location.pathname,
    });
  } catch {
    // Analytics must never block the offer link.
  }
}

// discovery_start: first view of the free questionnaire, once per browser
// session so a reload or a back/forward does not inflate the funnel.
export function trackDiscoveryStartOnce(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const key = 'discovery_start_tracked';
    if (window.sessionStorage?.getItem(key)) return false;
    trackDiscoveryFunnelStep('discovery_start');
    window.sessionStorage?.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}

// Track high-intent WhatsApp contact clicks without counting them as purchases.
const RECAPTCHA_SITE_KEY = '6LfxcjIuAAAAAI4odHqagcNzovoyULAIMA9g3xjB';
let recaptchaLoading: Promise<any> | null = null;

function loadRecaptcha(): Promise<any> {
  const w = window as any;
  if (w.grecaptcha?.execute) return Promise.resolve(w.grecaptcha);
  if (!recaptchaLoading) {
    recaptchaLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `https://www.google.com/recaptcha/api.js?render=${RECAPTCHA_SITE_KEY}`;
      script.async = true;
      script.onload = () => resolve(w.grecaptcha);
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return recaptchaLoading;
}

// Anti-robots : jeton reCAPTCHA v3 pour les formulaires. Ne bloque jamais plus de 4 s.
export function getRecaptchaToken(action: string): Promise<string | null> {
  const attempt = loadRecaptcha().then(
    (g) =>
      new Promise<string | null>((resolve) => {
        if (!g?.ready) return resolve(null);
        g.ready(() => g.execute(RECAPTCHA_SITE_KEY, { action }).then(resolve, () => resolve(null)));
      })
  );
  const timeout = new Promise<string | null>((resolve) => setTimeout(() => resolve(null), 4000));
  return Promise.race([attempt, timeout]).catch(() => null);
}

export function trackWhatsAppClick({
  offer,
  placement,
  tier,
  destination,
  eventType = 'click',
  path,
  contactEmail,
  phone,
  goal,
  blocker,
  urgency,
  details,
  message,
}: {
  offer: string;
  placement: string;
  tier?: string;
  destination: string;
  eventType?: 'click' | 'form';
  path?: string;
  contactEmail?: string;
  phone?: string;
  goal?: string;
  blocker?: string;
  urgency?: string;
  details?: string;
  message?: string;
}) {
  gtag('event', 'whatsapp_click', {
    event_category: 'contact',
    event_label: `${offer}:${placement}`,
    method: 'whatsapp',
    offer,
    placement,
    tier: tier || 'unspecified',
    link_url: destination,
  });

  // Meta standard event for prospects who actively open a conversation.
  fbq('track', 'Contact', {
    content_name: offer,
    content_category: 'whatsapp',
    placement,
    tier: tier || 'unspecified',
  });

  if (eventType === 'form' && (contactEmail || phone)) {
    gtag('event', 'generate_lead', {
      event_category: 'contact',
      event_label: `${offer}:${placement}`,
      method: 'whatsapp_form',
      offer,
      placement,
      tier: tier || 'unspecified',
      currency: 'EUR',
      value: 0,
    });

    fbq('track', 'Lead', {
      content_name: offer,
      content_category: 'whatsapp_form',
      placement,
      tier: tier || 'unspecified',
    });
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const utm: Record<string, string> = {};
    params.forEach((value, key) => {
      if (key.toLowerCase().startsWith('utm_')) {
        utm[key] = value;
      }
    });
    const payloadBase = {
      eventType,
      offer,
      placement,
      tier: tier || 'unspecified',
      destination,
      path: path || window.location.pathname,
      sourceUrl: window.location.href,
      referrer: document.referrer || undefined,
      utm,
      contactEmail,
      phone,
      goal,
      blocker,
      urgency,
      details,
      message,
    };
    const send = (recaptchaToken: string | null) =>
      fetch('/api/track/whatsapp-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadBase, recaptchaToken: recaptchaToken || undefined }),
        keepalive: true,
      }).catch(() => {});
    if (eventType === 'form') {
      getRecaptchaToken('whatsapp_form').then(send, () => send(null));
    } else {
      send(null);
    }
  } catch {
    // First-party lead capture must never block WhatsApp access.
  }
}

// Track form submissions (Discovery Scan questionnaire, etc.)
export function trackFormSubmit(formName: string) {
  gtag('event', 'generate_lead', {
    event_category: 'form',
    event_label: formName,
    currency: 'EUR',
    value: 0,
  });

  // Meta Pixel Lead for form submissions
  fbq('track', 'Lead', {
    content_name: formName,
    content_category: 'form_submission',
  });
}

// Track when user starts checkout
export function trackBeginCheckout(itemId: string, itemName: string, price: number, currency = 'EUR') {
  gtag('event', 'begin_checkout', {
    currency,
    value: price,
    items: [{
      item_id: itemId,
      item_name: itemName,
      price,
      currency,
      quantity: 1,
    }],
  });

  // Google Ads conversion for begin_checkout
  gtag('event', 'conversion', {
    send_to: 'AW-706806863/begin_checkout',
    value: price,
    currency,
  });

  // Meta Pixel InitiateCheckout
  fbq('track', 'InitiateCheckout', {
    content_ids: [itemId],
    content_name: itemName,
    content_type: 'product',
    value: price,
    currency,
  });
}

// Track payment info added
export function trackAddPaymentInfo(itemId: string, itemName: string, price: number, paymentMethod: string, currency = 'EUR') {
  gtag('event', 'add_payment_info', {
    currency,
    value: price,
    payment_type: paymentMethod,
    items: [{
      item_id: itemId,
      item_name: itemName,
      price,
      currency,
      quantity: 1,
    }],
  });
}

/**
 * Read `_fbp` / `_fbc` cookies set by the Meta Pixel + current user agent + source url.
 * Forward these with every checkout request so the server-side CAPI Purchase event
 * can match the same user/browser ,  without this, CAPI can't deduplicate with the
 * client Pixel and match quality stays low.
 */
function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const pair = document.cookie.split('; ').find(c => c.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.split('=').slice(1).join('=')) : undefined;
}

export function getMetaAttribution(): {
  fbp?: string;
  fbc?: string;
  userAgent?: string;
  sourceUrl?: string;
} {
  if (typeof window === 'undefined') return {};
  const fbp = readCookie('_fbp');
  // _fbc is only set when the user arrived from a Meta ad (query ?fbclid=…).
  // If absent but fbclid is present in the URL, Meta says you can synthesize:
  //   fbc = fb.1.<timestamp_ms>.<fbclid>
  let fbc = readCookie('_fbc');
  if (!fbc) {
    try {
      const fbclid = new URLSearchParams(window.location.search).get('fbclid');
      if (fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`;
    } catch {}
  }
  return {
    fbp,
    fbc,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
    sourceUrl: window.location.href,
  };
}

// Build a deterministic event_id for a Stripe/PayPal Purchase. Must match the
// server's event_id in the CAPI call so Meta dedups the client Pixel event and
// the server CAPI event into a single Purchase.
export function buildPurchaseEventId(provider: 'stripe' | 'paypal' | 'whop', externalId: string): string {
  return `${provider}_${externalId}`;
}

// Track successful purchase
export function trackPurchase(
  transactionId: string,
  itemId: string,
  itemName: string,
  price: number,
  currency = 'EUR',
  opts?: { provider?: 'stripe' | 'paypal' | 'whop' }
) {
  const provider = opts?.provider ?? 'stripe';
  const eventId = buildPurchaseEventId(provider, transactionId);

  gtag('event', 'purchase', {
    transaction_id: transactionId,
    currency,
    value: price,
    items: [{
      item_id: itemId,
      item_name: itemName,
      price,
      currency,
      quantity: 1,
    }],
  });

  // Google Ads conversion for purchase
  gtag('event', 'conversion', {
    send_to: 'AW-706806863/purchase',
    value: price,
    currency,
    transaction_id: transactionId,
  });

  // Meta Pixel Purchase ,  pass eventID matching the server-side CAPI event_id
  // so Meta deduplicates the Pixel + CAPI pair into one Purchase.
  fbq('track', 'Purchase', {
    content_ids: [itemId],
    content_name: itemName,
    content_type: 'product',
    value: price,
    currency,
  }, { eventID: eventId });
}

export type VerifiedStripePurchase = {
  transactionId: string;
  itemId: string;
  itemName: string;
  value: number;
  currency: string;
  /** Absent = Stripe. "whop" : transactionId = id de paiement Whop (pay_…), event_id CAPI = whop_<pay_…>. */
  provider?: 'stripe' | 'whop';
};

// A Stripe return can be revisited or retried. Count each verified session once
// per browser session. Meta Pixel events still require analytics consent.
export function trackVerifiedStripePurchase(purchase: VerifiedStripePurchase | null | undefined): boolean {
  if (typeof window === 'undefined' || !purchase) return false;
  try {
    // GA4/Ads purchase goes out for every buyer (Consent Mode v2 strips
    // identifiers without consent); the Meta Pixel part of trackPurchase stays
    // consent-gated inside fbq().
    const provider = purchase.provider === 'whop' ? 'whop' : 'stripe';
    const expectedPrefix = provider === 'whop' ? 'pay_' : 'cs_';
    if (!purchase.transactionId.startsWith(expectedPrefix) ||
        !purchase.itemId || !purchase.itemName ||
        !Number.isFinite(purchase.value) || purchase.value <= 0 ||
        !/^[A-Z]{3}$/.test(purchase.currency)) return false;
    const key = `stripe_purchase_tracked_${purchase.transactionId}`;
    if (window.sessionStorage.getItem(key)) return false;
    trackPurchase(purchase.transactionId, purchase.itemId, purchase.itemName,
      purchase.value, purchase.currency, { provider });
    window.sessionStorage.setItem(key, '1');
    return true;
  } catch {
    // Storage or analytics failures cannot interrupt paid customer delivery.
    return false;
  }
}

// Track Discovery Scan (free) submission as a lead
export function trackDiscoveryScanLead(auditId: string) {
  gtag('event', 'generate_lead', {
    event_category: 'discovery_scan',
    event_label: auditId,
    currency: 'EUR',
    value: 0,
  });

  // Google Ads conversion for Discovery Scan lead
  gtag('event', 'conversion', {
    send_to: 'AW-706806863/lead',
    value: 0,
    currency: 'EUR',
  });

  // Meta Pixel Lead
  fbq('track', 'Lead', {
    content_name: 'Discovery Scan',
    content_category: 'free_audit',
    value: 0,
    currency: 'EUR',
  });
}
