import { createInsertSchema } from "drizzle-zod";
import { boolean, index, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const siteContentKindEnum = pgEnum("site_content_kind", [
  "hero_slide",
  "home_image",
  "care_image",
  "customer_voice",
  "video_post",
]);
export const siteContentPlacementEnum = pgEnum("site_content_placement", [
  "fabric_tile",
  "weave_tile",
  "regional_handloom_tile",
  "our_story_video",
]);
export const siteContentImageFitEnum = pgEnum("site_content_image_fit", ["cover", "contain"]);
export const siteContentImageAspectRatioEnum = pgEnum("site_content_image_aspect_ratio", [
  "16:9",
  "3:2",
  "4:3",
  "5:4",
  "1:1",
]);

export const siteContentTable = pgTable("site_content_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: siteContentKindEnum("kind").notNull(),
  placement: siteContentPlacementEnum("placement"),
  title: text("title").notNull(),
  eyebrow: text("eyebrow"),
  body: text("body"),
  imageUrl: text("image_url"),
  mobileImageUrl: text("mobile_image_url"),
  imageFit: siteContentImageFitEnum("image_fit").notNull().default("cover"),
  desktopImageAspectRatio: siteContentImageAspectRatioEnum("desktop_image_aspect_ratio").notNull().default("4:3"),
  mobileImageAspectRatio: siteContentImageAspectRatioEnum("mobile_image_aspect_ratio").notNull().default("5:4"),
  mediaUrl: text("media_url"),
  altText: text("alt_text"),
  focalPointX: integer("focal_point_x"),
  focalPointY: integer("focal_point_y"),
  ctaLabel: text("cta_label"),
  ctaUrl: text("cta_url"),
  linkedProductId: text("linked_product_id"),
  sortOrder: integer("sort_order").notNull().default(0),
  published: boolean("published").notNull().default(false),
  approved: boolean("approved").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  index("site_content_kind_order_idx").on(table.kind, table.sortOrder),
  index("site_content_publication_idx").on(table.published, table.approved),
]);

export const insertSiteContentSchema = createInsertSchema(siteContentTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSiteContent = z.infer<typeof insertSiteContentSchema>;
export type SiteContent = typeof siteContentTable.$inferSelect;
