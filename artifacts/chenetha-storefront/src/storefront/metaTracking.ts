export type MarketingConsent = "unknown" | "accepted" | "rejected";

export type MetaCommerceContents = Array<{
  id: string;
  quantity: number;
  item_price: number;
}>;

export type MetaCommerceEvent = {
  content_ids: string[];
  content_type: "product";
  contents: MetaCommerceContents;
  currency: string;
  value: number;
  num_items?: number;
};

const consentKey = "kq-marketing-consent-v1";
const metaPixelId = import.meta.env.VITE_META_PIXEL_ID?.trim() ?? "";
const pixelIdPattern = /^\d{5,20}$/;

declare global {
  interface Window {
    fbq?: ((...args: unknown[]) => void) & {
      callMethod?: (...args: unknown[]) => void;
      queue?: unknown[][];
      loaded?: boolean;
      version?: string;
      push?: (...args: unknown[]) => void;
      disablePushState?: boolean;
      allowDuplicatePageViews?: boolean;
    };
    _fbq?: Window["fbq"];
    __kqMetaInitializedPixelId?: string;
  }
}

export function readMarketingConsent(): MarketingConsent {
  try {
    const stored = localStorage.getItem(consentKey);
    return stored === "accepted" || stored === "rejected" ? stored : "unknown";
  } catch {
    return "unknown";
  }
}

export function hasMarketingConsent(): boolean {
  return readMarketingConsent() === "accepted";
}

export function saveMarketingConsent(consent: Exclude<MarketingConsent, "unknown">): void {
  try {
    localStorage.setItem(consentKey, consent);
  } catch {
    // No stored preference means no tracking permission.
  }
  if (window.fbq && window.__kqMetaInitializedPixelId === metaPixelId) {
    window.fbq("consent", consent === "accepted" ? "grant" : "revoke");
  }
  window.dispatchEvent(new Event("kq-marketing-consent-change"));
}

function trackingCookie(name: "_fbp" | "_fbc"): string | undefined {
  if (!hasMarketingConsent()) return undefined;
  const entry = document.cookie.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`));
  const value = entry?.slice(name.length + 1);
  if (!value || value.length > 512 || !/^fb\.[A-Za-z0-9._-]+$/.test(value)) return undefined;
  return value;
}

export function readMetaTrackingIds(): { fbp?: string; fbc?: string } {
  return {
    ...(trackingCookie("_fbp") ? { fbp: trackingCookie("_fbp") } : {}),
    ...(trackingCookie("_fbc") ? { fbc: trackingCookie("_fbc") } : {}),
  };
}

function initializePixel(): boolean {
  if (!hasMarketingConsent() || !pixelIdPattern.test(metaPixelId)) return false;
  if (window.fbq && window.__kqMetaInitializedPixelId === metaPixelId) return true;

  if (!window.fbq) {
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else (fbq.queue ??= []).push(args);
    } as NonNullable<Window["fbq"]>;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    window.fbq = fbq;
    window._fbq = fbq;
  }

  const existingScript = document.querySelector<HTMLScriptElement>('script[data-meta-pixel="true"]');
  if (!existingScript) {
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    script.dataset.metaPixel = "true";
    document.head.appendChild(script);
  }
  // Page views are sent by trackMetaPageView; stop the Pixel adding its own on route changes.
  window.fbq.disablePushState = true;
  window.fbq.allowDuplicatePageViews = true;
  window.fbq("init", metaPixelId);
  window.fbq("consent", "grant");
  window.__kqMetaInitializedPixelId = metaPixelId;
  return true;
}

let lastPageViewPath = "";

export function trackMetaPageView(): void {
  const path = window.location.pathname;
  if (path.toLowerCase().includes("/admin") || path === lastPageViewPath) return;
  if (!initializePixel() || !window.fbq) return;
  lastPageViewPath = path;
  window.fbq("track", "PageView");
}

export function trackMetaEvent(
  eventName: "AddToCart" | "InitiateCheckout" | "Purchase",
  eventData: MetaCommerceEvent,
  eventId?: string,
): boolean {
  if (!hasMarketingConsent() || !initializePixel() || !window.fbq) return false;
  const stableEventId = eventId ?? `commerce_${crypto.randomUUID()}`;
  if (eventName === "Purchase") {
    try {
      const marker = `kq-meta-browser-event:${stableEventId}`;
      if (sessionStorage.getItem(marker)) return false;
      sessionStorage.setItem(marker, "sent");
    } catch {
      // Event IDs remain stable for server/browser deduplication if storage is unavailable.
    }
  }
  window.fbq("track", eventName, eventData, { eventID: stableEventId });
  return true;
}
