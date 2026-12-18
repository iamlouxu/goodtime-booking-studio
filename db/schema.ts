import { sqliteTable, text, integer, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const shops = sqliteTable("shops", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  theme: text("theme"),
  avatar: text("avatar"),
  openDays: text("open_days"),
  openTime: text("open_time"),
  closeTime: text("close_time"),
  slotInterval: integer("slot_interval"),
  autoOpenEnabled: integer("auto_open_enabled").default(0),
  autoOpenDay: integer("auto_open_day"),
  autoOpenLastMonth: text("auto_open_last_month"),
  minAdvanceDays: integer("min_advance_days").default(0),
  showPrice: integer("show_price").default(1),
  showDuration: integer("show_duration").default(1),
  categoryRules: text("category_rules"),
});

export const serviceCategories = sqliteTable("service_categories", {
  id: text("id").primaryKey(),
  shopId: text("shop_id")
    .notNull()
    .references(() => shops.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  selectionMode: text("selection_mode").notNull().default("single"),
  isRequired: integer("is_required").notNull().default(0),
  note: text("note"),
  notePublic: integer("note_public").notNull().default(1),
  requiresCategoryIds: text("requires_category_ids"),
  deletedAt: integer("deleted_at"),
});

export const services = sqliteTable("services", {
  id: text("id").primaryKey(),
  shopId: text("shop_id")
    .notNull()
    .references(() => shops.id, { onDelete: "cascade" }),
  categoryId: text("category_id"),
  name: text("name").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  price: integer("price"),
  sortOrder: integer("sort_order").notNull().default(0),
  pricingMode: text("pricing_mode").notNull().default("fixed"),
  priceUnit: text("price_unit"),
  maxQuantity: integer("max_quantity").default(10),
  durationMode: text("duration_mode").notNull().default("fixed"),
  note: text("note"),
  notePublic: integer("note_public").notNull().default(1),
  deletedAt: integer("deleted_at"),
});

export const slots = sqliteTable(
  "slots",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id")
      .notNull()
      .references(() => shops.id),
    date: text("date").notNull(),
    time: text("time").notNull(),
    status: text("status").notNull().default("open"),
    customer: text("customer"),
    phone: text("phone"),
    note: text("note"),
    bookingId: text("booking_id"),
    serviceId: text("service_id"),
    serviceIds: text("service_ids"),
    blockedBySlotId: text("blocked_by_slot_id"),
    manual: integer("manual").default(0),
    lineUserId: text("line_user_id"),
    remindedAt: integer("reminded_at"),
    updated: integer("updated").notNull(),
  },
  (t) => [uniqueIndex("shop_time_unique").on(t.shopId, t.date, t.time)],
);

export const customerLineLinks = sqliteTable(
  "customer_line_links",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(),
    customerName: text("customer_name"),
    lineUserId: text("line_user_id").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [uniqueIndex("shop_phone_line_unique").on(t.shopId, t.phone)],
);
