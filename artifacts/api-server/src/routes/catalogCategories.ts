import { Router, type IRouter } from "express";
import {
  CreateCatalogCategoryBody,
  CreateCatalogCategoryResponse,
  DeleteCatalogCategoryResponse,
  GetAdminCatalogCategoriesResponse,
  GetCatalogCategoriesResponse,
  ImportCatalogCategoriesResponse,
  UpdateCatalogCategoryBody,
  UpdateCatalogCategoryResponse,
} from "@workspace/api-zod";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, catalogCategoriesTable, type CatalogCategory } from "@workspace/db";
import { requireMerchantAdmin } from "../middlewares/merchantAdminAuth";
import { shopifyAdminRequest } from "../lib/shopifyAdminClient";

const router: IRouter = Router();
const PRODUCT_FIELDS = new Set(["fabric", "regionalHandloom", "craftTechnique", "koushikiiEdit"]);
const FIELD_GROUP: Record<string, string> = {
  fabric: "Fabric",
  regionalHandloom: "Regional Handlooms",
  craftTechnique: "Weave / Print",
  koushikiiEdit: "Koushikii’s Edit",
};
let bootstrapCheckedAt = 0;
let bootstrapPromise: Promise<void> | null = null;

type ShopifyClassificationProduct = {
  id: string;
  tags: string[];
  fabric: { value: string } | null;
  regionalHandloom: { value: string } | null;
  craftTechnique: { value: string } | null;
  koushikiiEdit: { value: string } | null;
};

type ShopifyClassificationPage = {
  products: {
    nodes: ShopifyClassificationProduct[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const CLASSIFICATIONS_QUERY = `query CategoryClassifications($after: String) {
  products(first: 250, after: $after) {
    nodes {
      id
      tags
      fabric: metafield(namespace: "chenetha", key: "fabric") { value }
      regionalHandloom: metafield(namespace: "chenetha", key: "regional_handloom") { value }
      craftTechnique: metafield(namespace: "chenetha", key: "craft_technique") { value }
      koushikiiEdit: metafield(namespace: "chenetha", key: "koushikii_edit") { value }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

function makeSlug(value: string) {
  return value.normalize("NFKD").toLowerCase().trim().replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function parseValues(value: string | null | undefined) {
  if (!value?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return [...new Set(parsed.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean))];
    }
  } catch {
    // Older Shopify metafields store a single plain-text value.
  }
  return [value.trim()];
}

function normalized(value: string) {
  return value.trim().toLocaleLowerCase().replace(/[\s_-]+/g, " ");
}

function normalizedTagKey(value: string) {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function isCustomerCategoryValue(value: string) {
  const cleaned = value.trim();
  return Boolean(cleaned) && !/\b(?:test|placeholder|demo|sample)\b/i.test(cleaned);
}

const standardFabricTags = new Map([
  ["cotton", "Cotton"],
  ["pure-cotton", "Cotton"],
  ["silk", "Silk"],
  ["pure-silk", "Silk"],
  ["cotton-silk", "Cotton-Silk"],
  ["silk-cotton", "Cotton-Silk"],
]);
function standardFabricTagKey(value: string) {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}
function normalizeLegacyWeave(value: string) {
  const key = value.trim().replace(/ Cottons?$/i, "");
  const aliases: Record<string, string> = {
    ikat: "Ikkat",
    ikkat: "Ikkat",
    pochampally: "Ikkat",
    "pochampally ikat": "Ikkat",
    kanchipooram: "Kanchipuram",
    "kanchipooram silk": "Kanchipuram",
    "kanchipuram silk": "Kanchipuram",
    banaras: "Banarasi",
    "banaras cottons": "Banarasi",
    "banaras cotton": "Banarasi",
  };
  return aliases[value.toLowerCase()] ?? aliases[key.toLowerCase()] ?? key;
}
const legacyWeaveTags = new Map([
  "Mangalagiri Cotton", "Narayanpet", "Venkatagiri", "Gadwal", "Kasaragod",
  "Paithani", "Kala Cotton", "Patola", "Moirang Phee", "Kanchi Cottons",
  "Chettinad Cottons", "Banaras Cottons", "Kota Cottons", "Jamdani", "Ikkat",
  "Bandhani", "Bagru", "Ajrakh", "Ikat", "Kanchipuram", "Kanchipooram",
  "Banarasi", "Banaras", "Pashmina", "Chettinad", "Kota",
].map((value) => [normalizedTagKey(value), normalizeLegacyWeave(value)] as const));

function toResponse(row: CatalogCategory) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

async function allCategories() {
  return db.select().from(catalogCategoriesTable).where(isNull(catalogCategoriesTable.archivedAt))
    .orderBy(asc(catalogCategoriesTable.displayOrder), asc(catalogCategoriesTable.name));
}

async function categoryValueConflict(productField: string, values: string[], exceptId?: string) {
  const categories = await allCategories();
  const candidates = new Set(values.map(normalized));
  for (const category of categories) {
    if (category.id === exceptId || category.productField !== productField) continue;
    const value = [category.name, ...category.legacyValues].find((entry) => candidates.has(normalized(entry)));
    if (value) return { category, value };
  }
  return undefined;
}

function categoryValueConflictMessage(value: string, category: CatalogCategory) {
  return `"${value}" is already used by "${category.name}" for this Shopify product field. Rename the category or choose a different value; no changes were saved.`;
}

function isSafeImageUrl(value: string | null | undefined) {
  if (!value) return true;
  if (/^\/api\/site-content\/media\/[0-9a-f-]{36}$/i.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isPubliclyAvailable(category: CatalogCategory, byId: Map<string, CatalogCategory>) {
  let current: CatalogCategory | undefined = category;
  while (current) {
    if (!current.active || !current.visible || current.archivedAt || !isCustomerCategoryValue(current.name)) return false;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return true;
}

async function fetchShopifyClassifications() {
  const products: ShopifyClassificationProduct[] = [];
  let after: string | null = null;
  do {
    const result: ShopifyClassificationPage = await shopifyAdminRequest(CLASSIFICATIONS_QUERY, { after });
    products.push(...result.products.nodes);
    after = result.products.pageInfo.hasNextPage ? result.products.pageInfo.endCursor : null;
  } while (after);
  return products;
}

async function importMissingProductCategories() {
  const products = await fetchShopifyClassifications();
  const rows = await allCategories();
  const known = new Set(rows.flatMap((row) => [row.name, ...row.legacyValues]
    .map((value) => `${row.productField}:${normalized(value)}`)));
  let imported = 0;
  for (const field of PRODUCT_FIELDS) {
    const values = new Map<string, { name: string; aliases: Set<string> }>();
    for (const product of products) {
      for (const rawValue of fieldValues(product, field)) {
        const value = field === "fabric"
          ? standardFabricTags.get(standardFabricTagKey(rawValue)) ?? rawValue.trim()
          : field === "craftTechnique"
            ? normalizeLegacyWeave(rawValue)
            : rawValue.trim();
        if (!isCustomerCategoryValue(value) || !normalized(value)) continue;
        const key = normalized(value);
        const entry = values.get(key) ?? { name: value, aliases: new Set<string>() };
        entry.aliases.add(rawValue.trim());
        values.set(key, entry);
      }
    }
    for (const [normalizedName, entry] of values) {
      const { name, aliases } = entry;
      const key = `${field}:${normalizedName}`;
      if (known.has(key) || [...aliases].some((alias) => known.has(`${field}:${normalized(alias)}`))) continue;
      const slug = makeSlug(name);
      if (!slug) continue;
      const [created] = await db.insert(catalogCategoriesTable).values({
        name,
        slug,
        categoryType: FIELD_GROUP[field] ?? field,
        productField: field,
        parentId: null,
        legacyValues: [...new Set([name, ...aliases])],
        displayOrder: 0,
        visible: true,
        active: true,
      }).onConflictDoNothing().returning({ id: catalogCategoriesTable.id });
      if (created) imported++;
      known.add(key);
      for (const alias of aliases) known.add(`${field}:${normalized(alias)}`);
    }
  }
  return imported;
}

async function ensureInitialCategories() {
  if (Date.now() - bootstrapCheckedAt < 60_000) return;
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      try {
        await importMissingProductCategories();
        const importedTestValues = await allCategories();
        for (const category of importedTestValues) {
          if (!isCustomerCategoryValue(category.name) && (category.active || category.visible)) {
            await db.update(catalogCategoriesTable).set({
              active: false,
              visible: false,
              updatedAt: new Date(),
            }).where(eq(catalogCategoriesTable.id, category.id));
          }
        }
        bootstrapCheckedAt = Date.now();
      } finally {
        bootstrapPromise = null;
      }
    })();
  }
  await bootstrapPromise;
}

function fieldValues(product: ShopifyClassificationProduct, field: string) {
  const stored = field === "fabric"
    ? parseValues(product.fabric?.value)
    : field === "regionalHandloom"
      ? parseValues(product.regionalHandloom?.value)
      : field === "craftTechnique"
        ? parseValues(product.craftTechnique?.value)
        : field === "koushikiiEdit"
          ? parseValues(product.koushikiiEdit?.value)
        : [];
  if (stored.length) return stored;

  const tagKey = field === "regionalHandloom" ? "regionalhandloom"
    : field === "craftTechnique" ? "weave"
      : field === "fabric" ? "fabric" : null;
  const tagged = tagKey ? (product.tags ?? []).flatMap((tag) => {
    const separator = tag.indexOf(":");
    if (separator < 0 || normalizedTagKey(tag.slice(0, separator)) !== tagKey) return [];
    return parseValues(tag.slice(separator + 1));
  }) : [];
  if (tagged.length) return [...new Set(tagged)];

  const unstructured = (product.tags ?? []).filter((tag) => !tag.includes(":"));
  if (field === "fabric") {
    return [...new Set(unstructured.flatMap((tag) => {
      const canonical = standardFabricTags.get(tag.trim().toLowerCase().replace(/[\s_]+/g, "-"));
      return canonical ? [canonical] : [];
    }))];
  }
  if (field === "craftTechnique") {
    return [...new Set(unstructured.flatMap((tag) => {
      const canonical = legacyWeaveTags.get(normalizedTagKey(tag));
      return canonical ? [canonical] : [];
    }))];
  }
  return [];
}

async function descendantsOf(rootId: string, categories: CatalogCategory[]) {
  const ids = new Set([rootId]);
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

router.get("/categories", async (req, res): Promise<void> => {
  try {
    await ensureInitialCategories();
  } catch (error) {
    req.log.error({ err: error }, "Initial Shopify categories could not be loaded");
    res.status(502).json({ error: "Published product categories could not be prepared. Please try again shortly." });
    return;
  }
  const categories = await allCategories();
  const byId = new Map(categories.map((category) => [category.id, category]));
  res.setHeader("Cache-Control", "no-store");
  res.json(GetCatalogCategoriesResponse.parse({
    categories: categories.filter((category) => isPubliclyAvailable(category, byId)).map(toResponse),
  }));
});

router.get("/shopify/admin/categories", requireMerchantAdmin, async (_req, res): Promise<void> => {
  const categories = await allCategories();
  res.setHeader("Cache-Control", "no-store");
  res.json(GetAdminCatalogCategoriesResponse.parse({ categories: categories.map(toResponse) }));
});

router.post("/shopify/admin/categories/import", requireMerchantAdmin, async (req, res): Promise<void> => {
  try {
    const imported = await importMissingProductCategories();
    const categories = await allCategories();
    res.json(ImportCatalogCategoriesResponse.parse({ imported, categories: categories.map(toResponse) }));
  } catch (error) {
    req.log.error({ err: error }, "Shopify categories could not be imported");
    res.status(502).json({ error: "Current product categories could not be imported from Shopify. Try again shortly." });
  }
});

router.post("/shopify/admin/categories", requireMerchantAdmin, async (req, res): Promise<void> => {
  const parsed = CreateCatalogCategoryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const input = parsed.data;
  const name = input.name.trim();
  const categoryType = input.categoryType.trim();
  const slug = input.slug.trim();
  if (!name || !categoryType || !slug || !PRODUCT_FIELDS.has(input.productField)) {
    res.status(400).json({ error: "Add a name, category type, URL slug, and supported product field." });
    return;
  }
  if (!isCustomerCategoryValue(name)) {
    res.status(400).json({ error: "Choose a shopper-facing category name without test, demo, sample, or placeholder wording." });
    return;
  }
  let parent: CatalogCategory | undefined;
  if (input.parentId) {
    [parent] = await db.select().from(catalogCategoriesTable).where(and(
      eq(catalogCategoriesTable.id, input.parentId),
      isNull(catalogCategoriesTable.archivedAt),
    )).limit(1);
    if (!parent || !parent.active) {
      res.status(400).json({ error: "Choose an active parent category." });
      return;
    }
  }
  const conflict = await categoryValueConflict(parent?.productField ?? input.productField, [name]);
  if (conflict) {
    res.status(409).json({ error: categoryValueConflictMessage(name, conflict.category) });
    return;
  }
  if (!isSafeImageUrl(input.imageUrl)) {
    res.status(400).json({ error: "Use an https image URL without embedded credentials." });
    return;
  }
  try {
    const [category] = await db.insert(catalogCategoriesTable).values({
      ...input,
      name,
      slug,
      categoryType: parent?.categoryType ?? categoryType,
      productField: parent?.productField ?? input.productField,
      parentId: input.parentId,
      legacyValues: [name],
      description: input.description?.trim() || null,
      imageUrl: input.imageUrl?.trim() || null,
    }).returning();
    res.status(201).json(CreateCatalogCategoryResponse.parse({ category: toResponse(category) }));
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      res.status(409).json({ error: "A category with this name or slug already exists at this level." });
      return;
    }
    throw error;
  }
});

router.patch("/shopify/admin/categories/:categoryId", requireMerchantAdmin, async (req, res): Promise<void> => {
  const categoryId = Array.isArray(req.params.categoryId) ? req.params.categoryId[0] : req.params.categoryId;
  const parsed = UpdateCatalogCategoryBody.safeParse(req.body);
  if (!parsed.success || !categoryId) {
    res.status(400).json({ error: parsed.success ? "Choose a category to update." : parsed.error.message });
    return;
  }
  const [current] = await db.select().from(catalogCategoriesTable).where(and(
    eq(catalogCategoriesTable.id, categoryId),
    isNull(catalogCategoriesTable.archivedAt),
  )).limit(1);
  if (!current) {
    res.status(404).json({ error: "Category not found." });
    return;
  }

  const input = parsed.data;
  const categories = await allCategories();
  const parentId = input.parentId === undefined ? current.parentId : input.parentId;
  if (parentId === categoryId) {
    res.status(400).json({ error: "A category cannot be its own parent." });
    return;
  }
  if (parentId) {
    const descendants = await descendantsOf(categoryId, categories);
    if (descendants.has(parentId)) {
      res.status(400).json({ error: "This change would create a circular category relationship." });
      return;
    }
  }

  const parent = parentId ? categories.find((row) => row.id === parentId) : undefined;
  if (parentId && (!parent || !parent.active)) {
    res.status(400).json({ error: "Choose an active parent category." });
    return;
  }
  if (!parent && input.productField && input.productField !== current.productField) {
    res.status(400).json({ error: "A category's Shopify product field cannot be changed after creation. Create a new category in the correct field instead; no changes were saved." });
    return;
  }

  const nextName = input.name?.trim() ?? current.name;
  if (!nextName) {
    res.status(400).json({ error: "Category name cannot be empty." });
    return;
  }
  if (!isCustomerCategoryValue(nextName)) {
    res.status(400).json({ error: "Choose a shopper-facing category name without test, demo, sample, or placeholder wording." });
    return;
  }
  const legacyValues = [...new Set([
    ...current.legacyValues,
    current.name,
    nextName,
  ].filter(Boolean))];
  const nextProductField = parent?.productField ?? input.productField ?? current.productField;
  const conflict = await categoryValueConflict(nextProductField, legacyValues, current.id);
  if (conflict) {
    res.status(409).json({ error: categoryValueConflictMessage(conflict.value, conflict.category) });
    return;
  }
  if (parent && parent.productField !== current.productField) {
    res.status(400).json({ error: "A category cannot move between Shopify product fields. Create a new category in the correct field instead; no changes were saved." });
    return;
  }
  if (nextProductField !== current.productField) {
    res.status(400).json({ error: "A category's Shopify product field cannot be changed after creation. Create a new category in the correct field instead; no changes were saved." });
    return;
  }
  if (input.imageUrl !== undefined && !isSafeImageUrl(input.imageUrl)) {
    res.status(400).json({ error: "Use an https image URL without embedded credentials." });
    return;
  }
  const patch = {
    ...input,
    name: nextName,
    slug: input.slug?.trim() ?? current.slug,
    parentId,
    categoryType: parent?.categoryType ?? input.categoryType?.trim() ?? current.categoryType,
    productField: nextProductField,
    legacyValues,
    ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
    ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl?.trim() || null } : {}),
    updatedAt: new Date(),
  };
  try {
    const [category] = await db.update(catalogCategoriesTable).set(patch).where(eq(catalogCategoriesTable.id, categoryId)).returning();
    if (current.parentId !== parentId || current.categoryType !== category.categoryType || current.productField !== category.productField) {
      const descendants = [...await descendantsOf(categoryId, categories)].filter((id) => id !== categoryId);
      if (descendants.length) {
        await db.update(catalogCategoriesTable).set({
          categoryType: category.categoryType,
          productField: category.productField,
          updatedAt: new Date(),
        }).where(sql`${catalogCategoriesTable.id} IN (${sql.join(descendants.map((id) => sql`${id}::uuid`), sql`, `)})`);
      }
    }
    res.json(UpdateCatalogCategoryResponse.parse({ category: toResponse(category) }));
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      res.status(409).json({ error: "A category with this name or slug already exists at this level." });
      return;
    }
    throw error;
  }
});

router.delete("/shopify/admin/categories/:categoryId", requireMerchantAdmin, async (req, res): Promise<void> => {
  const categoryId = Array.isArray(req.params.categoryId) ? req.params.categoryId[0] : req.params.categoryId;
  if (!categoryId) {
    res.status(400).json({ error: "Choose a category to archive." });
    return;
  }
  const categories = await allCategories();
  const category = categories.find((row) => row.id === categoryId);
  if (!category) {
    res.status(404).json({ error: "Category not found." });
    return;
  }
  const descendants = await descendantsOf(categoryId, categories);
  if (descendants.size > 1) {
    res.status(409).json({ error: "This category still has subcategories. Reparent or archive them first." });
    return;
  }
  try {
    const products = await fetchShopifyClassifications();
    const values = new Set([category.name, ...category.legacyValues].map(normalized));
    const assigned = products.filter((product) =>
      fieldValues(product, category.productField).some((value) => values.has(normalized(value))),
    ).length;
    if (assigned > 0) {
      res.status(409).json({ error: `This category is assigned to ${assigned} Shopify product${assigned === 1 ? "" : "s"}. Reassign them or hide the category instead.` });
      return;
    }
    await db.update(catalogCategoriesTable).set({
      active: false,
      visible: false,
      archivedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(catalogCategoriesTable.id, categoryId));
    res.json(DeleteCatalogCategoryResponse.parse({ id: categoryId, archived: true }));
  } catch (error) {
    req.log.error({ err: error }, "Category deletion safety check failed");
    res.status(502).json({ error: "Shopify product assignments could not be checked, so this category was not archived." });
  }
});

export default router;
