import test from "node:test";
import assert from "node:assert/strict";
import { paginateProducts } from "../src/admin/productPagination.ts";

test("paginates products and returns the visible range", () => {
  const products = Array.from({ length: 23 }, (_, index) => `product-${index + 1}`);
  const result = paginateProducts(products, 2);

  assert.equal(result.page, 2);
  assert.equal(result.pageCount, 3);
  assert.equal(result.firstItem, 11);
  assert.equal(result.lastItem, 20);
  assert.deepEqual(result.items, products.slice(10, 20));
});

test("clamps the current page after filtering reduces the result count", () => {
  const result = paginateProducts(["one", "two", "three"], 4, 2);

  assert.equal(result.page, 2);
  assert.equal(result.pageCount, 2);
  assert.equal(result.firstItem, 3);
  assert.equal(result.lastItem, 3);
  assert.deepEqual(result.items, ["three"]);
});

test("keeps empty lists on one empty page", () => {
  const result = paginateProducts([], 5);

  assert.equal(result.page, 1);
  assert.equal(result.pageCount, 1);
  assert.equal(result.firstItem, 0);
  assert.equal(result.lastItem, 0);
  assert.deepEqual(result.items, []);
});
