import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const compiled = await build({
  stdin: {
    contents: `
      import categoriesRouter from "./src/routes/catalogCategories.ts";
      export { categoriesRouter };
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
    name: "catalog-category-archive-boundaries",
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
            const state = () => globalThis.__catalogCategoryArchiveTest;
            const catalogCategoriesTable = Object.fromEntries([
              "id", "name", "slug", "categoryType", "productField", "parentId",
              "description", "imageUrl", "displayOrder", "visible", "active",
              "legacyValues", "archivedAt", "createdAt", "updatedAt"
            ].map((name) => [name, { name }]));
            const matches = (row, condition) => {
              if (!condition) return true;
              if (condition.type === "isNull") return row[condition.column] == null;
              if (condition.type === "eq") return row[condition.column] === condition.value;
              if (condition.type === "and") return condition.conditions.every((entry) => matches(row, entry));
              return true;
            };
            const db = {
              select: () => {
                let condition;
                const query = {
                  from: () => query,
                  where: (value) => { condition = value; return query; },
                  orderBy: async (...orders) => {
                    const rows = state().categories.filter((row) => matches(row, condition));
                    return rows.sort((a, b) => {
                      for (const order of orders) {
                        const key = order.column;
                        const compared = String(a[key] ?? "").localeCompare(String(b[key] ?? ""), undefined, { numeric: true });
                        if (compared) return compared;
                      }
                      return 0;
                    });
                  },
                  limit: async (count) => state().categories.filter((row) => matches(row, condition)).slice(0, count),
                };
                return query;
              },
              update: () => ({
                set: (patch) => ({
                  where: async (condition) => {
                    const matched = state().categories.filter((row) => matches(row, condition));
                    matched.forEach((row) => Object.assign(row, patch));
                    return matched;
                  },
                }),
              }),
            };
            export { db, catalogCategoriesTable };
          `,
          drizzle: `
            export const and = (...conditions) => ({ type: "and", conditions });
            export const asc = (column) => ({ type: "asc", column: column.name });
            export const eq = (column, value) => ({ type: "eq", column: column.name, value });
            export const isNull = (column) => ({ type: "isNull", column: column.name });
            export const sql = Object.assign(() => ({ type: "sql" }), { join: () => ({ type: "sql" }) });
          `,
          auth: `export const requireMerchantAdmin = (req, res, next) => req.get("x-test-admin") === "yes" ? next() : res.status(403).json({ error: "Forbidden" });`,
          "shopify-admin": `
            export const shopifyAdminRequest = async (query, variables) => {
              const state = globalThis.__catalogCategoryArchiveTest;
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
const { categoriesRouter } = module.exports;

function category(id, name, parentId = null) {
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
    createdAt: new Date("2026-12-05T00:00:00.000Z"),
    updatedAt: new Date("2026-12-05T00:00:00.000Z"),
  };
}

test("archiving an unused leaf preserves siblings and their Shopify assignments", async (t) => {
  const state = {
    categories: [
      category("cotton-root", "Cotton"),
      category("unused-cotton-leaf", "Unused Cotton", "cotton-root"),
      category("handloom-cotton-sibling", "Handloom Cotton", "cotton-root"),
    ],
    shopifyProducts: [{
      id: "gid://shopify/Product/handloom-cotton-sibling",
      tags: [],
      fabric: { value: "Handloom Cotton" },
      regionalHandloom: null,
      craftTechnique: null,
    }],
    shopifyQueries: [],
  };
  const categoriesBefore = structuredClone(state.categories);
  const productsBefore = structuredClone(state.shopifyProducts);
  globalThis.__catalogCategoryArchiveTest = state;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.log = { error() {} }; next(); });
  app.use("/api", categoriesRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/api`;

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
