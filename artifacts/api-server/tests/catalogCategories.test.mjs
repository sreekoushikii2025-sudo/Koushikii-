import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const compiled = await build({
  stdin: {
    contents: `
      import categoriesRouter from "./src/routes/catalogCategories.ts";
      import { store } from "@workspace/db";
      export { categoriesRouter, store };
    `,
    resolveDir: new URL("../", import.meta.url).pathname,
    sourcefile: "catalog-categories-harness.ts",
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["express"],
  plugins: [{
    name: "catalog-category-route-boundaries",
    setup(builder) {
      builder.onResolve({ filter: /^@workspace\/api-zod$/ }, () => ({ path: "api-zod", namespace: "test" }));
      builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "test" }));
      builder.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "drizzle", namespace: "test" }));
      builder.onResolve({ filter: /merchantAdminAuth$/ }, () => ({ path: "auth", namespace: "test" }));
      builder.onResolve({ filter: /shopifyAdminClient$/ }, () => ({ path: "shopify-admin", namespace: "test" }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({
        contents: {
          "api-zod": `
            const pass = { parse: (value) => value, safeParse: (value) => ({ success: true, data: value }) };
            export const CreateCatalogCategoryBody = pass;
            export const CreateCatalogCategoryResponse = pass;
            export const DeleteCatalogCategoryResponse = pass;
            export const GetAdminCatalogCategoriesResponse = pass;
            export const GetCatalogCategoriesResponse = pass;
            export const ImportCatalogCategoriesResponse = pass;
            export const UpdateCatalogCategoryBody = pass;
            export const UpdateCatalogCategoryResponse = pass;
          `,
          db: `
            let state = { categories: [], shopifyProducts: [], shopifyQueries: [], nextId: 0 };
            const store = {
              get rows() { return structuredClone(state.categories); },
              get state() { return state; },
              reset(categories, shopifyProducts = []) {
                state = {
                  categories: structuredClone(categories),
                  shopifyProducts: structuredClone(shopifyProducts),
                  shopifyQueries: [],
                  nextId: 0,
                };
                globalThis.__catalogCategoryRouteTest = state;
              },
            };
            const catalogCategoriesTable = Object.fromEntries([
              "id", "name", "slug", "categoryType", "productField", "parentId",
              "description", "imageUrl", "displayOrder", "visible", "active",
              "legacyValues", "archivedAt", "createdAt", "updatedAt"
            ].map((name) => [name, { name }]));
            function matches(row, condition) {
              if (!condition) return true;
              if (condition.op === "and" || condition.type === "and") {
                return condition.conditions.every((entry) => matches(row, entry));
              }
              if (condition.op === "eq" || condition.type === "eq") {
                return row[condition.key ?? condition.column] === condition.value;
              }
              if (condition.op === "isNull" || condition.type === "isNull") {
                return row[condition.key ?? condition.column] == null;
              }
              return true;
            }
            function applyUpdate(condition, patch) {
              const changed = [];
              state.categories = state.categories.map((row) => {
                if (!matches(row, condition)) return row;
                const updated = { ...row, ...patch };
                changed.push(updated);
                return updated;
              });
              return changed;
            }
            const db = {
              select() {
                let condition;
                const query = {
                  from() { return query; },
                  where(value) { condition = value; return query; },
                  orderBy: async (...orders) => {
                    const result = state.categories.filter((row) => matches(row, condition));
                    result.sort((left, right) => {
                      for (const order of orders) {
                        const key = order.column ?? order.name;
                        const compared = String(left[key] ?? "").localeCompare(String(right[key] ?? ""), undefined, { numeric: true });
                        if (compared) return compared;
                      }
                      return 0;
                    });
                    return result;
                  },
                  limit: async (count) => state.categories.filter((row) => matches(row, condition)).slice(0, count),
                };
                return query;
              },
              update() {
                let condition;
                let patch;
                let updated;
                const apply = () => updated ??= applyUpdate(condition, patch);
                const query = {
                  set(value) { patch = value; return query; },
                  where(value) { condition = value; return query; },
                  returning: async () => apply(),
                  then(resolve, reject) { return Promise.resolve(apply()).then(resolve, reject); },
                };
                return query;
              },
              insert() {
                let values;
                const query = {
                  values(value) { values = value; return query; },
                  onConflictDoNothing() { return query; },
                  returning: async () => {
                    const created = {
                      id: "created-" + (++state.nextId),
                      createdAt: new Date("2026-01-01T00:00:00.000Z"),
                      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
                      ...values,
                    };
                    state.categories.push(created);
                    return [created];
                  },
                };
                return query;
              },
            };
            export { db, store, catalogCategoriesTable };
          `,
          drizzle: `
            export const and = (...conditions) => ({ op: "and", conditions });
            export const asc = (column) => ({ column: column.name });
            export const eq = (column, value) => ({ op: "eq", key: column.name, value });
            export const isNull = (column) => ({ op: "isNull", key: column.name });
            export const sql = Object.assign((strings, ...values) => ({ strings, values }), {
              join: (values, separator) => ({ values, separator }),
              raw: (value) => value,
            });
          `,
          auth: `export const requireMerchantAdmin = (req, res, next) => req.get("x-test-admin") === "yes" ? next() : res.status(403).json({ error: "Forbidden" });`,
          "shopify-admin": `
            export const shopifyAdminRequest = async (query, variables) => {
              const state = globalThis.__catalogCategoryRouteTest;
              state.shopifyQueries.push({ query, variables });
              return {
                products: {
                  nodes: structuredClone(state.shopifyProducts),
                  pageInfo: { hasNextPage: false, endCursor: null }
                }
              };
            };
          `,
        }[path],
      }));
    },
  }],
});

const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  createRequire(import.meta.url),
  module,
  module.exports,
);
const { categoriesRouter, store } = module.exports;

const categoryId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";
const targetParentId = "33333333-3333-4333-8333-333333333333";
const otherFieldParentId = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-01-01T00:00:00.000Z");

function category(id, name, parentOrOverrides = null, extraOverrides = {}) {
  const objectOverrides = parentOrOverrides && typeof parentOrOverrides === "object" ? parentOrOverrides : extraOverrides;
  const parentId = typeof parentOrOverrides === "string" ? parentOrOverrides : objectOverrides.parentId ?? null;
  return {
    id,
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    categoryType: "Fabric",
    productField: "fabric",
    parentId,
    description: null,
    imageUrl: null,
    displayOrder: 0,
    visible: true,
    active: true,
    legacyValues: [name],
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...objectOverrides,
  };
}

async function startServer(t) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.log = { error() {} }; next(); });
  app.use("/api", categoriesRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return `http://127.0.0.1:${server.address().port}/api`;
}

async function updateCategory(base, body) {
  return fetch(`${base}/shopify/admin/categories/${categoryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "x-test-admin": "yes" },
    body: JSON.stringify(body),
  });
}

test("Koushikii’s Edit root and subclasses use their own Shopify product field", async (t) => {
  store.reset([]);
  const base = await startServer(t);
  const headers = { "content-type": "application/json", "x-test-admin": "yes" };
  const createCategory = (body) => fetch(`${base}/shopify/admin/categories`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const rootResponse = await createCategory({
    name: "Koushikii’s Edit",
    slug: "koushikiis-edit",
    categoryType: "Koushikii’s Edit",
    productField: "koushikiiEdit",
    parentId: null,
    description: null,
    imageUrl: null,
    displayOrder: 0,
    visible: true,
    active: true,
  });
  assert.equal(rootResponse.status, 201, await rootResponse.clone().text());
  const root = (await rootResponse.json()).category;
  assert.equal(root.categoryType, "Koushikii’s Edit");
  assert.equal(root.productField, "koushikiiEdit");

  const childResponse = await createCategory({
    name: "Festive",
    slug: "festive",
    categoryType: "ignored for child",
    productField: "fabric",
    parentId: root.id,
    description: null,
    imageUrl: null,
    displayOrder: 0,
    visible: true,
    active: true,
  });
  assert.equal(childResponse.status, 201, await childResponse.clone().text());
  const child = (await childResponse.json()).category;
  assert.equal(child.parentId, root.id);
  assert.equal(child.categoryType, "Koushikii’s Edit");
  assert.equal(child.productField, "koushikiiEdit");
});

test("renaming to a name already owned by the same product field is rejected without changing categories", async (t) => {
  const initial = [
    category(categoryId, "Cotton"),
    category(ownerId, "Pure cotton"),
  ];
  store.reset(initial);
  const base = await startServer(t);

  const response = await updateCategory(base, { name: " pure   cotton " });

  assert.equal(response.status, 409);
  const result = await response.json();
  assert.match(result.error, /already used by "Pure cotton".*no changes were saved/i);
  assert.deepEqual(store.rows, initial);
});

test("renaming to another category's legacy Shopify value is rejected without changing category values", async (t) => {
  const initial = [
    category(categoryId, "Cotton"),
    category(ownerId, "Handloom cotton", { legacyValues: ["Handloom cotton", "Old handloom cotton"] }),
  ];
  store.reset(initial);
  const base = await startServer(t);

  const response = await updateCategory(base, { name: "Old handloom cotton" });

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /already used by "Handloom cotton".*no changes were saved/i);
  assert.deepEqual(store.rows, initial);
});

test("moving into a field where its value is already owned is rejected without changing its parent or field", async (t) => {
  const initial = [
    category(categoryId, "Cotton", { parentId: targetParentId }),
    category(targetParentId, "Natural fabrics"),
    category(otherFieldParentId, "Traditional weaves", {
      categoryType: "Weave / Print",
      productField: "craftTechnique",
    }),
    category(ownerId, "Old cotton value", {
      categoryType: "Weave / Print",
      productField: "craftTechnique",
      parentId: otherFieldParentId,
      legacyValues: ["Old cotton value", "Cotton"],
    }),
  ];
  store.reset(initial);
  const base = await startServer(t);

  const response = await updateCategory(base, { parentId: otherFieldParentId });

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /"Cotton" is already used by "Old cotton value".*no changes were saved/i);
  assert.deepEqual(store.rows, initial);
});

test("a move to a different product field without a value conflict is still rejected without changes", async (t) => {
  const initial = [
    category(categoryId, "Cotton", { parentId: targetParentId }),
    category(targetParentId, "Natural fabrics"),
    category(otherFieldParentId, "Traditional weaves", {
      categoryType: "Weave / Print",
      productField: "craftTechnique",
    }),
  ];
  store.reset(initial);
  const base = await startServer(t);

  const response = await updateCategory(base, { parentId: otherFieldParentId });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /cannot move between Shopify product fields.*no changes were saved/i);
  assert.deepEqual(store.rows, initial);
});

test("a non-conflicting move within the same product field is saved", async (t) => {
  const initial = [
    category(categoryId, "Cotton"),
    category(targetParentId, "Natural fabrics"),
  ];
  store.reset(initial);
  const base = await startServer(t);

  const response = await updateCategory(base, { parentId: targetParentId });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).category.parentId, targetParentId);
  assert.equal(store.rows.find((row) => row.id === categoryId).parentId, targetParentId);
});

test("archiving an unused leaf preserves siblings and their Shopify assignments", async (t) => {
  const initial = [
    category("cotton-root", "Cotton"),
    category("unused-cotton-leaf", "Unused Cotton", "cotton-root"),
    category("handloom-cotton-sibling", "Handloom Cotton", "cotton-root"),
  ];
  const products = [{
    id: "gid://shopify/Product/handloom-cotton-sibling",
    tags: [],
    fabric: { value: "Handloom Cotton" },
    regionalHandloom: null,
    craftTechnique: null,
  }];
  store.reset(initial, products);
  const state = store.state;
  const categoriesBefore = structuredClone(state.categories);
  const productsBefore = structuredClone(state.shopifyProducts);
  const base = await startServer(t);

  const initialAdminResponse = await fetch(`${base}/shopify/admin/categories`, { headers: { "x-test-admin": "yes" } });
  assert.equal(initialAdminResponse.status, 200);
  assert.deepEqual((await initialAdminResponse.json()).categories.map(({ id }) => id), [
    "cotton-root",
    "handloom-cotton-sibling",
    "unused-cotton-leaf",
  ]);

  const archiveResponse = await fetch(`${base}/shopify/admin/categories/unused-cotton-leaf`, {
    method: "DELETE",
    headers: { "x-test-admin": "yes" },
  });
  assert.equal(archiveResponse.status, 200);
  assert.deepEqual(await archiveResponse.json(), { id: "unused-cotton-leaf", archived: true });

  const archived = state.categories.find(({ id }) => id === "unused-cotton-leaf");
  assert.equal(archived.active, false);
  assert.equal(archived.visible, false);
  assert.ok(archived.archivedAt instanceof Date);

  const refreshedAdminResponse = await fetch(`${base}/shopify/admin/categories`, { headers: { "x-test-admin": "yes" } });
  assert.equal(refreshedAdminResponse.status, 200);
  const refreshedAdmin = await refreshedAdminResponse.json();
  assert.deepEqual(refreshedAdmin.categories.map(({ id }) => id), ["cotton-root", "handloom-cotton-sibling"]);

  const publicResponse = await fetch(`${base}/categories`);
  assert.equal(publicResponse.status, 200);
  const publicCategories = await publicResponse.json();
  assert.deepEqual(publicCategories.categories.map(({ id }) => id), ["cotton-root", "handloom-cotton-sibling"]);
  assert.equal(publicCategories.categories.some(({ id }) => id === "unused-cotton-leaf"), false);

  assert.deepEqual(
    state.categories.find(({ id }) => id === "handloom-cotton-sibling"),
    categoriesBefore.find(({ id }) => id === "handloom-cotton-sibling"),
  );
  assert.deepEqual(state.shopifyProducts, productsBefore);
  assert.ok(state.shopifyQueries.length >= 2);
  assert.ok(state.shopifyQueries.every(({ query }) => query.includes("query CategoryClassifications")));
});

test("uploaded site media thumbnail URLs are accepted while unsafe image URLs are rejected", async (t) => {
  const initial = [category(categoryId, "Cotton")];
  store.reset(initial);
  const base = await startServer(t);

  const mediaUrl = "/api/site-content/media/00000000-0000-4000-8000-000000000501";
  const okResponse = await updateCategory(base, { imageUrl: mediaUrl });
  assert.equal(okResponse.status, 200);
  assert.equal((await okResponse.json()).category.imageUrl, mediaUrl);

  const badResponse = await updateCategory(base, { imageUrl: "javascript:alert(1)" });
  assert.equal(badResponse.status, 400);
  assert.match((await badResponse.json()).error, /https image URL/i);
});
