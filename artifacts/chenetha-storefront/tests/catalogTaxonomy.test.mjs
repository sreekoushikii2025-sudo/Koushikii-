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

test("independent classification groups keep their own roots and product matches", () => {
  const mixed = [
    ...categories,
    { ...categories[0], id: "regional", name: "Narayanpet", slug: "narayanpet", productField: "regionalHandloom", categoryType: "Regional Handlooms", parentId: null, legacyValues: ["Narayanpet"] },
    { ...categories[0], id: "weave", name: "Ikat", slug: "ikat", productField: "craftTechnique", categoryType: "Weave / Print", parentId: null, legacyValues: ["Ikat"] },
    { ...categories[0], id: "edit-root", name: "Koushikii’s Edit", slug: "koushikiis-edit", productField: "koushikiiEdit", categoryType: "Koushikii’s Edit", parentId: null, legacyValues: ["Koushikii’s Edit"] },
    { ...categories[0], id: "edit-festive", name: "Festive", slug: "festive", productField: "koushikiiEdit", categoryType: "Koushikii’s Edit", parentId: "edit-root", legacyValues: ["Festive"] },
  ];
  const classified = {
    id: "classified",
    attributes: { fabric: "Handloom cotton", regionalHandloom: "Narayanpet", craftTechnique: "Ikat", koushikiiEdit: "Festive" },
  };

  assert.deepEqual(getCategoryRoots(mixed, "fabric").map(({ id }) => id), ["fabric"]);
  assert.deepEqual(getCategoryRoots(mixed, "regionalHandloom").map(({ id }) => id), ["regional"]);
  assert.deepEqual(getCategoryRoots(mixed, "craftTechnique").map(({ id }) => id), ["weave"]);
  assert.deepEqual(getCategoryRoots(mixed, "koushikiiEdit").map(({ id }) => id), ["edit-root"]);
  assert.equal(productMatchesCategory(classified, mixed[0], mixed), true);
  assert.equal(productMatchesCategory(classified, mixed[4], mixed), true);
  assert.equal(productMatchesCategory(classified, mixed[5], mixed), true);
  assert.equal(productMatchesCategory(classified, mixed[6], mixed), true);
  assert.equal(productMatchesCategory(classified, mixed[7], mixed), true);
});
