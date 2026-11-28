import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ClipboardCheck, MessageCircle, PackageX, RefreshCw, Truck, Wallet } from "lucide-react";
import {
  getGetShopifyOrderReturnsQueryKey,
  getGetShopperReturnsQueryKey,
  useCreateShopifyOrderReturn,
  useGetShopifyOrderReturns,
  type ReturnClaim,
  type ReturnReason,
  type ShopifyOrderDetails,
} from "@workspace/api-client-react";
import "./_returns.css";
import { readStoreLanguage, translatePhrase } from "./_locale";

const WHATSAPP = "917981614119";

export function readableReturnError(error: unknown, fallback: string) {
  if (error && typeof error === "object") {
    const data = (error as { data?: { error?: string } }).data;
    if (data?.error) return data.error;
  }
  return error instanceof Error ? error.message.replace(/^HTTP \d+ [^:]*:\s*/, "") || fallback : fallback;
}

function when(value: string | null | undefined, time = true) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } : {}) }).format(d);
}

function money(amount: string, currency: string) {
  try { return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(amount)); } catch { return `${currency} ${amount}`; }
}

export const RETURN_STATUS_COPY: Record<string, { label: string; tone: string; note: string }> = {
  awaiting_evidence: { label: "Awaiting your video", tone: "wait", note: "Send your continuous unboxing video and photos on WhatsApp. We confirm receipt manually." },
  under_review: { label: "Under review", tone: "wait", note: "We have your evidence and are reviewing the claim." },
  approved: { label: "Approved", tone: "good", note: "Your claim is approved. We will arrange the return pickup." },
  rejected: { label: "Not approved", tone: "bad", note: "This claim was not approved. The reason appears in the timeline below." },
  pickup_scheduled: { label: "Pickup booked", tone: "move", note: "A courier pickup has been booked for the returned item." },
  return_in_transit: { label: "Return in transit", tone: "move", note: "The item is travelling back to us." },
  carrier_delivered: { label: "Reached us", tone: "move", note: "The courier reports delivery to us. Inspection follows once we have unpacked it." },
  awaiting_inspection: { label: "Awaiting inspection", tone: "wait", note: "We have the item and will inspect it shortly." },
  inspection_failed: { label: "Inspection not passed", tone: "bad", note: "The returned item did not pass inspection. We will contact you." },
  ready_for_refund: { label: "Refund being prepared", tone: "good", note: "Inspection passed. A refund will be started soon." },
  refund_pending: { label: "Refund processing", tone: "move", note: "A refund has been started with the payment provider and is not yet settled." },
  refunded: { label: "Refunded", tone: "good", note: "The payment provider confirmed your refund." },
  reconciliation_required: { label: "Being checked", tone: "wait", note: "We are confirming the refund status with the payment provider. No action is needed from you." },
  closed: { label: "Closed", tone: "done", note: "This claim is closed." },
};

export const REASON_LABEL: Record<string, string> = { damaged_in_transit: "Damaged in transit", defective_on_arrival: "Defective on arrival" };

export function statusCopy(status: string) {
  return RETURN_STATUS_COPY[status] ?? { label: status.replace(/_/g, " "), tone: "wait", note: "" };
}

function whatsappHref(claim: Pick<ReturnClaim, "shopifyOrderName" | "requestCode">) {
  const text = `Hello Chenetha by Koushikii, I am sending the unboxing video and photos for order ${claim.shopifyOrderName}, claim ${claim.requestCode}.`;
  return `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(translatePhrase(readStoreLanguage(), text))}`;
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `rk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Attempt = { key: string; fingerprint: string };
function loadAttempt(orderRef: string): Attempt | null {
  try { return JSON.parse(sessionStorage.getItem(`chenetha-return-attempt:${orderRef}`) || "null"); } catch { return null; }
}
function saveAttempt(orderRef: string, attempt: Attempt | null) {
  try {
    if (attempt) sessionStorage.setItem(`chenetha-return-attempt:${orderRef}`, JSON.stringify(attempt));
    else sessionStorage.removeItem(`chenetha-return-attempt:${orderRef}`);
  } catch { /* storage unavailable */ }
}

function ClaimCard({ claim }: { claim: ReturnClaim }) {
  const s = statusCopy(claim.status);
  const evidenceAwaiting = claim.evidenceStatus === "awaiting";
  return <article className="claim-card" data-testid={`card-return-${claim.id}`}>
    <header className="claim-head">
      <div><span className="eyebrow">Claim reference</span><h4 translate="no" data-testid={`text-return-code-${claim.id}`}>{claim.requestCode}</h4><small><span>{REASON_LABEL[claim.reason]}</span> · <span>filed</span> {when(claim.createdAt)}</small></div>
      <span className={`claim-pill tone-${s.tone}`} data-testid={`status-return-${claim.id}`}>{s.label}</span>
    </header>
    {s.note && <p className="claim-note">{s.note}</p>}
    <ul className="claim-items">{claim.items.map((item) => <li key={item.shopifyLineItemId}>
      {item.imageUrl ? <img src={item.imageUrl} alt="" /> : <span className="claim-thumb" aria-hidden="true">CK</span>}
      <span translate="no"><b>{item.title}</b>{item.variantTitle && item.variantTitle !== "Default Title" && <small>{item.variantTitle}</small>}</span><em>Qty {item.quantity}</em>
    </li>)}</ul>
    {claim.details && <p className="claim-details"><b>Your note:</b> <span translate="no">{claim.details}</span></p>}
    <div className="claim-facts">
      <div><ClipboardCheck size={15} /><span>Evidence</span><b data-testid={`text-return-evidence-${claim.id}`}>{claim.evidenceStatus === "received" ? "Received by us" : claim.evidenceStatus === "not_applicable" ? "Not required" : `Not yet received · due ${when(claim.evidenceDueAt)}`}</b></div>
      <div><Truck size={15} /><span>Return courier</span><b>{claim.shipment ? <span translate="no">{`${claim.shipment.trackingStatus ?? claim.shipment.status}${claim.shipment.courierName ? ` · ${claim.shipment.courierName}` : ""}${claim.shipment.awbCode ? ` · AWB ${claim.shipment.awbCode}` : ""}`}</span> : "Not booked yet"}</b></div>
      <div><Wallet size={15} /><span>Refund</span><b>{claim.refunds.length ? claim.refunds.map((r, index) => <span key={index}>{index ? "; " : ""}<span translate="no">{money(r.amount, r.currencyCode)}</span> · <span>{r.status.toLowerCase().replace(/_/g, " ")}</span></span>) : "No refund started"}</b></div>
    </div>
    {claim.shipment?.trackingUrl && <a className="orders-text-link" href={claim.shipment.trackingUrl} target="_blank" rel="noopener noreferrer">Track the return parcel</a>}
    {Boolean(claim.shipment?.events.length) && <details className="claim-timeline">
      <summary>Carrier progress</summary>
      <ol>{[...(claim.shipment?.events ?? [])].map((event, index) => <li key={`${event.occurredAt}-${index}`}>
        <time>{event.occurredAt ? when(event.occurredAt) : "Time not supplied by carrier"}</time>
        <span translate="no">{event.status}: {event.description}{event.location ? ` · ${event.location}` : ""}</span>
      </li>)}</ol>
    </details>}
    {evidenceAwaiting && <div className="claim-whatsapp">
      <p>Send the full, unedited unboxing video and clear photos on WhatsApp. Our team confirms receipt by hand, so the status above will change only after we have checked them.</p>
      <a className="btn" href={whatsappHref(claim)} onClick={event => { event.currentTarget.href = whatsappHref(claim); }} target="_blank" rel="noopener noreferrer" data-testid={`link-return-whatsapp-${claim.id}`}><MessageCircle size={15} /> Send evidence on WhatsApp</a>
    </div>}
    {claim.timeline.length > 0 && <details className="claim-timeline"><summary><span>Timeline</span> ({claim.timeline.length})</summary>
      <ol>{[...claim.timeline].reverse().map((e, i) => <li key={`${e.createdAt}-${i}`}><time>{when(e.createdAt)}</time><span translate={["reverse_tracking_update", "internal_note"].includes(e.action) ? "no" : undefined}>{e.message}</span></li>)}</ol>
    </details>}
  </article>;
}

export function OrderReturns({ order, enabled, delivered }: { order: ShopifyOrderDetails; enabled: boolean; delivered: boolean }) {
  const queryClient = useQueryClient();
  const returnsQuery = useGetShopifyOrderReturns(order.orderRef, {
    query: { enabled, queryKey: getGetShopifyOrderReturnsQueryKey(order.orderRef), refetchInterval: 30_000 },
  });
  const create = useCreateShopifyOrderReturn();
  const paid = order.financialStatus.toLowerCase() === "paid";
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<ReturnReason | "">("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState("");
  const [created, setCreated] = useState<ReturnClaim | null>(null);

  const selected = useMemo(() => Object.entries(qty).filter(([, q]) => q > 0).map(([shopifyLineItemId, quantity]) => ({ shopifyLineItemId, quantity })), [qty]);
  const claims = returnsQuery.data?.returns ?? [];
  const remainingByLine = new Map(order.lineItems.map((item) => {
    const requested = claims.filter((claim) => claim.status !== "rejected")
      .flatMap((claim) => claim.items).filter((line) => line.shopifyLineItemId === item.id)
      .reduce((sum, line) => sum + line.quantity, 0);
    return [item.id, Math.max(0, item.quantity - requested)] as const;
  }));
  const hasUnclaimedItems = [...remainingByLine.values()].some((quantity) => quantity > 0);
  const eligible = paid && hasUnclaimedItems && returnsQuery.data?.eligibility?.eligible === true;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!reason) { setError("Choose whether the item was damaged in transit or defective on arrival."); return; }
    if (!selected.length) { setError("Select at least one item and quantity."); return; }
    const fingerprint = JSON.stringify({ reason, details: details.trim(), selected });
    const prior = loadAttempt(order.orderRef);
    const attempt = prior && prior.fingerprint === fingerprint ? prior : { key: newKey(), fingerprint };
    saveAttempt(order.orderRef, attempt);
    try {
      const res = await create.mutateAsync({ orderRef: order.orderRef, data: { requestKey: attempt.key, reason, ...(details.trim() ? { details: details.trim() } : {}), items: selected } });
      saveAttempt(order.orderRef, null);
      setCreated(res.return);
      setOpen(false); setQty({}); setReason(""); setDetails("");
      await queryClient.invalidateQueries({ queryKey: getGetShopifyOrderReturnsQueryKey(order.orderRef) });
      await queryClient.invalidateQueries({ queryKey: getGetShopperReturnsQueryKey() });
    } catch (err) {
      setError(`${readableReturnError(err, "We could not submit the claim.")} Your claim was not confirmed. Submitting again safely reuses the same request.`);
    }
  };

  return <section className="detail-panel returns-panel" aria-labelledby="returns-title" data-testid="panel-returns">
    <div className="detail-panel-heading">
      <span className="detail-icon"><PackageX size={19} /></span><div><span className="eyebrow">After delivery</span><h3 id="returns-title">Damage or defect claims</h3></div>
      {returnsQuery.isFetching && !returnsQuery.isLoading && <span className="tracking-live"><i /> Checking</span>}
    </div>
    <p className="returns-policy">{`We accept claims only for items damaged in transit or defective on arrival, within ${returnsQuery.data?.eligibility?.windowDays ?? 4} days of delivery. A continuous, unedited unboxing video is required. General returns and exchanges are not accepted.`}</p>
    {returnsQuery.data?.eligibility && <p className="returns-policy"><span>{returnsQuery.data.eligibility.message}</span>{returnsQuery.data.eligibility.deadline && <> <span>{`Evidence deadline: ${when(returnsQuery.data.eligibility.deadline)}.`}</span></>}</p>}

    {created && <div className="returns-success" role="status" data-testid="status-return-created">
      <b>{`Claim ${created.requestCode} recorded.`}</b>
      <p>{`Next, send your unboxing video and photos on WhatsApp quoting order ${created.shopifyOrderName} and claim ${created.requestCode}.`}</p>
      <a className="btn" href={whatsappHref(created)} onClick={event => { event.currentTarget.href = whatsappHref(created); }} target="_blank" rel="noopener noreferrer" data-testid="link-created-whatsapp"><MessageCircle size={15} /> Open WhatsApp</a>
    </div>}

    {returnsQuery.isLoading ? <div className="tracking-placeholder" data-testid="loading-returns"><i /><i /></div>
      : returnsQuery.isError ? <div className="tracking-unavailable" role="alert" data-testid="error-returns"><p>{readableReturnError(returnsQuery.error, "We could not load your claims.")}</p><button type="button" className="orders-inline-button" onClick={() => void returnsQuery.refetch()} data-testid="button-retry-returns"><RefreshCw size={14} /> Try again</button></div>
      : claims.length ? <div className="claim-list">{claims.map((c) => <ClaimCard key={c.id} claim={c} />)}</div>
      : <p className="returns-empty" data-testid="empty-returns">No claims on this order.</p>}

    {!eligible ? <p className="returns-ineligible" data-testid="text-return-ineligible"><CircleAlert size={15} /> {!returnsQuery.isLoading && hasUnclaimedItems === false ? "All items on this order are already covered by claims. Follow their progress above." : returnsQuery.data?.eligibility?.message ?? (!paid ? "Claims open once payment is confirmed and the parcel is delivered." : delivered ? "Checking the claim window for this order." : "Claims open once the courier confirms delivery.")}</p>
      : !open ? <button type="button" className="orders-button" onClick={() => { setOpen(true); setCreated(null); }} data-testid="button-open-return-form">Report damage or a defect</button>
      : <form className="returns-form" onSubmit={submit} noValidate>
        <fieldset><legend>Which items, and how many?</legend>
          {order.lineItems.map((item) => {
            const remaining = remainingByLine.get(item.id) ?? 0;
            return <div className="returns-line" key={item.id}>
            <label htmlFor={`rq-${item.id}`} translate="no"><b>{item.title}</b>{item.variantTitle && item.variantTitle !== "Default Title" && <small>{item.variantTitle}</small>}</label>
            <select id={`rq-${item.id}`} value={qty[item.id] ?? 0} onChange={(e) => setQty((o) => ({ ...o, [item.id]: Number(e.target.value) }))} data-testid={`select-return-qty-${item.id}`}>
              {Array.from({ length: remaining + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? (remaining ? "Not affected" : "Already claimed") : `${n} of ${remaining}`}</option>)}
            </select>
          </div>;})}
        </fieldset>
        <fieldset><legend>What happened?</legend>
          {(["damaged_in_transit", "defective_on_arrival"] as const).map((r) => <label className="returns-radio" key={r}><input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} data-testid={`radio-reason-${r}`} /><span>{REASON_LABEL[r]}</span></label>)}
        </fieldset>
        <label className="returns-text">Anything we should know? <small>Optional</small>
          <textarea translate="no" rows={3} maxLength={3000} value={details} onChange={(e) => setDetails(e.target.value)} data-testid="input-return-details" />
        </label>
        {error && <p className="returns-error" role="alert" data-testid="text-return-error">{error}</p>}
        <div className="returns-actions">
          <button type="button" className="orders-inline-button" onClick={() => { setOpen(false); setError(""); }} disabled={create.isPending} data-testid="button-cancel-return">Cancel</button>
          <button type="submit" className="orders-button" disabled={create.isPending} data-testid="button-submit-return">{create.isPending ? "Submitting..." : "Submit claim"}</button>
        </div>
      </form>}
  </section>;
}
