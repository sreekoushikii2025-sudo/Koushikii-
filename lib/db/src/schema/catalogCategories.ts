import { createInsertSchema } from "drizzle-zod";
import { AnyPgColumn, boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";

export const catalogCategoriesTable = pgTable("catalog_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  categoryType: text("category_type").notNull(),
  productField: text("product_field").notNull(),
  parentId: uuid("parent_id").references((): AnyPgColumn => catalogCategoriesTable.id, { onDelete: "restrict" }),
  description: text("description"),
  imageUrl: text("image_url"),
  displayOrder: integer("display_order").notNull().default(0),
  visible: boolean("visible").notNull().default(true),
  active: boolean("active").notNull().default(true),
  legacyValues: jsonb("legacy_values").$type<string[]>().notNull().default([]),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  index("catalog_categories_parent_order_idx").on(table.parentId, table.displayOrder),
  index("catalog_categories_type_status_idx").on(table.categoryType, table.active, table.visible),
  uniqueIndex("catalog_categories_root_slug_unique")
    .on(sql`lower(${table.categoryType})`, sql`lower(${table.slug})`)
    .where(sql`${table.parentId} IS NULL AND ${table.archivedAt} IS NULL`),
  uniqueIndex("catalog_categories_child_slug_unique")
    .on(table.parentId, sql`lower(${table.slug})`)
    .where(sql`${table.parentId} IS NOT NULL AND ${table.archivedAt} IS NULL`),
]);

export const insertCatalogCategorySchema = createInsertSchema(catalogCategoriesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertCatalogCategory = z.infer<typeof insertCatalogCategorySchema>;
export type CatalogCategory = typeof catalogCategoriesTable.$inferSelect;
