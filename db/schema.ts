import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const deliveryRequests = sqliteTable("delivery_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  creationKey: text("creation_key").unique(),
  creationFingerprint: text("creation_fingerprint"),
  guideCode: text("guide_code").unique(),
  trackingToken: text("tracking_token").unique(),
  company: text("company").notNull(),
  deliveryPoint: text("delivery_point").notNull(),
  deliveryAddress: text("delivery_address").notNull().default(""),
  // Lugar elegido en Google Maps (opcional; las guías antiguas solo tienen la dirección).
  deliveryPlaceId: text("delivery_place_id"),
  deliveryLat: real("delivery_lat"),
  deliveryLng: real("delivery_lng"),
  boxes: integer("boxes").notNull(),
  boxesDelivered: integer("boxes_delivered"),
  scheduledAt: text("scheduled_at").notNull(),
  notes: text("notes").notNull().default(""),
  serviceType: text("service_type"),
  // Envío, Retiro o Devolución (lib/guide-types.ts).
  guideType: text("guide_type").notNull().default("Envío"),
  // Solo devoluciones: motivo (Caducados/Documental), destino y dirección alternativa.
  returnReason: text("return_reason"),
  returnDestination: text("return_destination"),
  returnAddress: text("return_address").notNull().default(""),
  creationSource: text("creation_source").notNull().default("Cliente"),
  status: text("status").notNull().default("Solicitada"),
  deliveredAt: integer("delivered_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  sheetSyncPending: integer("sheet_sync_pending", { mode: "boolean" }).notNull().default(true),
  sheetSyncAttempts: integer("sheet_sync_attempts").notNull().default(0),
  sheetLastAttemptAt: integer("sheet_last_attempt_at", { mode: "timestamp_ms" }),
  sheetSyncOperations: text("sheet_sync_operations").notNull().default("[]"),
  sheetSyncObservability: text("sheet_sync_observability").notNull().default("[]"),
  sheetSyncLockToken: text("sheet_sync_lock_token"),
  sheetSyncLockUntil: integer("sheet_sync_lock_until", { mode: "timestamp_ms" }),
});

export const companies = sqliteTable("companies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  // Correos (separados por coma) que reciben los avisos de confirmación y de falta de disponibilidad.
  notificationEmail: text("notification_email").notNull().default(""),
});

export const driverAccounts = sqliteTable("driver_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  username: text("username").notNull(),
  usernameKey: text("username_key").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  passwordIterations: integer("password_iterations").notNull(),
  status: text("status").notNull().default("active"),
  sessionRevision: text("session_revision").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
export const adminAccounts = sqliteTable("admin_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  username: text("username").notNull(),
  usernameKey: text("username_key").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  passwordIterations: integer("password_iterations").notNull(),
  status: text("status").notNull().default("active"),
  sessionRevision: text("session_revision").notNull(),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const driverAccessSettings = sqliteTable("driver_access_settings", {
  id: integer("id").primaryKey(),
  legacyEnabled: integer("legacy_enabled", { mode: "boolean" }).notNull().default(true),
});

// Fotos del comprobante de entrega: una guía entregada puede tener varias.
export const deliveryProofs = sqliteTable("delivery_proofs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  guideId: integer("guide_id").notNull().references(() => deliveryRequests.id, { onDelete: "cascade" }),
  objectKey: text("object_key").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" }).notNull(),
}, table => [index("delivery_proofs_guide_idx").on(table.guideId)]);

export const guideDeletionAudit = sqliteTable("guide_deletion_audit", {
  guideCode: text("guide_code").primaryKey(),
  retainedGuideCode: text("retained_guide_code").notNull(),
  snapshot: text("snapshot").notNull(),
  deletedAt: integer("deleted_at").notNull(),
});

export const guideCreationReceipts = sqliteTable("guide_creation_receipts", {
  creationKey: text("creation_key").primaryKey(),
  guideId: integer("guide_id").notNull(),
});

export const clientAccounts = sqliteTable("client_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull(),
  usernameKey: text("username_key").notNull().unique(),
  company: text("company").notNull(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  passwordIterations: integer("password_iterations").notNull(),
  status: text("status").notNull().default("active"),
  sessionRevision: text("session_revision").notNull().default("1"),
  passwordAlgorithm: text("password_algorithm").notNull().default("pbkdf2"),
  passwordIdentity: text("password_identity"),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  registrationId: integer("registration_id").unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const companyColors = sqliteTable("company_colors", {
  companyKey: text("company_key").primaryKey(),
  color: text("color").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const clientRegistrations = sqliteTable("client_registrations", {
 id: integer("id").primaryKey({ autoIncrement: true }),
 submissionKey: text("submission_key").notNull().unique(),
 fingerprint: text("fingerprint").notNull(),
 ruc: text("ruc").notNull(),
 company: text("company").notNull(),
 data: text("data").notNull(),
 status: text("status").notNull().default("pending"),
 originHash: text("origin_hash"),
 reviewNote: text("review_note").notNull().default(""),
 approvedUsername: text("approved_username"),
 createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
 reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
}, table => [uniqueIndex("client_registrations_pending_ruc_unique").on(table.ruc).where(sql`${table.status} = 'pending'`)]);

// Dispatch data is Site-only: never part of the Google Sheets outbox.
export const routingState = sqliteTable("routing_state", {
  id: integer("id").primaryKey(),
  revision: text("revision").notNull(),
  data: text("data").notNull(),
});

// Intentos fallidos de ingreso (clientes, administradores y choferes) para bloquear
// temporalmente a quien prueba contraseñas. La clave combina tipo de ingreso, conexión
// y usuario; no guarda contraseñas.
export const loginAttempts = sqliteTable("login_attempts", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  windowStart: integer("window_start", { mode: "timestamp_ms" }).notNull(),
  lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
});

// Un registro por correo automático (clave única: no se envía dos veces el mismo aviso).
export const emailLog = sqliteTable("email_log", {
  key: text("key").primaryKey(),
  kind: text("kind").notNull(),
  guideId: integer("guide_id"),
  recipients: text("recipients").notNull().default(""),
  status: text("status").notNull(),
  error: text("error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  sentAt: integer("sent_at", { mode: "timestamp_ms" }),
});
