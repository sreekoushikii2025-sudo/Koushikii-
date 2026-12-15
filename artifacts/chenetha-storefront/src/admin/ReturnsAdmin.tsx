import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { ArrowLeft, Check, CircleAlert, ExternalLink, LoaderCircle, Mail, PackageX, RefreshCw } from "lucide-react";
import {
  getGetShopifyAdminReturnQueryKey,
  getGetShopifyAdminReturnsQueryKey,
  useCreateShopifyAdminReturnRefund,
  useCreateShopifyAdminReturnShipment,
  useDecideShopifyAdminReturn,
  useGetShopifyAdminReturn,
  useGetShopifyAdminReturns,
  useRefreshShopifyAdminReturnRefund,
  useUpdateShopifyAdminReturnChecklist,
  useUpdateShopifyAdminReturnEvidence,
  type ReturnRequestStatus,
  type ShopifyAdminReturn,
  type UpdateReturnChecklistBodyItemKey,
  type UpdateReturnEvidenceBodyReceivedVia,
} from "@workspace/api-client-react";
import { AdminLayout } from "./Admin";
import { REASON_LABEL, RETURN_STATUS_COPY, readableReturnError, statusCopy } from "../storefront/OrderReturns";
import "./ReturnsAdmin.css";

function when(v: string | null | undefined) {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
function money(a: string, c: string) {
  try { return new Intl.NumberFormat("en-IN", { style: "currency", currency: c }).format(Number(a)); } catch { return `${c} ${a}`; }
}

function useInvalidate(returnId: string) {
  const qc = useQueryClient();
  return async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: getGetShopifyAdminReturnsQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetShopifyAdminReturnQueryKey(returnId) }),
    ]);
  };
}

function Card({ title, eyebrow, children, testId }: { title: string; eyebrow: string; children: ReactNode; testId: string }) {
  return <section className="rx-card" data-testid={testId}><span className="eyebrow">{eyebrow}</span><h3>{title}</h3>{children}</section>;
}

function useAction() {
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const run = async (fn: () => Promise<unknown>, success: string) => {
    setError(""); setOk("");
    try { await fn(); setOk(success); } catch (e) { setError(readableReturnError(e, "The request did not complete. Nothing was confirmed.")); }
  };
  const feedback = <>{error && <p className="rx-error" role="alert">{error}</p>}{ok && <p className="rx-ok" role="status">{ok}</p>}</>;
  return { run, feedback };
}

function EvidenceCard({ r, invalidate }: { r: ShopifyAdminReturn; invalidate: () => Promise<void> }) {
  const m = useUpdateShopifyAdminReturnEvidence();
  const [via, setVia] = useState<UpdateReturnEvidenceBodyReceivedVia>("whatsapp");
  const [note, setNote] = useState("");
  const { run, feedback } = useAction();
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => { await m.mutateAsync({ returnId: r.id, data: { receivedVia: via, ...(note.trim() ? { note: note.trim() } : {}) } }); setNote(""); await invalidate(); }, "Evidence receipt recorded."); };
  return <Card eyebrow="Step 1" title="Unboxing evidence" testId="card-evidence">
    <p className="rx-muted">Due {when(r.evidenceDueAt)}. Status: <b>{r.evidenceStatus.replace(/_/g, " ")}</b>. Only confirm after you have watched the video yourself.</p>
    {r.evidence.length > 0 && <ul className="rx-list">{r.evidence.map((ev) => <li key={ev.id}><b>{ev.evidenceType}</b> · {ev.status}{ev.receivedVia ? ` via ${ev.receivedVia.replace(/_/g, " ")}` : ""}{ev.receivedAt ? ` · ${when(ev.receivedAt)}` : ""}{ev.receivedBy ? ` · ${ev.receivedBy}` : ""}{ev.note && <small>{ev.note}</small>}</li>)}</ul>}
    {r.evidenceStatus === "awaiting" && <form className="rx-form" onSubmit={submit}>
      <label>Received via<select value={via} onChange={(e) => setVia(e.target.value as UpdateReturnEvidenceBodyReceivedVia)} data-testid="select-evidence-via"><option value="whatsapp">WhatsApp</option><option value="in_person">In person</option><option value="other">Other</option></select></label>
      <label>Note<textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Continuous video, seal visible" data-testid="input-evidence-note" /></label>
      <button className="button button-primary" disabled={m.isPending} data-testid="button-confirm-evidence">{m.isPending ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} Confirm evidence received</button>
    </form>}
    {feedback}
  </Card>;
}

function DecisionCard({ r, invalidate }: { r: ShopifyAdminReturn; invalidate: () => Promise<void> }) {
  const m = useDecideShopifyAdminReturn();
  const [reason, setReason] = useState("");
  const { run, feedback } = useAction();
  const decide = (decision: "approve" | "reject") => {
    if (decision === "reject" && !reason.trim()) { void run(async () => { throw new Error("Add a reason before rejecting; the shopper will see it in their timeline."); }, ""); return; }
    void run(async () => { await m.mutateAsync({ returnId: r.id, data: { decision, ...(reason.trim() ? { reason: reason.trim() } : {}) } }); setReason(""); await invalidate(); }, decision === "approve" ? "Claim approved." : "Claim rejected.");
  };
  const decided = Boolean(r.decidedAt);
  return <Card eyebrow="Step 2" title="Decision" testId="card-decision">
    {decided ? <p className="rx-muted">Decided {when(r.decidedAt)}{r.decidedBy ? ` by ${r.decidedBy}` : ""}.{r.decisionReason && <> Reason: <b>{r.decisionReason}</b></>}</p>
      : r.status !== "under_review" ? <p className="rx-muted">Available once evidence is confirmed.</p>
      : <div className="rx-form">
        <label>Reason (shared with shopper)<textarea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-decision-reason" /></label>
        <div className="rx-row"><button className="button button-primary" disabled={m.isPending} onClick={() => decide("approve")} data-testid="button-approve-return">Approve</button>
          <button className="button button-quiet" disabled={m.isPending} onClick={() => decide("reject")} data-testid="button-reject-return">Reject</button></div>
      </div>}
    {feedback}
  </Card>;
}

function ShipmentCard({ r, invalidate }: { r: ShopifyAdminReturn; invalidate: () => Promise<void> }) {
  const m = useCreateShopifyAdminReturnShipment();
  const [confirm, setConfirm] = useState(false);
  const { run, feedback } = useAction();
  const s = r.shipment;
  return <Card eyebrow="Step 3" title="Return pickup" testId="card-shipment">
    {s ? <dl className="rx-dl"><div><dt>Status</dt><dd>{s.trackingStatus ?? s.status}</dd></div>{s.courierName && <div><dt>Courier</dt><dd>{s.courierName}</dd></div>}{s.awbCode && <div><dt>AWB</dt><dd>{s.awbCode}</dd></div>}
      {r.adminShipment && <><div><dt>Reference</dt><dd>{r.adminShipment.externalReference}</dd></div>{r.adminShipment.shiprocketOrderId && <div><dt>Shiprocket order</dt><dd>{r.adminShipment.shiprocketOrderId}</dd></div>}{r.adminShipment.shiprocketShipmentId && <div><dt>Shiprocket shipment</dt><dd>{r.adminShipment.shiprocketShipmentId}</dd></div>}</>}
      {s.lastError && <div><dt>Last error</dt><dd className="rx-bad">{s.lastError}</dd></div>}
    </dl> : <p className="rx-muted">No pickup booked.</p>}
    {s?.trackingUrl && <a className="text-link" href={s.trackingUrl} target="_blank" rel="noopener noreferrer">Carrier tracking <ExternalLink size={13} /></a>}
    {s?.manifestUrl && <a className="text-link" href={s.manifestUrl} target="_blank" rel="noopener noreferrer">Manifest <ExternalLink size={13} /></a>}
    {s && <div className="rx-row">
      {["manual_review", "creating", "awb_pending", "pickup_pending"].includes(s.status) && <button className="button button-quiet" disabled={m.isPending} onClick={() => void run(async () => { await m.mutateAsync({ returnId: r.id, data: { confirmed: true, reconcileOnly: true } }); await invalidate(); }, "Checked the existing pickup with the courier. No new shipment was created.")} data-testid="button-verify-pickup"><RefreshCw size={14} /> Verify existing pickup</button>}
      {(s.awbCode || r.adminShipment) && <button className="button button-quiet" disabled={m.isPending} onClick={() => void run(async () => { await m.mutateAsync({ returnId: r.id, data: { confirmed: true, reconcileOnly: true } }); await invalidate(); }, "Carrier tracking refreshed.")} data-testid="button-refresh-tracking"><RefreshCw size={14} /> Refresh tracking</button>}
    </div>}
    {r.status !== "approved" ? (!s && <p className="rx-muted">Booking is available only for approved claims.</p>) : <div className="rx-form">
      <label className="rx-check"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="checkbox-confirm-booking" /> I confirm booking a paid reverse pickup with the courier.</label>
      <button className="button button-primary" disabled={!confirm || m.isPending} onClick={() => void run(async () => { await m.mutateAsync({ returnId: r.id, data: { confirmed: true } }); setConfirm(false); await invalidate(); }, "Booking request sent. Check the status above for carrier confirmation.")} data-testid="button-book-pickup">{m.isPending ? <LoaderCircle className="spin" size={15} /> : null} Book return pickup</button>
    </div>}
    {feedback}
  </Card>;
}

const CHECK_LABEL: Record<string, string> = {
  evidence_received: "Evidence received", request_approved: "Request approved", reverse_pickup_arranged: "Reverse pickup arranged",
  awb_saved: "AWB saved", tracking_verified: "Tracking verified", refund_initiated: "Refund initiated",
  refund_reference_saved: "Refund reference saved", refund_success_verified: "Refund success verified", close_return: "Return closed",
  warehouse_received: "Item received at warehouse", inspection_passed: "Inspection passed",
  inspection_failed: "Inspection failed", customer_notified: "Customer contacted",
};

function ChecklistCard({ r, invalidate }: { r: ShopifyAdminReturn; invalidate: () => Promise<void> }) {
  const m = useUpdateShopifyAdminReturnChecklist();
  const [item, setItem] = useState<UpdateReturnChecklistBodyItemKey>("warehouse_received");
  const [note, setNote] = useState("");
  const { run, feedback } = useAction();
  const canClose = r.status === "refunded" && r.checklist.some((c) => c.itemKey === "customer_notified" && c.completed);
  const submit = (e: FormEvent) => { e.preventDefault(); if (!note.trim()) return; void run(async () => { await m.mutateAsync({ returnId: r.id, data: { itemKey: item, note: note.trim() } }); setNote(""); await invalidate(); }, `${CHECK_LABEL[item]} recorded.`); };
  return <Card eyebrow="Fulfilment" title="Checklist" testId="card-checklist">
    <ul className="rx-checklist">{r.checklist.map((c) => <li key={c.itemKey} className={c.completed ? "done" : ""} data-testid={`check-${c.itemKey}`}>
      <span className="rx-tick" aria-hidden="true">{c.completed ? <Check size={13} /> : null}</span>
      <span><b>{CHECK_LABEL[c.itemKey] ?? c.itemKey}</b>{c.completed ? <small>{when(c.completedAt)}{c.completedBy ? ` · ${c.completedBy}` : ""}{c.note ? ` · ${c.note}` : ""}</small> : <small>Not done</small>}</span>
    </li>)}</ul>
    {r.inspection && <p className="rx-muted">Inspection {r.inspection.outcome} by {r.inspection.inspectedBy}, {when(r.inspection.inspectedAt)}: {r.inspection.notes}</p>}
    <form className="rx-form" onSubmit={submit}>
      <label>Record step<select value={item} onChange={(e) => setItem(e.target.value as UpdateReturnChecklistBodyItemKey)} data-testid="select-checklist-item">
        <option value="warehouse_received">Item received at warehouse</option><option value="inspection_passed">Inspection passed</option>
        <option value="inspection_failed">Inspection failed</option><option value="customer_notified">Customer contacted (manual)</option>
        {canClose && <option value="close_return">Close return</option>}</select></label>
      <p className="rx-muted">Other steps are recorded automatically from evidence, decisions, carrier and refund updates and cannot be edited here.{!canClose && " Closing becomes available once the refund is confirmed and the customer contact is recorded."}</p>
      <label>Note (required)<textarea required rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-checklist-note" /></label>
      <button className="button button-primary" disabled={m.isPending || !note.trim()} data-testid="button-save-checklist">Save step</button>
    </form>
    <div className="rx-row"><a className="button button-quiet" href={`mailto:${r.customerEmail}?subject=${encodeURIComponent(`Your claim ${r.requestCode} for order ${r.shopifyOrderName}`)}`} data-testid="link-contact-customer"><Mail size={15} /> Contact customer</a>
      <small className="rx-muted">Opens your own mail app. Record "Customer contacted" above only after you have actually reached them.</small></div>
    {feedback}
  </Card>;
}

function RefundCard({ r, invalidate }: { r: ShopifyAdminReturn; invalidate: () => Promise<void> }) {
  const create = useCreateShopifyAdminReturnRefund();
  const refresh = useRefreshShopifyAdminReturnRefund();
  const [amount, setAmount] = useState("");
  const [exception, setException] = useState("");
  const [confirm, setConfirm] = useState(false);
  const { run, feedback } = useAction();
  const currency = r.originalPayment?.currencyCode ?? r.items[0]?.currencyCode ?? "INR";
  const canRefund = !["closed", "rejected", "awaiting_evidence", "under_review", "refunded"].includes(r.status);
  const needsException = r.status !== "ready_for_refund";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!(n > 0) || !confirm || (needsException && !exception.trim())) return;
    void run(async () => { await create.mutateAsync({ returnId: r.id, data: { amount: n, ...(exception.trim() ? { exceptionReason: exception.trim() } : {}) } }); setAmount(""); setException(""); setConfirm(false); await invalidate(); }, "Refund request sent to the payment provider. Its status shows below; it is not settled until the provider confirms.");
  };
  return <Card eyebrow="Money" title="Refund" testId="card-refund">
    {r.adminRefunds.length ? <ul className="rx-list">{r.adminRefunds.map((f) => <li key={f.id} data-testid={`row-refund-${f.id}`}>
      <b>{money(f.amount, f.currencyCode)}</b> · {f.status}{f.providerStatus ? ` (provider: ${f.providerStatus})` : ""}
      <small>Refund {f.refundId}{f.cashfreeRefundId ? ` · Cashfree ${f.cashfreeRefundId}` : ""} · payment {f.cashfreePaymentReference}{f.refundArn ? ` · ARN ${f.refundArn}` : ""}</small>
      <small>Started {when(f.initiatedAt)} by {f.initiatedBy}{f.lastCheckedAt ? ` · checked ${when(f.lastCheckedAt)}` : ""}{f.exceptionReason ? ` · exception: ${f.exceptionReason}` : ""}</small>
      <button className="button button-quiet" disabled={refresh.isPending} onClick={() => void run(async () => { await refresh.mutateAsync({ returnId: r.id, refundRecordId: f.id }); await invalidate(); }, "Refund status refreshed from provider.")} data-testid={`button-refresh-refund-${f.id}`}><RefreshCw size={14} className={refresh.isPending ? "spin" : ""} /> Refresh status</button>
    </li>)}</ul> : <p className="rx-muted">No refund started.</p>}
    {r.originalPayment ? <dl className="rx-dl" data-testid="original-payment"><div><dt>Original payment</dt><dd>{money(r.originalPayment.paidAmount, r.originalPayment.currencyCode)}</dd></div><div><dt>Payment status</dt><dd>{r.originalPayment.paymentStatus}</dd></div><div><dt>Order</dt><dd>{r.originalPayment.orderId}</dd></div>{r.originalPayment.paymentReference && <div><dt>Reference</dt><dd>{r.originalPayment.paymentReference}</dd></div>}</dl> : <p className="rx-muted">Original payment details unavailable.</p>}
    {!canRefund && <p className="rx-muted">A new refund cannot be started while the claim is {statusCopy(r.status).label.toLowerCase()}.</p>}
    {canRefund && needsException && <p className="rx-error">The item has not yet been received and passed inspection. Starting a refund now is an exception and needs an authorized reason.</p>}
    {canRefund && <form className="rx-form" onSubmit={submit}>
      <label>Amount ({currency})<input type="number" min="0.01" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-refund-amount" /></label>
      <label>Exception reason <small>{needsException ? "Required" : "Required if the amount differs from the claimed item value"}</small><textarea rows={2} maxLength={2000} value={exception} onChange={(e) => setException(e.target.value)} data-testid="input-refund-exception" /></label>
      <label className="rx-check"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="checkbox-confirm-refund" /> I confirm refunding {amount ? money(amount, currency) : "this amount"} to the original payment for {r.shopifyOrderName}. This sends money and cannot be undone here.</label>
      <button className="button button-primary" disabled={!confirm || !(Number(amount) > 0) || (needsException && !exception.trim()) || create.isPending} data-testid="button-create-refund">{create.isPending ? <LoaderCircle className="spin" size={15} /> : null} Start refund</button>
    </form>}
    {feedback}
  </Card>;
}

function ReturnDetail({ returnId }: { returnId: string }) {
  const q = useGetShopifyAdminReturn(returnId, { query: { enabled: Boolean(returnId), queryKey: getGetShopifyAdminReturnQueryKey(returnId), refetchInterval: 30_000 } });
  const invalidate = useInvalidate(returnId);
  if (q.isLoading) return <div className="admin-loading" aria-label="Loading claim"><span /><span /><span /></div>;
  if (q.isError || !q.data) return <div className="admin-state admin-error" role="alert"><CircleAlert size={18} /><div><b>Could not load this claim.</b><p>{readableReturnError(q.error, "Try again.")}</p></div><button className="button button-quiet" onClick={() => void q.refetch()}>Try again</button></div>;
  const r = q.data.return;
  const s = statusCopy(r.status);
  return <div className="rx-detail" data-testid="panel-return-detail">
    <header className="rx-detail-head">
      <div><span className="eyebrow">{r.shopifyOrderName} · {REASON_LABEL[r.reason]}</span><h2 data-testid="text-return-code">{r.requestCode}</h2>
        <p className="rx-muted">{r.customerEmail} · filed {when(r.createdAt)} · delivered {when(r.deliveryConfirmedAt)}</p></div>
      <span className={`rx-pill tone-${s.tone}`} data-testid="status-return">{s.label}</span>
    </header>
    <ul className="rx-items">{r.items.map((i) => <li key={i.shopifyLineItemId}><b>{i.title}</b>{i.variantTitle && i.variantTitle !== "Default Title" ? ` · ${i.variantTitle}` : ""}{i.sku ? ` · ${i.sku}` : ""} <em>x{i.quantity}</em>{i.customProductId && <small data-testid={`text-claim-custom-id-${i.shopifyLineItemId}`}>Custom ID: {i.customProductId}</small>}</li>)}</ul>
    {r.details && <blockquote className="rx-quote">{r.details}</blockquote>}
    <div className="rx-grid">
      <EvidenceCard r={r} invalidate={invalidate} />
      <DecisionCard r={r} invalidate={invalidate} />
      <ShipmentCard r={r} invalidate={invalidate} />
      <RefundCard r={r} invalidate={invalidate} />
      <ChecklistCard r={r} invalidate={invalidate} />
      <Card eyebrow="Audit" title="History" testId="card-history">
        <ol className="rx-history">{[...r.adminTimeline].reverse().map((e, i) => <li key={`${e.createdAt}-${i}`}><time>{when(e.createdAt)}</time><span>{e.message}</span><small>{e.actorType}{e.actorId ? ` · ${e.actorId}` : ""}</small></li>)}</ol>
        {!r.adminTimeline.length && <p className="rx-muted">No history yet.</p>}
      </Card>
    </div>
  </div>;
}

export function AdminReturns() {
  const params = useParams<{ returnId?: string }>();
  const returnId = params.returnId ? decodeURIComponent(params.returnId) : "";
  const [status, setStatus] = useState<ReturnRequestStatus | "">("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const listParams = { ...(status ? { status } : {}), ...(search ? { search } : {}), cursor: cursors.at(-1), limit: 50 };
  const list = useGetShopifyAdminReturns(listParams, { query: { queryKey: getGetShopifyAdminReturnsQueryKey(listParams), refetchInterval: 30_000 } });
  const returns = list.data?.returns ?? [];
  return <AdminLayout eyebrow="AFTER DELIVERY" title="Returns & Refunds" action={<button className="button button-quiet" onClick={() => void list.refetch()} disabled={list.isFetching} data-testid="button-refresh-returns"><RefreshCw size={15} className={list.isFetching ? "spin" : ""} /> Refresh</button>}>
    <div className={returnId ? "rx-layout has-detail" : "rx-layout"}>
      <section className="rx-listpane" aria-label="Claims">
        <form className="rx-search" onSubmit={(e) => { e.preventDefault(); setSearch(searchInput.trim()); setCursors([]); }}>
          <label className="rx-filter">Order or claim reference<input type="search" value={searchInput} maxLength={200} onChange={(e) => setSearchInput(e.target.value)} placeholder="Order number or RET-…" data-testid="input-return-search" /></label>
          <button type="submit" className="button button-quiet" data-testid="button-search-returns">Search</button>
          {search && <button type="button" className="button button-quiet" onClick={() => { setSearchInput(""); setSearch(""); setCursors([]); }} data-testid="button-clear-return-search">Clear</button>}
        </form>
        <label className="rx-filter">Status<select value={status} onChange={(e) => { setStatus(e.target.value as ReturnRequestStatus | ""); setCursors([]); }} data-testid="select-return-status">
          <option value="">All claims</option>{Object.entries(RETURN_STATUS_COPY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
        {list.isLoading ? <div className="admin-loading" aria-label="Loading claims"><span /><span /><span /></div>
          : list.isError ? <div className="admin-state admin-error" role="alert"><CircleAlert size={18} /><div><b>Claims could not load.</b><p>{readableReturnError(list.error, "Try again.")}</p></div><button className="button button-quiet" onClick={() => void list.refetch()} data-testid="button-retry-returns">Try again</button></div>
          : !returns.length ? <div className="rx-empty" data-testid="empty-admin-returns"><PackageX size={22} /><b>{search ? "No matching claims." : cursors.length ? "No more claims on this page." : `No claims ${status ? "in this status" : "yet"}.`}</b><p>{search ? "Try a different order or claim reference, or clear the search." : cursors.length ? "Go to the previous page or return to the newest claims." : "Shoppers file damage or defect claims from their delivered order page."}</p></div>
          : <ul className="rx-rows">{returns.map((r) => { const s = statusCopy(r.status); return <li key={r.id}>
            <Link href={`/admin/returns/${encodeURIComponent(r.id)}`} className={r.id === returnId ? "rx-row-link active" : "rx-row-link"} data-testid={`link-return-${r.id}`}>
              <span><b>{r.requestCode}</b><small>{r.shopifyOrderName} · {r.itemCount} item{r.itemCount === 1 ? "" : "s"} · {r.customerEmail}</small></span>
              <span className={`rx-pill tone-${s.tone}`}>{s.label}</span>
            </Link></li>; })}</ul>}
        <nav className="rx-pagination" aria-label="Claim pages">
          <button className="button button-quiet" disabled={!cursors.length || list.isFetching} onClick={() => setCursors([])} data-testid="button-first-returns">Newest</button>
          <button className="button button-quiet" disabled={!cursors.length || list.isFetching} onClick={() => setCursors((previous) => previous.slice(0, -1))} data-testid="button-previous-returns">Previous</button>
          <span aria-live="polite">Page {cursors.length + 1}</span>
          <button className="button button-quiet" disabled={!list.data?.nextCursor || list.isFetching || list.isError} onClick={() => { const next = list.data?.nextCursor; if (next) setCursors((previous) => [...previous, next]); }} data-testid="button-next-returns">Older claims</button>
        </nav>
      </section>
      <section className="rx-detailpane">
        {returnId ? <><Link href="/admin/returns" className="rx-back" data-testid="link-back-returns"><ArrowLeft size={14} /> All claims</Link><ReturnDetail key={returnId} returnId={returnId} /></>
          : <div className="rx-empty"><b>Select a claim</b><p>Evidence, decision, pickup, refund and checklist appear here.</p></div>}
      </section>
    </div>
  </AdminLayout>;
}
