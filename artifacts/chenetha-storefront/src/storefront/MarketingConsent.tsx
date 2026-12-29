import { useEffect, useState } from "react";
import { useUser } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetShopifyCheckoutPaymentStatusQueryKey,
  useUpdateShopifyCheckoutTrackingConsent,
} from "@workspace/api-client-react";
import { readActiveCheckout } from "./checkoutPaymentState";
import { useLocation } from "wouter";
import {
  readMarketingConsent,
  readMetaTrackingIds,
  saveMarketingConsent,
  trackMetaPageView,
  type MarketingConsent as ConsentChoice,
} from "./metaTracking";
import "./MarketingConsent.css";

export function openMarketingPreferences(): void {
  window.dispatchEvent(new Event("kq-open-marketing-preferences"));
}

function activeOrderId(userId?: string): string {
  const fromUrl = new URLSearchParams(window.location.search).get("payment_order_id")?.trim() ||
    new URLSearchParams(window.location.search).get("cashfree_order_id")?.trim();
  return fromUrl || readActiveCheckout(userId);
}

export function MarketingConsent() {
  const { user } = useUser();
  const [location] = useLocation();
  const queryClient = useQueryClient();
  const updateConsent = useUpdateShopifyCheckoutTrackingConsent();
  const [choice, setChoice] = useState<ConsentChoice>(readMarketingConsent);
  const [open, setOpen] = useState(choice === "unknown");
  const [syncError, setSyncError] = useState(false);

  useEffect(() => {
    if (choice === "accepted") trackMetaPageView();
  }, [choice, location]);

  useEffect(() => {
    const refreshChoice = () => setChoice(readMarketingConsent());
    const showPreferences = () => setOpen(true);
    window.addEventListener("kq-marketing-consent-change", refreshChoice);
    window.addEventListener("storage", refreshChoice);
    window.addEventListener("kq-open-marketing-preferences", showPreferences);
    return () => {
      window.removeEventListener("kq-marketing-consent-change", refreshChoice);
      window.removeEventListener("storage", refreshChoice);
      window.removeEventListener("kq-open-marketing-preferences", showPreferences);
    };
  }, []);

  async function choose(next: Exclude<ConsentChoice, "unknown">) {
    saveMarketingConsent(next);
    setChoice(next);
    setSyncError(false);
    const orderId = activeOrderId(user?.id);
    if (orderId) {
      try {
        const trackingIds = next === "accepted" ? readMetaTrackingIds() : {};
        await updateConsent.mutateAsync({
          data: { orderId, marketingConsent: next === "accepted", ...trackingIds },
        });
        await queryClient.invalidateQueries({
          queryKey: getGetShopifyCheckoutPaymentStatusQueryKey({ orderId }),
        });
      } catch {
        setSyncError(true);
        setOpen(true);
        return;
      }
    }
    setOpen(false);
  }

  if (window.location.pathname.toLowerCase().includes("/admin")) return null;
  if (!open) return null;
  return (
    <section
      className="marketing-consent"
      role="dialog"
      aria-labelledby="marketing-consent-title"
      aria-describedby="marketing-consent-copy"
      data-testid="panel-marketing-consent"
    >
      <div>
        <span className="marketing-consent-eyebrow">Your privacy choice</span>
        <h2 id="marketing-consent-title">Optional marketing tracking</h2>
        <p id="marketing-consent-copy">
          With your permission, Meta cookies, hashed contact details, and limited order details help us measure ads.
          We never send your delivery address or payment details.
        </p>
        {syncError && (
          <p className="marketing-consent-error" role="alert">
            We could not update tracking for your current order. Your browser preference is saved;
            retry this choice to sync it with the order.
          </p>
        )}
      </div>
      <div className="marketing-consent-actions">
        <button type="button" className="marketing-consent-reject" onClick={() => void choose("rejected")}>
          Reject optional tracking
        </button>
        <button type="button" className="marketing-consent-accept" onClick={() => void choose("accepted")}>
          Allow marketing tracking
        </button>
        {choice !== "unknown" && (
          <button type="button" className="marketing-consent-close" onClick={() => setOpen(false)}>
            Close
          </button>
        )}
      </div>
    </section>
  );
}
