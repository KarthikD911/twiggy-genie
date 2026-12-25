import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  userType: text("user_type").notNull().default("normal"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("users_email_idx").on(table.email),
]);

export const authTokens = pgTable("auth_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("auth_tokens_token_hash_idx").on(table.tokenHash),
  index("auth_tokens_user_id_idx").on(table.userId),
]);

export const userPreferences = pgTable("user_preferences", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  diet: text("diet").notNull(),
  allergens: text("allergens").array().notNull().default([]),
  defaultBudgetPaise: integer("default_budget_paise"),
  preferredSpiceLevel: integer("preferred_spice_level"),
  preferenceMemoryEnabled: boolean("preference_memory_enabled").notNull().default(true),
  preferenceMemoryClearedAt: timestamp("preference_memory_cleared_at", { withTimezone: true }),
  profileVersion: integer("profile_version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const addresses = pgTable("addresses", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  addressText: text("address_text").notNull(),
  city: text("city").notNull(),
  latitude: doublePrecision("latitude").notNull(),
  longitude: doublePrecision("longitude").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("addresses_user_id_idx").on(table.userId),
]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  description: text("description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (table) => [
  index("restaurants_city_idx").on(table.city),
  index("restaurants_cuisine_idx").on(table.cuisine),
  index("restaurants_is_open_idx").on(table.isOpen),
  index("restaurants_rating_idx").on(table.rating),
]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  vegType: text("veg_type").notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: text("allergens").array().notNull().default([]),
  pricePaise: integer("price_paise").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (table) => [
  index("dishes_restaurant_id_idx").on(table.restaurantId),
  index("dishes_veg_type_idx").on(table.vegType),
  index("dishes_price_paise_idx").on(table.pricePaise),
  index("dishes_spice_level_idx").on(table.spiceLevel),
]);

export const carts = pgTable("carts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("active"),
  version: integer("version").notNull().default(1),
  requestBudgetPaise: integer("request_budget_paise"),
  requestExcludeAllergens: text("request_exclude_allergens").array().notNull().default([]),
  requestDiet: text("request_diet"),
  activeConversationId: text("active_conversation_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("carts_user_id_idx").on(table.userId),
]);

export const cartItems = pgTable("cart_items", {
  id: text("id").primaryKey(),
  cartId: text("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("cart_items_cart_dish_idx").on(table.cartId, table.dishId),
]);

export const orderConfirmations = pgTable("order_confirmations", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cartId: text("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  cartVersion: integer("cart_version").notNull(),
  cartFingerprint: text("cart_fingerprint").notNull(),
  profileVersion: integer("profile_version").notNull(),
  addressFingerprint: text("address_fingerprint").notNull(),
  validatedTotalPaise: integer("validated_total_paise").notNull(),
  confirmationStage: text("confirmation_stage").notNull(),
  orderId: text("order_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("order_confirmations_token_hash_idx").on(table.tokenHash),
  index("order_confirmations_user_id_idx").on(table.userId),
]);

export const budgetApprovals = pgTable("budget_approvals", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  requestedBudgetPaise: integer("requested_budget_paise").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("budget_approvals_token_hash_idx").on(table.tokenHash),
  index("budget_approvals_user_id_idx").on(table.userId),
]);

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  addressSnapshot: jsonb("address_snapshot").notNull(),
  itemSubtotalPaise: integer("item_subtotal_paise").notNull(),
  feesPaise: integer("fees_paise").notNull().default(0),
  finalTotalPaise: integer("final_total_paise").notNull(),
  deliveryEtaMinutes: integer("delivery_eta_minutes").notNull(),
  status: text("status").notNull(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("orders_user_id_idx").on(table.userId),
]);

export const orderItems = pgTable("order_items", {
  id: text("id").primaryKey(),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull(),
  dishName: text("dish_name").notNull(),
  quantity: integer("quantity").notNull(),
  unitPricePaise: integer("unit_price_paise").notNull(),
  vegType: text("veg_type").notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  allergens: text("allergens").array().notNull().default([]),
});

export const orderStatusHistory = pgTable("order_status_history", {
  id: text("id").primaryKey(),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  previousStatus: text("previous_status"),
  newStatus: text("new_status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("order_status_history_order_id_idx").on(table.orderId),
]);

export const conversations = pgTable("conversations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("UNDERSTANDING"),
  state: jsonb("state").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("conversations_user_id_idx").on(table.userId),
]);

export const messages = pgTable("messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  toolActivity: jsonb("tool_activity"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("messages_conversation_id_idx").on(table.conversationId),
]);

export const auditEvents = pgTable("audit_events", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  requestId: text("request_id"),
  eventType: text("event_type").notNull(),
  toolName: text("tool_name"),
  decision: text("decision").notNull(),
  reasonCode: text("reason_code"),
  durationMs: integer("duration_ms"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("audit_events_user_id_idx").on(table.userId),
]);
