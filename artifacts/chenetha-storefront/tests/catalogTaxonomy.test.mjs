import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryAncestors,
  categoryDescendantIds,
  categoryPath,
  getCategoryChildren,
  getCategoryProductCount,
  getCategoryRoots,
  productMatchesCategory,
  splitMenuItemsIntoColumns,
} from "../src/storefront/catalogTaxonomy.ts";

const categories = [
  { id: "fabric", name: "Cotton", slug: "cotton", categoryType: "Fabric", productField: "fabric", parentId: null, description: null, imageUrl: null, displayOrder: 0, visible: true, active: true, legacyValues: ["Cotton"], archivedAt: null },
  { id: "handloom", name: "Handloom cotton", slug: "handloom-cotton", categoryType: "Fabric", productField: "fabric", parentId: "fabric", description: null, imageUrl: null, displayOrder: 0, visible: true, active: true, legacyValues: ["Handloom cotton", "Handloom Cotton"], archivedAt: null },
  { id: "narayanpet", name: "Narayanpet", slug: "narayanpet", categoryType: "Fabric", productField: "fabric", parentId: "handloom", description: null, imageUrl: null, displayOrder: 0, visible: true, active: true, legacyValues: ["Narayanpet cotton"], archivedAt: null },
  { id: "hidden", name: "Hidden fabric", slug: "hidden", categoryType: "Fabric", productField: "fabric", parentId: null, description: null, imageUrl: null, displayOrder: 0, visible: false, active: true, legacyValues: [], archivedAt: null },
];

const product = (id, fabric) => ({
  id,
  attributes: { fabric, regionalHandloom: null, craftTechnique: null },
});

test("category helpers build ancestor paths and nested descendant sets", () => {
  assert.equal(categoryPath(categories[2], categories), "Cotton / Handloom cotton / Narayanpet");
  assert.deepEqual(categoryAncestors(categories[2], categories).map(({ id }) => id), ["fabric", "handloom", "narayanpet"]);
  assert.deepEqual([...categoryDescendantIds("fabric", categories)].sort(), ["fabric", "handloom", "narayanpet"]);
});

test("parent categories include product assignments made to nested or legacy values", () => {
  const products = [
    product("one", "Cotton"),
    product("two", "Handloom Cotton"),
    product("three", "Narayanpet cotton"),
    product("other", "Silk"),
  ];
  assert.equal(getCategoryProductCount(products, categories[0], categories), 3);
  assert.equal(productMatchesCategory(products[2], categories[0], categories), true);
  assert.equal(productMatchesCategory(products[3], categories[0], categories), false);
});

test("visible navigation roots and direct children are sorted from managed data", () => {
  assert.deepEqual(getCategoryRoots(categories, "fabric").map(({ id }) => id), ["fabric"]);
  assert.deepEqual(getCategoryChildren(categories, "fabric").map(({ id }) => id), ["handloom"]);
});

test("mega-menu columns preserve display order from top to bottom", () => {
  const items = ["Cotton", "Silk", "Linen", "Cotton-Silk", "Other blends"];
  const columns = splitMenuItemsIntoColumns(items);

  assert.deepEqual(columns, [
    ["Cotton", "Silk", "Linen"],
    ["Cotton-Silk", "Other blends"],
  ]);
  assert.deepEqual(columns.flat(), items);
  assert.deepEqual(splitMenuItemsIntoColumns([]), []);
});
