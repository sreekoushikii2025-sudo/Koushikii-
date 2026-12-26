import { createHash } from "node:crypto";

export type MetaPurchaseEventData = {
  eventId: string;
  value: string;
  currencyCode: string;
  contentIds: string[];
  contents: Array<{ id: string; quantity: number; itemPrice: number }>;
};

type MetaUserData = {
  em?: string[];
  ph?: string[];
  client_ip_address?: string;
  client_user_agent?: string;
  fbp?: string;
  fbc?: string;
};

type MetaServerEvent = {
  event_name: "Purchase";
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url: string;
  user_data: MetaUserData;
  custom_data: {
    currency: string;
    value: number;
    content_ids: string[];
    content_type: "product";
    contents: Array<{ id: string; quantity: number; item_price: number }>;
    num_items: number;
  };
};

type CheckoutTrackingSnapshot = {
  email?: string;
  phone?: string;
  marketingConsent?: boolean;
  metaTracking?: {
    clientIpAddress?: string;
    clientUserAgent?: string;
    fbp?: string;
    fbc?: string;
  };
};

export function metaPurchaseEventId(orderId: string): string {
  return `purchase_${orderId}`;
}

export function createMetaPurchaseEventData(input: {
  orderId: string;
  value: string;
  currencyCode: string;
  lines: Array<{
    productId: string;
    quantity: number;
    totalAmount: string;
  }>;
}): MetaPurchaseEventData {
  const contents = input.lines.map((line) => {
    const lineTotal = Number(line.totalAmount);
    if (!line.productId || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
        !Number.isFinite(lineTotal) || lineTotal < 0) {
      throw new Error("Verified order contents are incomplete.");
    }
    return {
      id: line.productId,
      quantity: line.quantity,
      itemPrice: Math.round((lineTotal / line.quantity) * 100) / 100,
    };
  });
  const value = Number(input.value);
  if (!contents.length || !Number.isFinite(value) || value < 0 ||
      !/^[A-Z]{3}$/.test(input.currencyCode)) {
    throw new Error("Verified order totals are invalid.");
  }
  return {
    eventId: metaPurchaseEventId(input.orderId),
    value: value.toFixed(2),
    currencyCode: input.currencyCode,
    contentIds: [...new Set(contents.map((item) => item.id))],
    contents,
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashedEmail(email: string | undefined): string[] | undefined {
  const normalized = email?.trim().toLowerCase();
  return normalized ? [sha256(normalized)] : undefined;
}

function hashedPhone(phone: string | undefined): string[] | undefined {
  const normalized = phone?.replace(/\D/g, "");
  return normalized ? [sha256(normalized)] : undefined;
}

export function buildMetaPurchaseServerEvent(input: {
  event: MetaPurchaseEventData;
  snapshot: CheckoutTrackingSnapshot;
  eventTime: Date;
}): MetaServerEvent {
  if (input.snapshot.marketingConsent !== true) {
    throw new Error("Meta marketing consent was not granted.");
  }

  const tracking = input.snapshot.metaTracking ?? {};
  const userData: MetaUserData = {};
  const email = hashedEmail(input.snapshot.email);
  const phone = hashedPhone(input.snapshot.phone);
  if (email) userData.em = email;
  if (phone) userData.ph = phone;
  if (tracking.clientIpAddress) userData.client_ip_address = tracking.clientIpAddress;
  if (tracking.clientUserAgent) userData.client_user_agent = tracking.clientUserAgent.slice(0, 512);
  if (tracking.fbp) userData.fbp = tracking.fbp;
  if (tracking.fbc) userData.fbc = tracking.fbc;

  return {
    event_name: "Purchase",
    event_time: Math.floor(input.eventTime.getTime() / 1000),
    event_id: input.event.eventId,
    action_source: "website",
    event_source_url: "https://koushikii.com/Confirmation",
    user_data: userData,
    custom_data: {
      currency: input.event.currencyCode,
      value: Number(input.event.value),
      content_ids: input.event.contentIds,
      content_type: "product",
      contents: input.event.contents.map((item) => ({
        id: item.id,
        quantity: item.quantity,
        item_price: item.itemPrice,
      })),
      num_items: input.event.contents.reduce((sum, item) => sum + item.quantity, 0),
    },
  };
}

export async function sendMetaPurchaseEvent(event: MetaServerEvent): Promise<void> {
  const pixelId = process.env.META_PIXEL_ID?.trim() ?? "";
  const accessToken = process.env.META_CONVERSIONS_API_ACCESS_TOKEN?.trim() ?? "";
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  if (!/^\d{5,20}$/.test(pixelId) || !accessToken || !/^v\d+\.\d+$/.test(version)) {
    throw new Error("Meta Conversions API configuration is incomplete.");
  }

  const body = {
    data: [event],
    ...(process.env.META_TEST_EVENT_CODE?.trim()
      ? { test_event_code: process.env.META_TEST_EVENT_CODE.trim() }
      : {}),
  };
  const url = new URL(`https://graph.facebook.com/${version}/${pixelId}/events`);
  url.searchParams.set("access_token", accessToken);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error(`Meta Conversions API returned HTTP ${response.status}.`);
  }
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" ||
      !("events_received" in result) || result.events_received !== 1) {
    throw new Error("Meta Conversions API did not confirm the purchase event.");
  }
}
