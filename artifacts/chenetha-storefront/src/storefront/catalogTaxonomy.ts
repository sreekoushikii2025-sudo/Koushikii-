import type { CatalogCategory, ShopifyProduct } from "@workspace/api-client-react";
import { parseClassificationValues } from "./shopifyCatalogData.ts";

function getRawProductFieldValues(product: ShopifyProduct, field: CatalogCategory["productField"]) {
  const key = field === "fabric" ? "fabric" : field === "regionalHandloom" ? "regionalHandloom" : "craftTechnique";
  return parseClassificationValues(product.attributes?.[key]);
}

export function categoryDescendantIds(categoryId: string, categories: CatalogCategory[]) {
  const ids = new Set([categoryId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.parentId && ids.has(category.parentId) && !ids.has(category.id)) {
        ids.add(category.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function categoryPath(category: CatalogCategory, categories: CatalogCategory[]) {
  return categoryAncestors(category, categories).map((entry) => entry.name).join(" / ");
}

export function categoryAncestors(category: CatalogCategory, categories: CatalogCategory[]) {
  const byId = new Map(categories.map((entry) => [entry.id, entry]));
  const parts = [category];
  let parentId = category.parentId;
  const seen = new Set([category.id]);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    parts.unshift(parent);
    parentId = parent.parentId;
  }
  return parts;
}

export function productMatchesCategory(product: ShopifyProduct, category: CatalogCategory, categories: CatalogCategory[]) {
  const matchingIds = categoryDescendantIds(category.id, categories);
  const names = new Set(
    categories.filter((candidate) => matchingIds.has(candidate.id))
      .flatMap((candidate) => [candidate.name, ...candidate.legacyValues])
      .map((value) => value.trim().toLocaleLowerCase()),
  );
  return getRawProductFieldValues(product, category.productField)
    .some((value) => names.has(value.trim().toLocaleLowerCase()));
}

export function productsInCategory(products: ShopifyProduct[], category: CatalogCategory, categories: CatalogCategory[]) {
  return products.filter((product) => productMatchesCategory(product, category, categories));
}

export function getCategoryProductCount(products: ShopifyProduct[], category: CatalogCategory, categories: CatalogCategory[]) {
  return productsInCategory(products, category, categories).length;
}

export function categoryHref(category: CatalogCategory) {
  return `/Collections?categoryId=${encodeURIComponent(category.id)}`;
}

export function getCategoryRoots(categories: CatalogCategory[], productField: CatalogCategory["productField"]) {
  return categories.filter((category) => category.productField === productField && category.parentId === null && category.active && category.visible)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
}

export function getCategoryChildren(categories: CatalogCategory[], parentId: string) {
  return categories.filter((category) => category.parentId === parentId && category.active && category.visible)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
}

export function splitMenuItemsIntoColumns<T>(items: T[], columnCount = 2) {
  if (!Number.isInteger(columnCount) || columnCount < 1) {
    throw new RangeError("Menu column count must be a positive integer.");
  }
  if (items.length === 0) return [];

  const itemsPerColumn = Math.ceil(items.length / columnCount);
  return Array.from(
    { length: Math.ceil(items.length / itemsPerColumn) },
    (_, index) => items.slice(index * itemsPerColumn, (index + 1) * itemsPerColumn),
  );
}
