const LIVE_SHOPIFY_STORE = "gtnbsw-x3.myshopify.com";
const SHOPIFY_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

function normalizeShopifyDomain(value: string | undefined): string | undefined {
  const domain = value?.trim().toLowerCase();
  return domain && SHOPIFY_DOMAIN_PATTERN.test(domain) ? domain : undefined;
}

function isSandboxDevelopmentPreview(): boolean {
  return process.env.NODE_ENV === "development" &&
    process.env.SHOPIFY_DEV_STORE_PREVIEW === "true" &&
    process.env.CASHFREE_ENVIRONMENT?.trim().toLowerCase() === "sandbox" &&
    process.env.CHECKOUT_LIVE_ENABLED === "false" &&
    (process.env.SHOPIFY_CONNECTION_MODE?.trim() || "replit") === "replit";
}

export function isAllowedShopifyCheckoutStore(
  shopDomain: string | undefined,
  storefrontDomain?: string,
): boolean {
  const normalizedShopDomain = normalizeShopifyDomain(shopDomain);
  const normalizedStorefrontDomain = storefrontDomain === undefined
    ? undefined
    : normalizeShopifyDomain(storefrontDomain);

  if (!normalizedShopDomain ||
      (storefrontDomain !== undefined && !normalizedStorefrontDomain)) {
    return false;
  }

  if (isSandboxDevelopmentPreview()) {
    return normalizedShopDomain !== LIVE_SHOPIFY_STORE &&
      (normalizedStorefrontDomain === undefined ||
        normalizedShopDomain === normalizedStorefrontDomain);
  }

  return normalizedShopDomain === LIVE_SHOPIFY_STORE &&
    (normalizedStorefrontDomain === undefined ||
      normalizedStorefrontDomain === LIVE_SHOPIFY_STORE);
}
