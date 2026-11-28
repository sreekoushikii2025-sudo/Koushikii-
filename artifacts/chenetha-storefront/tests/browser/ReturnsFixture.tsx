import type { ShopifyOrderDetails } from "@workspace/api-client-react";
import { Shell } from "../../src/storefront/_shared";
import { OrderReturns } from "../../src/storefront/OrderReturns";
import { ShopperReturnsSection } from "../../src/storefront/Orders";

const order: ShopifyOrderDetails = {
  orderRef: "fixture-return-order", name: "#1001", createdAt: "2026-11-25T12:00:00Z",
  processedAt: null, financialStatus: "PAID", fulfillmentStatus: "FULFILLED",
  totalAmount: "1000", currencyCode: "INR", fulfillments: [],
  lineItems: [{
    id: "fixture-line", title: "Handwoven saree", variantTitle: null, sku: "TEST",
    quantity: 3, unitPrice: "1000", totalPrice: "3000", currencyCode: "INR", image: null,
  }],
};

export function ReturnsFixture() {
  return <Shell>
    <main className="wrap content">
      <OrderReturns order={order} enabled delivered />
    </main>
    <ShopperReturnsSection enabled />
  </Shell>;
}
