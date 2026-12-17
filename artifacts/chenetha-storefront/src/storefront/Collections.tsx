import { useEffect, useMemo, useState } from "react";
import { useSearch } from "wouter";
import {
  getSearchShopifyProductsByCustomIdQueryKey,
  useGetCatalogCategories,
  useSearchShopifyProductsByCustomId,
} from "@workspace/api-client-react";
import { Shell, PageHero } from "./_shared";
import { defaultFilters, normalizeRegion, regions } from "./_shared/catalog-filter";
import type { CatalogFilters } from "./_shared/catalog-filter";
import {
  filterShopifyProducts,
  getAvailableShopifyCollections,
  isNewArrival,
  isInPremiumCategory,
  isPremiumProduct,
  ShopifyProductGrid,
  useShopifyCatalog,
} from "./ShopifyCatalog";
import { getCustomerNavigationValues, getMegaMenuFabricOptions, getShopifyClassificationValues, getShopifyFabricValues } from "./shopifyCatalogData";
import { categoryAncestors, categoryPath, getCategoryChildren, getCategoryProductCount, productMatchesCategory } from "./catalogTaxonomy";
import "./ShopifyCatalog.css";

type FilterKey = "fabrics" | "regionalHandlooms" | "weaves" | "productTypes" | "regions" | "colours";
const FILTER_GROUPS: Array<{ key: FilterKey; title: string }> = [
  { key: "fabrics", title: "Fabric" },
  { key: "regionalHandlooms", title: "Regional Handloom" },
  { key: "weaves", title: "Weave / Print" },
  { key: "productTypes", title: "Product Type" },
  { key: "regions", title: "Region of Origin" },
  { key: "colours", title: "Colour" },
];

function unique(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function readFilters(): CatalogFilters {
  const params = new URLSearchParams(window.location.search);
  return {
    ...defaultFilters,
    query: params.get("q") || "",
    fabrics: params.getAll("fabric").length ? params.getAll("fabric") : params.get("fabric") ? [params.get("fabric")!] : [],
    regionalHandlooms: params.getAll("regionalHandloom").length ? params.getAll("regionalHandloom") : params.get("handloom") ? [params.get("handloom")!] : [],
    weaves: params.getAll("weave").length ? params.getAll("weave") : [],
    productTypes: params.getAll("productType").length ? params.getAll("productType") : params.get("productType") ? [params.get("productType")!] : [],
    regions: params.getAll("region").length ? params.getAll("region") : params.get("region") ? [params.get("region")!] : [],
    colours: params.getAll("colour").length ? params.getAll("colour") : params.get("colour") ? [params.get("colour")!] : [],
    minPrice: params.get("minPrice") || "",
    maxPrice: params.get("maxPrice") || "",
    collection: params.get("collection") || "",
    sort: params.get("sort") || defaultFilters.sort,
  };
}

function readPremiumOnly() {
  const params = new URLSearchParams(window.location.search);
  return params.get("premium") === "1" || params.get("edit") === "premium";
}

function readNewArrivalsOnly() {
  const params = new URLSearchParams(window.location.search);
  return params.get("new") === "1" || params.get("edit") === "new";
}

function readPremiumCategory() {
  return new URLSearchParams(window.location.search).get("premiumCategory") || "";
}
function readCategoryIds() {
  return new URLSearchParams(window.location.search).getAll("categoryId");
}

function selectedCount(filters: CatalogFilters) {
  return FILTER_GROUPS.reduce((count, group) => count + filters[group.key].length, 0) +
    Number(Boolean(filters.minPrice || filters.maxPrice)) +
    Number(Boolean(filters.collection));
}

function filterLabel(key: FilterKey, value: string) {
  if (key === "regions") return regions[normalizeRegion(value)] || value;
  return value;
}

export function Collections() {
  const catalog = useShopifyCatalog();
  const categoriesQuery = useGetCatalogCategories();
  const categories = categoriesQuery.data?.categories ?? [];
  const search = useSearch();
  const searchParams = new URLSearchParams(search);
  const legacyEdit = searchParams.get("edit");
  const [applied, setApplied] = useState<CatalogFilters>(readFilters);
  const [draft, setDraft] = useState<CatalogFilters>(readFilters);
  const [categoryIds, setCategoryIds] = useState(readCategoryIds);
  const [draftCategoryIds, setDraftCategoryIds] = useState(readCategoryIds);
  const [premiumOnly, setPremiumOnly] = useState(readPremiumOnly);
  const [premiumCategory, setPremiumCategory] = useState(readPremiumCategory);
  const [newArrivalsOnly, setNewArrivalsOnly] = useState(readNewArrivalsOnly);
  const [customIdSearch, setCustomIdSearch] = useState("");
  const liveProducts = catalog.data?.products || [];
  const normalizedQuery = applied.query.trim();

  useEffect(() => {
    const timeout = window.setTimeout(() => setCustomIdSearch(normalizedQuery), 300);
    return () => window.clearTimeout(timeout);
  }, [normalizedQuery]);

  const customIdLookup = useSearchShopifyProductsByCustomId(
    { customProductId: customIdSearch },
    {
      query: {
        enabled: Boolean(customIdSearch) && customIdSearch === normalizedQuery,
        queryKey: getSearchShopifyProductsByCustomIdQueryKey({ customProductId: customIdSearch }),
        staleTime: 60_000,
      },
    },
  );
  const selectedCategory = categories.find((category) => categoryIds.includes(category.id));
  const selectedCategoryChildren = selectedCategory ? getCategoryChildren(categories, selectedCategory.id) : [];
  const draftSelectedCategoryIds = new Set(draftCategoryIds);
  const availableCollections = getAvailableShopifyCollections(liveProducts);
  const availableCollectionHandles = new Set(availableCollections.map(({ handle }) => handle));
  const newArrivalsCollection = availableCollections.find(({ title }) => title.trim().toLowerCase() === "new arrivals");

  useEffect(() => {
    const params = new URLSearchParams();
    if (applied.query) params.set("q", applied.query);
    for (const [key, values] of [
      ["fabric", applied.fabrics],
      ["regionalHandloom", applied.regionalHandlooms],
      ["weave", applied.weaves],
      ["productType", applied.productTypes],
      ["region", applied.regions],
      ["colour", applied.colours],
    ] as Array<[string, string[]]>) {
      values.forEach((value) => params.append(key, value));
    }
    if (applied.minPrice) params.set("minPrice", applied.minPrice);
    if (applied.maxPrice) params.set("maxPrice", applied.maxPrice);
    if (applied.collection) params.set("collection", applied.collection);
    categoryIds.forEach((id) => params.append("categoryId", id));
    if (premiumOnly) params.set("premium", "1");
    if (premiumCategory) params.set("premiumCategory", premiumCategory);
    if (newArrivalsOnly) params.set("new", "1");
    if (applied.sort !== defaultFilters.sort) params.set("sort", applied.sort);
    const search = params.toString();
    const nextUrl = window.location.pathname + (search ? `?${search}` : "") + window.location.hash;
    if (nextUrl !== window.location.pathname + window.location.search + window.location.hash) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [applied, categoryIds, premiumOnly, premiumCategory, newArrivalsOnly]);

  useEffect(() => {
    const next = readFilters();
    setApplied(next);
    setDraft(next);
    setPremiumOnly(readPremiumOnly());
    setPremiumCategory(readPremiumCategory());
    setNewArrivalsOnly(readNewArrivalsOnly());
    setCategoryIds(readCategoryIds());
    setDraftCategoryIds(readCategoryIds());
  }, [search]);

  const fabricOptions = useMemo(() => {
    const values = getCustomerNavigationValues(getShopifyFabricValues(liveProducts));
    return getMegaMenuFabricOptions(liveProducts).includes("Others") ? unique([...values, "Others"]) : values;
  }, [liveProducts]);
  const options: Record<FilterKey, string[]> = {
    fabrics: fabricOptions,
    regionalHandlooms: getShopifyClassificationValues(liveProducts, "regionalHandloom"),
    weaves: getShopifyClassificationValues(liveProducts, "weave"),
    productTypes: getCustomerNavigationValues(liveProducts.map((product) => product.productType)),
    regions: getShopifyClassificationValues(liveProducts, "region"),
    colours: getShopifyClassificationValues(liveProducts, "colour"),
  };

  const effectiveFilters = {
    ...applied,
    collection: availableCollectionHandles.has(applied.collection) ? applied.collection : "",
  };
  const filteredProducts = useMemo(() => {
    const matchesWithoutSearch = filterShopifyProducts(liveProducts, { ...effectiveFilters, query: "" });
    const customIdProductIds = new Set(
      customIdSearch === normalizedQuery ? customIdLookup.data?.productIds ?? [] : [],
    );
    const textMatches = applied.query
      ? [
          ...filterShopifyProducts(liveProducts, effectiveFilters),
          ...matchesWithoutSearch.filter((product) => customIdProductIds.has(product.id)),
        ]
      : matchesWithoutSearch;
    const query = normalizedQuery.toLocaleLowerCase();
    const matchingCategories = query
      ? categories.filter((category) => [category.name, ...category.legacyValues]
        .some((value) => value.trim().toLocaleLowerCase().includes(query)))
      : [];
    const categorySearchMatches = matchingCategories.length
      ? matchesWithoutSearch.filter((product) => matchingCategories.some((category) => productMatchesCategory(product, category, categories)))
      : [];
    const byId = new Map([...textMatches, ...categorySearchMatches].map((product) => [product.id, product]));
    const matches = [...byId.values()]
      .filter((product) => !categoryIds.length || categoryIds.some((id) => {
        const category = categories.find((candidate) => candidate.id === id);
        return Boolean(category && productMatchesCategory(product, category, categories));
      }));
    return matches
      .filter((product) => !newArrivalsOnly || isNewArrival(product) || Boolean(newArrivalsCollection && product.collections.some(({ handle }) => handle === newArrivalsCollection.handle)))
      .filter((product) => !premiumOnly || isPremiumProduct(product))
      .filter((product) => !premiumCategory || isInPremiumCategory(product, premiumCategory));
  }, [liveProducts, applied, categoryIds, categories, premiumOnly, premiumCategory, newArrivalsOnly, newArrivalsCollection, customIdLookup.data, customIdSearch, normalizedQuery]);
  const categoryOptions = categories.map((category) => ({
    category,
    label: categoryPath(category, categories),
    count: getCategoryProductCount(liveProducts, category, categories),
  }));
  const activeCount = selectedCount(applied) + categoryIds.length + Number(premiumOnly) + Number(Boolean(premiumCategory)) + Number(newArrivalsOnly);

  function toggleDraft(key: FilterKey, value: string) {
    setDraft((current) => {
      const selected = current[key];
      return {
        ...current,
        [key]: selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value],
      };
    });
  }

  function applyFilters() {
    setApplied({ ...draft });
    setCategoryIds([...draftCategoryIds]);
  }

  function clearAll() {
    setDraft({ ...defaultFilters });
    setApplied({ ...defaultFilters });
    setDraftCategoryIds([]);
    setCategoryIds([]);
    setPremiumOnly(false);
    setPremiumCategory("");
    setNewArrivalsOnly(false);
  }

  function removeChip(key: FilterKey, value: string) {
    const update = (current: CatalogFilters) => ({
      ...current,
      [key]: current[key].filter((item) => item !== value),
    });
    setApplied(update);
    setDraft(update);
  }
  function toggleCategory(id: string) {
    setDraftCategoryIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  return <Shell>
    <PageHero
      eyebrow="SHOP THE COLLECTION"
      title={selectedCategory?.name || (premiumOnly || legacyEdit === "premium" ? "Premium Collection" : newArrivalsOnly ? "New Arrivals" : "The Drape Archive")}
      subtitle={selectedCategory?.description || (premiumOnly ? "Explore premium pieces in the selected collection or regional tradition." : premiumOnly || newArrivalsOnly ? "Explore available pieces. Refine by material, tradition, technique and more." : "Loomed Slowly, Sold Honestly")}
    />
    <main className="content wrap">
      {selectedCategory && <nav className="category-breadcrumbs" aria-label="Breadcrumb">
        <a href="/">Home</a><span aria-hidden="true">›</span>
        <span>{selectedCategory.categoryType}</span><span aria-hidden="true">›</span>
        {categoryAncestors(selectedCategory, categories).map((category, index, chain) => <span key={category.id} className="breadcrumb-segment">
          {index < chain.length - 1 ? <><a href={`/Collections?categoryId=${encodeURIComponent(category.id)}`}>{category.name}</a><span aria-hidden="true">›</span></> : <strong aria-current="page">{category.name}</strong>}
        </span>)}
      </nav>}
      {categoryIds.length > 0 && !selectedCategory && <p className="category-unavailable" role="status">This category is not available right now. Choose another category below or clear filters.</p>}
      {selectedCategoryChildren.length > 0 && <section className="catalog-category-subnav" aria-labelledby="catalog-category-subnav-title">
        <div><span className="eyebrow">EXPLORE THE HIERARCHY</span><h2 id="catalog-category-subnav-title">Shop {selectedCategory?.name} by subcategory</h2></div>
        <div className="catalog-category-subnav-grid">
          {selectedCategoryChildren.map((category) => <a key={category.id} href={`/Collections?categoryId=${encodeURIComponent(category.id)}`} className="catalog-category-subnav-card">
            {category.imageUrl ? <img src={category.imageUrl} alt="" loading="lazy"/> : <span className="catalog-category-subnav-pattern" aria-hidden="true"/>}
            <strong>{category.name}</strong><span>{getCategoryProductCount(liveProducts, category, categories)} pieces</span>
          </a>)}
        </div>
      </section>}
      <div className="catalog-controls">
        <label className="catalog-search">
          <span className="sr-only">Search products by name or custom ID</span>
          <input
            data-testid="input-collection-search"
            aria-label="Search products by name or custom ID"
            type="search"
            placeholder="Search products or custom ID…"
            value={applied.query}
            onChange={(event) => {
              const query = event.target.value;
              setApplied((current) => ({ ...current, query }));
              setDraft((current) => ({ ...current, query }));
            }}
          />
        </label>
        <details className="filter-sort-drawer">
          <summary data-testid="button-filter-sort">
            Filter &amp; Sort{activeCount > 0 && <span className="filter-count">{activeCount}</span>}
          </summary>
          <div className="filter-sort-panel">
            <div className="filter-sort-heading">
              <div><span className="eyebrow">Refine the collection</span><h2>Filter &amp; Sort</h2></div>
              <label>Sort by
                <select
                  data-testid="select-collection-sort"
                  value={draft.sort}
                  onChange={(event) => setDraft((current) => ({ ...current, sort: event.target.value }))}
                >
                  <option>Featured</option>
                  <option>Price: Low to High</option>
                  <option>Price: High to Low</option>
                  <option>Newest</option>
                </select>
              </label>
            </div>
            {FILTER_GROUPS.map(({ key, title }) => options[key].length > 0 && (
              <details key={key} className={`filter-section${key === "fabrics" ? " is-primary" : ""}`} open={false}>
                <summary>{title}<span>{draft[key].length > 0 ? `${draft[key].length} selected` : ""}</span></summary>
                <div className="filter-options">
                  {options[key].map((value) => (
                    <label key={value} className="filter-option">
                      <input
                        type="checkbox"
                        checked={draft[key].includes(value)}
                        onChange={() => toggleDraft(key, value)}
                        aria-label={`Filter by ${title.toLowerCase()}: ${value}`}
                      />
                      <span>{value}</span>
                    </label>
                  ))}
                </div>
              </details>
            ))}
            {categoryOptions.length > 0 && <details className="filter-section" open={categoryIds.length > 0}>
              <summary>Categories<span>{draftCategoryIds.length ? `${draftCategoryIds.length} selected` : ""}</span></summary>
              <div className="filter-options">
                {categoryOptions.map(({ category, label, count }) => <label key={category.id} className="filter-option">
                  <input type="checkbox" checked={draftSelectedCategoryIds.has(category.id)} onChange={() => toggleCategory(category.id)} aria-label={`Filter by category ${label}`}/>
                  <span>{label}<small className="category-filter-count">{count}</small></span>
                </label>)}
              </div>
            </details>}
            <details className="filter-section" open={false}>
              <summary>Price Range</summary>
              <div className="filter-price-range">
                <label>Minimum price<input type="number" min="0" value={draft.minPrice} onChange={(event) => setDraft((current) => ({ ...current, minPrice: event.target.value }))}/></label>
                <label>Maximum price<input type="number" min="0" value={draft.maxPrice} onChange={(event) => setDraft((current) => ({ ...current, maxPrice: event.target.value }))}/></label>
              </div>
            </details>
            {availableCollections.length > 0 && (
              <details className="filter-section" open={false}>
                <summary>Collection</summary>
                <label className="filter-collection">Collection
                  <select
                    aria-label="Filter by collection"
                    value={draft.collection}
                    onChange={(event) => setDraft((current) => ({ ...current, collection: event.target.value }))}
                  >
                    <option value="">All collections</option>
                    {availableCollections.map(({ handle, title }) => <option key={handle} value={handle}>{title}</option>)}
                  </select>
                </label>
              </details>
            )}
            <div className="filter-actions">
              <button type="button" className="btn outline" onClick={clearAll}>Clear All</button>
              <button type="button" className="btn" onClick={applyFilters}>Apply Filters</button>
            </div>
          </div>
        </details>
      </div>
      <div className="active-filters" aria-live="polite">
        <strong>{catalog.isLoading && !catalog.data ? "Loading products…" : `${filteredProducts.length} published ${filteredProducts.length === 1 ? "product" : "products"}`}</strong>
        {FILTER_GROUPS.flatMap(({ key, title }) => applied[key].map((value) => (
          <button type="button" className="filter-chip" key={`${key}:${value}`} onClick={() => removeChip(key, value)} aria-label={`Remove ${title} filter ${value}`}>
            {title}: {filterLabel(key, value)} <span aria-hidden="true">×</span>
          </button>
        )))}
        {categoryIds.map((id) => {
          const category = categories.find((item) => item.id === id);
          if (!category) return null;
          return <button type="button" className="filter-chip" key={`category:${id}`} onClick={() => {
            setCategoryIds((current) => current.filter((item) => item !== id));
            setDraftCategoryIds((current) => current.filter((item) => item !== id));
          }}>Category: {categoryPath(category, categories)} <span aria-hidden="true">×</span></button>;
        })}
        {(applied.minPrice || applied.maxPrice) && (
          <button type="button" className="filter-chip" onClick={() => {
            setApplied((current) => ({ ...current, minPrice: "", maxPrice: "" }));
            setDraft((current) => ({ ...current, minPrice: "", maxPrice: "" }));
          }}>
            Price: {applied.minPrice || "0"} – {applied.maxPrice || "Any"} <span aria-hidden="true">×</span>
          </button>
        )}
        {applied.collection && availableCollectionHandles.has(applied.collection) && (
          <button type="button" className="filter-chip" onClick={() => {
            setApplied((current) => ({ ...current, collection: "" }));
            setDraft((current) => ({ ...current, collection: "" }));
          }}>
            Collection: {availableCollections.find(({ handle }) => handle === applied.collection)?.title} <span aria-hidden="true">×</span>
          </button>
        )}
        {premiumOnly && <button type="button" className="filter-chip" onClick={() => setPremiumOnly(false)}>
          Premium pieces only <span aria-hidden="true">×</span>
        </button>}
        {premiumCategory && <button type="button" className="filter-chip" onClick={() => setPremiumCategory("")}>
          Premium category: {premiumCategory} <span aria-hidden="true">×</span>
        </button>}
        {applied.query && <button type="button" className="filter-chip" onClick={() => {
          setApplied((current) => ({ ...current, query: "" }));
          setDraft((current) => ({ ...current, query: "" }));
        }}>Search: {applied.query} <span aria-hidden="true">×</span></button>}
      </div>
      {catalog.isLoading && !catalog.data
        ? <p role="status" className="shopify-catalog-status">Loading the collection…</p>
        : catalog.isError && !catalog.data
          ? <div className="empty"><span className="eyebrow">Product list unavailable</span><h2 style={{ marginTop: 15 }}>We couldn’t load the products just now.</h2><p>Your store data has not been replaced with sample products. Try again in a moment.</p><button className="btn" onClick={() => void catalog.refetch()}>Try again</button></div>
          : liveProducts.length
            ? filteredProducts.length
              ? <ShopifyProductGrid products={filteredProducts}/>
              : customIdSearch === normalizedQuery && customIdLookup.isFetching
                ? <p role="status" className="shopify-catalog-status">Checking for a matching product ID…</p>
                : customIdSearch === normalizedQuery && customIdLookup.isError
                  ? <div className="empty"><span className="eyebrow">Product ID search unavailable</span><h2 style={{ marginTop: 15 }}>We couldn’t check that ID just now.</h2><p>Your product list is still available. Try searching again in a moment.</p><button className="btn" data-testid="button-retry-custom-id-search" onClick={() => void customIdLookup.refetch()}>Try again</button></div>
                  : <div className="empty"><span className="eyebrow">No matching products</span><h2 style={{ marginTop: 15 }}>No published products match these filters.</h2><p>{applied.query ? "Only products published to the website appear here. Check the product’s Publish to website setting or try another search." : "Change or clear the filters to see other products."}</p><button className="btn" onClick={clearAll}>Clear All</button></div>
            : <div className="empty"><span className="eyebrow">Our collection</span><h2 style={{ marginTop: 15 }}>No published products are available yet.</h2><p>Published products will appear here when available.</p></div>}
      {catalog.isError && catalog.data && <p role="status" className="shopify-catalog-status">Showing the last successfully loaded product list; the latest refresh failed.</p>}
    </main>
  </Shell>;
}
