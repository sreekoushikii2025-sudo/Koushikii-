import { useEffect, useState } from "react";
import { ExternalLink, Mail, MapPin, PackageCheck, Phone, RefreshCw, Search, ShoppingBag } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetShopifyAdminWebsiteOrdersQueryKey,
  useGetShopifyAdminWebsiteOrders,
  useRefreshShopifyAdminWebsiteOrderShipmentTracking,
  type ShopifyAdminWebsiteOrder,
} from "@workspace/api-client-react";
import { AdminLayout } from "./Admin";
import "./WebsiteOrdersAdmin.css";

const PAGE_SIZE = 50;

function when(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function money(amount: string, currency: string) {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${currency} ${amount}`;
  }
}

function label(value: string | null | undefined) {
  return value ? value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "Not available";
}

function statusTone(value: string | null | undefined) {
  const normalized = value?.toLowerCase() ?? "";
  if (/paid|fulfilled|delivered|success/.test(normalized)) return "good";
  if (/failed|cancel|refund|error/.test(normalized)) return "bad";
  if (/pending|processing|transit|open|partial/.test(normalized)) return "wait";
  return "neutral";
}

function ContactLink({ value, kind }: { value: string | null; kind: "phone" | "email" }) {
  if (!value) return <span className="wo-muted">Not provided</span>;
  return kind === "phone"
    ? <a href={`tel:${value.replace(/[^\d+]/g, "")}`}><Phone size={14} aria-hidden="true" />{value}</a>
    : <a href={`mailto:${value}`}><Mail size={14} aria-hidden="true" />{value}</a>;
}

function OrderCard({ order, selected, onSelect }: { order: ShopifyAdminWebsiteOrder; selected: boolean; onSelect: () => void }) {
  return <button className={`wo-order-row${selected ? " is-selected" : ""}`} onClick={onSelect} aria-pressed={selected} data-testid={`button-order-${order.id}`}>
    <span className="wo-row-top"><strong>{order.orderName ?? "Website order"}</strong><span className={`wo-pill tone-${statusTone(order.paymentStatus)}`}>{label(order.paymentStatus)}</span></span>
    <span className="wo-row-customer">{order.customer.name ?? "Customer name unavailable"}</span>
    <span className="wo-row-bottom"><span>{when(order.paidAt ?? order.createdAt)}</span><strong>{money(order.totalAmount, order.currencyCode)}</strong></span>
  </button>;
}

function Address({ order }: { order: ShopifyAdminWebsiteOrder }) {
  const address = order.address;
  const lines = [
    address.address1,
    address.address2,
    [address.city, address.province, address.zip].filter(Boolean).join(", "),
    address.country,
  ].filter(Boolean);
  if (!lines.length) return <p className="wo-muted">Shipping address unavailable.</p>;
  return <address>{lines.map((line, index) => <span key={`${index}-${line}`}>{line}</span>)}</address>;
}

const refreshableShipmentStatuses = new Set([
  "booked",
  "pickup_scheduled",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "returned",
]);

function OrderDetails({
  order,
  onRefreshShipment,
  refreshingShipmentId,
  refreshErrorShipmentId,
}: {
  order: ShopifyAdminWebsiteOrder;
  onRefreshShipment: (shipmentId: string) => void;
  refreshingShipmentId: string | null;
  refreshErrorShipmentId: string | null;
}) {
  const address = order.address;
  return <article className="wo-detail" data-testid="panel-order-details">
    <header className="wo-detail-head">
      <div><span className="eyebrow">WEBSITE ORDER</span><h2>{order.orderName ?? "Awaiting Shopify order sync"}</h2><p>Placed {when(order.paidAt ?? order.createdAt)}</p></div>
      <span className={`wo-pill tone-${statusTone(order.financialStatus)}`}>{label(order.financialStatus)}</span>
    </header>
    {!order.shopifyOrderId && <p className="wo-notice" role="status">Payment was recorded. Shopify order creation is still pending.</p>}

    <section className="wo-section">
      <h3>Customer</h3>
      <dl className="wo-contact">
        <div><dt>Name</dt><dd>{order.customer.name ?? "Not available"}</dd></div>
        <div><dt>Phone</dt><dd><ContactLink value={order.customer.phone} kind="phone" /></dd></div>
        <div><dt>Email</dt><dd><ContactLink value={order.customer.email} kind="email" /></dd></div>
      </dl>
      <div className="wo-address-title"><MapPin size={15} aria-hidden="true" /><b>Delivery address</b></div>
      {address.name && <p className="wo-recipient">{address.name}</p>}
      <Address order={order} />
    </section>

    <section className="wo-section">
      <h3>Items</h3>
      {order.lineItems.length ? <ul className="wo-item-list">{order.lineItems.map((item) =>
        <li key={item.id}>
          <span><b>{item.title}</b>{item.variantTitle && item.variantTitle !== item.title && <small>{item.variantTitle}</small>}{item.sku && <small>SKU {item.sku}</small>}</span>
          <span className="wo-item-price"><small>Qty {item.quantity}</small><b>{money(item.totalPrice, item.currencyCode)}</b></span>
        </li>
      )}</ul> : <p className="wo-muted">Item details are not available yet.</p>}
      <dl className="wo-totals">
        <div><dt>Items</dt><dd>{money(order.itemSubtotal, order.currencyCode)}</dd></div>
        <div><dt>Discount</dt><dd>−{money(order.discountAmount, order.currencyCode)}</dd></div>
        <div><dt>Shipping</dt><dd>{money(order.shippingAmount, order.currencyCode)}</dd></div>
        <div className="wo-grand-total"><dt>Order total</dt><dd>{money(order.totalAmount, order.currencyCode)}</dd></div>
      </dl>
    </section>

    <section className="wo-section">
      <h3>Payment &amp; fulfilment</h3>
      <dl className="wo-contact">
        <div><dt>Payment</dt><dd><span className={`wo-pill tone-${statusTone(order.paymentStatus)}`}>{label(order.paymentStatus)}</span></dd></div>
        <div><dt>Shopify</dt><dd><span className={`wo-pill tone-${statusTone(order.financialStatus)}`}>{label(order.financialStatus)}</span></dd></div>
        <div><dt>Fulfilment</dt><dd><span className={`wo-pill tone-${statusTone(order.fulfillmentStatus)}`}>{label(order.fulfillmentStatus)}</span></dd></div>
        <div><dt>Checkout sync</dt><dd>{label(order.checkoutStatus)}</dd></div>
      </dl>
    </section>

    <section className="wo-section">
      <div className="wo-section-title"><h3>Shipment tracking</h3><PackageCheck size={17} aria-hidden="true" /></div>
      {order.shipments.length ? <div className="wo-shipments">{order.shipments.map((shipment) =>
        <div className={`wo-shipment${shipment.isActive ? "" : " is-inactive"}`} key={shipment.id}>
          <div className="wo-shipment-head">
            <strong>{shipment.courierName ?? "Courier not assigned"}</strong>
            <span className={`wo-pill tone-${statusTone(shipment.status)}`}>{label(shipment.status)}</span>
          </div>
          <dl className="wo-contact">
            <div><dt>Tracking / AWB</dt><dd>{shipment.awbCode ?? "Not assigned"}</dd></div>
            {shipment.quotedCourierName && <div><dt>Paid quote</dt><dd>{shipment.quotedCourierName}{shipment.quotedCourierId ? ` (${shipment.quotedCourierId})` : ""}{shipment.quotedAmount && shipment.quoteCurrencyCode ? ` · ${money(shipment.quotedAmount, shipment.quoteCurrencyCode)}` : ""}</dd></div>}
            {(shipment.confirmedCourierName !== shipment.quotedCourierName || shipment.confirmedCourierId !== shipment.quotedCourierId) &&
              (shipment.confirmedCourierName || shipment.confirmedCourierId) &&
              <div><dt>Confirmed courier</dt><dd>{shipment.confirmedCourierName ?? "Courier name not provided"}{shipment.confirmedCourierId ? ` (${shipment.confirmedCourierId})` : ""}</dd></div>}
            {shipment.estimatedDeliveryAt && <div><dt>Estimated delivery</dt><dd>{when(shipment.estimatedDeliveryAt)}</dd></div>}
            {shipment.shopifyTrackingSyncStatus !== "not_started" && <div><dt>Shopify tracking</dt><dd>{label(shipment.shopifyTrackingSyncStatus)}</dd></div>}
          </dl>
          {shipment.reconciliationRequired && <p className="wo-refresh-error" role="alert">{shipment.reconciliationMessage ?? "This shipment needs merchant review. Keep the original quote and shipment references."}</p>}
          {shipment.shopifyTrackingSyncError && <p className="wo-refresh-error" role="alert">Shopify tracking could not be synchronized: {shipment.shopifyTrackingSyncError}</p>}
          {!shipment.isActive && <p className="wo-muted">Previous shipment record</p>}
          {shipment.trackingUrl && <a className="wo-track-link" href={shipment.trackingUrl} target="_blank" rel="noopener noreferrer">Open tracking status <ExternalLink size={14} aria-hidden="true" /></a>}
          {shipment.isActive &&
            shipment.awbCode &&
            shipment.shipmentStatus &&
            refreshableShipmentStatuses.has(shipment.shipmentStatus) &&
            /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(shipment.id) &&
            <button
              className="button button-quiet wo-refresh-shipment"
              type="button"
              disabled={refreshingShipmentId !== null}
              onClick={() => onRefreshShipment(shipment.id)}
              data-testid={`button-refresh-shipment-${shipment.id}`}
            >
              <RefreshCw size={14} className={refreshingShipmentId === shipment.id ? "wo-spin" : ""} />
              {refreshingShipmentId === shipment.id
                ? "Refreshing tracking…"
                : shipment.shopifyTrackingSyncStatus === "failed"
                  ? "Retry tracking and Shopify sync"
                  : "Refresh tracking"}
            </button>}
          {refreshErrorShipmentId === shipment.id && <p className="wo-refresh-error" role="alert">Tracking could not be refreshed. Try again shortly.</p>}
          {shipment.events.length > 0 && <ol className="wo-events">{shipment.events.map((event, index) =>
            <li key={`${event.occurredAt ?? "unknown"}-${index}`}><b>{event.status}</b><span>{event.description}</span><small>{[when(event.occurredAt), event.location].filter((part) => part && part !== "—").join(" · ")}</small></li>
          )}</ol>}
        </div>
      )}</div> : <p className="wo-muted">No shipment or tracking details have been recorded yet.</p>}
    </section>
  </article>;
}

export function AdminWebsiteOrders() {
  const [pageCursors, setPageCursors] = useState<Array<string | undefined>>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [refreshErrorShipmentId, setRefreshErrorShipmentId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const trackingRefresh = useRefreshShopifyAdminWebsiteOrderShipmentTracking();
  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const cursor = pageCursors[pageIndex];
  const params = {
    limit: PAGE_SIZE,
    ...(cursor ? { cursor } : {}),
    ...(appliedSearch ? { search: appliedSearch } : {}),
  };
  const query = useGetShopifyAdminWebsiteOrders(params, {
    query: {
      queryKey: getGetShopifyAdminWebsiteOrdersQueryKey(params),
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  });
  const pageOrders = query.data?.orders ?? [];
  const visibleOrders = pageOrders;

  useEffect(() => {
    setSelectedId(pageOrders[0]?.id ?? null);
  }, [pageOrders]);

  const selectedOrder = visibleOrders.find((order) => order.id === selectedId) ?? visibleOrders[0] ?? null;
  const refreshShipment = (shipmentId: string) => {
    if (!selectedOrder) return;
    setRefreshErrorShipmentId(null);
    trackingRefresh.mutate({
      orderId: selectedOrder.id,
      shipmentId,
    }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: getGetShopifyAdminWebsiteOrdersQueryKey(params),
        });
      },
      onError: () => setRefreshErrorShipmentId(shipmentId),
    });
  };
  const updateSearch = (value: string) => {
    setSearch(value);
    setPageCursors([undefined]);
    setPageIndex(0);
    setSelectedId(null);
  };
  const loadOlder = () => {
    const nextCursor = query.data?.nextCursor;
    if (!nextCursor) return;
    setPageCursors((current) => [...current.slice(0, pageIndex + 1), nextCursor]);
    setPageIndex((current) => current + 1);
  };

  return <AdminLayout title="Website orders" eyebrow="STOREFRONT SALES" action={
    <button className="button button-quiet" onClick={() => void query.refetch()} disabled={query.isFetching} data-testid="button-refresh-orders">
      <RefreshCw size={15} className={query.isFetching ? "wo-spin" : ""} /> Refresh
    </button>
  }>
    <p className="wo-intro">Orders placed through the Chenetha storefront, with customer, payment and shipment details.</p>
    {query.isPending ? <div className="wo-state" role="status">Loading website orders…</div>
      : query.isError ? <div className="wo-state wo-error" role="alert"><p>Website orders could not be loaded. Check the connection and try again.</p><button className="button button-primary" onClick={() => void query.refetch()}>Try again</button></div>
      : pageOrders.length === 0 && !appliedSearch && !search ? <div className="wo-state"><ShoppingBag size={25} /><h2>No website orders yet</h2><p>Paid orders from the storefront will appear here.</p></div>
      : <div className="wo-layout">
        <section className="wo-list-pane" aria-label="Website order list">
          <label className="wo-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search all website orders</span><input value={search} maxLength={200} onChange={(event) => updateSearch(event.target.value)} placeholder="Search all orders by customer, order or AWB" data-testid="input-search-orders" /></label>
          <p className="wo-page-caption">{appliedSearch ? `Search results · Page ${pageIndex + 1} · ` : `Page ${pageIndex + 1} · `}{pageOrders.length} {pageOrders.length === 1 ? "order" : "orders"}</p>
          <div className="wo-order-list">
            {visibleOrders.length
              ? visibleOrders.map((order) => <OrderCard key={order.id} order={order} selected={selectedOrder?.id === order.id} onSelect={() => setSelectedId(order.id)} />)
              : <p className="wo-muted wo-no-results">{appliedSearch ? "No orders match this search. Try a different name, email, phone or AWB." : "No website orders yet."}</p>}
          </div>
          <div className="wo-pagination">
            <button className="button button-quiet" disabled={pageIndex === 0 || query.isFetching} onClick={() => setPageIndex((current) => Math.max(0, current - 1))}>Newer orders</button>
            <button className="button button-quiet" disabled={!query.data?.nextCursor || query.isFetching} onClick={loadOlder}>{appliedSearch ? "More results" : "Older orders"}</button>
          </div>
        </section>
        <section className="wo-detail-pane" aria-live="polite">
          {selectedOrder ? <OrderDetails
            order={selectedOrder}
            onRefreshShipment={refreshShipment}
            refreshingShipmentId={trackingRefresh.isPending ? trackingRefresh.variables?.shipmentId ?? null : null}
            refreshErrorShipmentId={refreshErrorShipmentId}
          /> : <div className="wo-state">{appliedSearch ? "Search for an order to see its details." : "Select an order to see its details."}</div>}
        </section>
      </div>}
  </AdminLayout>;
}
