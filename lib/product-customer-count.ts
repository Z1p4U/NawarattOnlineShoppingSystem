import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { getDb } from "../db";
import { orders, productCustomerCountRuns, productCustomerCounts6m, productMaster, saleOrderItems } from "../db/schema";
import { classifyPurchaseApproval } from "./purchase-approval-policy";

type CountRow = typeof productCustomerCounts6m.$inferSelect;

let schemaReady = false;

export async function ensureProductCustomerCountSchema() {
  if (schemaReady) return;
  if (!env.DB) throw new Error("Database binding is unavailable");
  const database = env.DB;
  const schemaStatements = [
    "CREATE TABLE IF NOT EXISTS product_customer_count_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, as_of_date TEXT NOT NULL, window_start TEXT NOT NULL, window_end TEXT NOT NULL, source_start_date TEXT NOT NULL DEFAULT '', source_end_date TEXT NOT NULL DEFAULT '', history_complete INTEGER NOT NULL DEFAULT 0, product_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'processing', triggered_by TEXT NOT NULL DEFAULT 'System', is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, completed_at TEXT NOT NULL DEFAULT '')",
    "CREATE INDEX IF NOT EXISTS product_customer_count_runs_active_idx ON product_customer_count_runs (is_active, created_at)",
    "CREATE INDEX IF NOT EXISTS product_customer_count_runs_date_idx ON product_customer_count_runs (as_of_date, status)",
    "CREATE TABLE IF NOT EXISTS product_customer_counts_6m (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, product_code TEXT NOT NULL, product_name TEXT NOT NULL, unique_customer_count INTEGER NOT NULL DEFAULT 0, source_order_count INTEGER NOT NULL DEFAULT 0, last_sale_date TEXT NOT NULL DEFAULT '', window_start TEXT NOT NULL, window_end TEXT NOT NULL, history_complete INTEGER NOT NULL DEFAULT 0, auto_approval_eligible INTEGER NOT NULL DEFAULT 0, refreshed_at TEXT NOT NULL)",
    "CREATE UNIQUE INDEX IF NOT EXISTS product_customer_counts_run_code_unique ON product_customer_counts_6m (run_id, product_code)",
    "CREATE INDEX IF NOT EXISTS product_customer_counts_run_count_idx ON product_customer_counts_6m (run_id, unique_customer_count)",
    "CREATE INDEX IF NOT EXISTS product_customer_counts_code_idx ON product_customer_counts_6m (product_code)",
  ];
  for (const statement of schemaStatements) await database.prepare(statement).run();
  const approvalColumns = [
    ["customer_count_6m", "INTEGER NOT NULL DEFAULT 0"],
    ["customer_count_as_of", "TEXT NOT NULL DEFAULT ''"],
    ["customer_count_history_complete", "INTEGER NOT NULL DEFAULT 0"],
    ["approval_method", "TEXT NOT NULL DEFAULT 'legacy'"],
    ["approval_timestamp", "TEXT NOT NULL DEFAULT ''"],
    ["approval_reason", "TEXT NOT NULL DEFAULT ''"],
  ] as const;
  for (const table of ["purchase_requests", "customer_purchase_requests"] as const) {
    const existing = await database.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    const names = new Set((existing.results || []).map((column) => column.name));
    for (const [name, definition] of approvalColumns) {
      if (!names.has(name)) {
        try { await database.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`).run(); }
        catch (error) {
          if (!(error instanceof Error) || !error.message.toLocaleLowerCase().includes("duplicate column")) throw error;
        }
      }
    }
  }
  schemaReady = true;
}

function clean(value: unknown, max = 240) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
}

export function normalizeProductCode(value: string) {
  return clean(value, 80).toLocaleUpperCase();
}

export function yangonDate() {
  return new Date(Date.now() + 6.5 * 60 * 60 * 1_000).toISOString().slice(0, 10);
}

export function sixMonthWindowStart(asOfDate: string) {
  const [year, month, day] = asOfDate.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1, 1));
  target.setUTCMonth(target.getUTCMonth() - 6);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

function actualProduct(item: typeof saleOrderItems.$inferSelect) {
  const substituted = item.substitutionStatus === "confirmed" && Boolean(item.substituteProductName);
  const quantity = substituted && item.substituteQuantity > 0
    ? item.substituteQuantity
    : item.checkedQuantity >= 0
      ? item.checkedQuantity
      : item.pickedQuantity > 0
        ? item.pickedQuantity
        : item.quantity;
  return {
    productCode: normalizeProductCode(substituted ? item.substituteProductCode : item.matchedProductCode || item.originalProductCode),
    productName: clean(substituted ? item.substituteProductName : item.matchedProductName || item.originalDescription, 180),
    quantity: Math.max(0, quantity),
  };
}

export async function refreshProductCustomerCounts6m(actor = "System • Daily 10:00 AM", asOfDate = yangonDate()) {
  await ensureProductCustomerCountSchema();
  const db = getDb();
  const windowStart = sixMonthWindowStart(asOfDate);
  const [firstOrder] = await db.select({ orderDate: orders.orderDate }).from(orders).orderBy(asc(orders.orderDate), asc(orders.id)).limit(1);
  const [lastOrder] = await db.select({ orderDate: orders.orderDate }).from(orders).orderBy(desc(orders.orderDate), desc(orders.id)).limit(1);
  const sourceStartDate = firstOrder?.orderDate || "";
  const sourceEndDate = lastOrder?.orderDate || "";
  const historyComplete = Boolean(sourceStartDate && sourceStartDate <= windowStart);
  const [run] = await db.insert(productCustomerCountRuns).values({
    asOfDate,
    windowStart,
    windowEnd: asOfDate,
    sourceStartDate,
    sourceEndDate,
    historyComplete,
    status: "processing",
    triggeredBy: actor,
    isActive: false,
  }).returning();

  try {
    const saleOrders = (await db.select({
      id: orders.id,
      orderDate: orders.orderDate,
      customerKey: orders.customerKey,
      voucherAmount: orders.voucherAmount,
      dispatchStatus: orders.dispatchStatus,
    }).from(orders).where(gte(orders.orderDate, windowStart)).orderBy(asc(orders.orderDate), asc(orders.id)))
      .filter((order) => order.orderDate <= asOfDate && order.voucherAmount > 0 && order.dispatchStatus !== "returned" && Boolean(order.customerKey));

    const itemRows: (typeof saleOrderItems.$inferSelect)[] = [];
    for (let offset = 0; offset < saleOrders.length; offset += 80) {
      const ids = saleOrders.slice(offset, offset + 80).map((order) => order.id);
      if (ids.length) itemRows.push(...await db.select().from(saleOrderItems).where(inArray(saleOrderItems.orderId, ids)));
    }
    const orderMap = new Map(saleOrders.map((order) => [order.id, order]));
    const metrics = new Map<string, { productCode: string; productName: string; customers: Set<string>; orders: Set<number>; lastSaleDate: string }>();
    for (const row of itemRows) {
      const order = orderMap.get(row.orderId);
      const item = actualProduct(row);
      if (!order || !item.productCode || !item.productName || item.quantity <= 0 || ["unavailable", "stock_out", "pending"].includes(row.fulfillmentStatus)) continue;
      const metric = metrics.get(item.productCode) || { productCode: item.productCode, productName: item.productName, customers: new Set<string>(), orders: new Set<number>(), lastSaleDate: "" };
      metric.customers.add(order.customerKey);
      metric.orders.add(order.id);
      metric.productName = item.productName || metric.productName;
      if (!metric.lastSaleDate || order.orderDate > metric.lastSaleDate) metric.lastSaleDate = order.orderDate;
      metrics.set(item.productCode, metric);
    }

    const masterProducts = await db.select({ productCode: productMaster.productCode, productName: productMaster.productName }).from(productMaster).orderBy(asc(productMaster.productName));
    for (const product of masterProducts) {
      const productCode = normalizeProductCode(product.productCode);
      if (!productCode) continue;
      if (!metrics.has(productCode)) metrics.set(productCode, { productCode, productName: clean(product.productName, 180), customers: new Set<string>(), orders: new Set<number>(), lastSaleDate: "" });
    }

    const refreshedAt = new Date().toISOString();
    const values = [...metrics.values()].sort((left, right) => left.productName.localeCompare(right.productName)).map((metric) => {
      const decision = classifyPurchaseApproval({ productCode: metric.productCode, customerCount6m: metric.customers.size, historyComplete });
      return {
        runId: run.id,
        productCode: metric.productCode,
        productName: metric.productName,
        uniqueCustomerCount: metric.customers.size,
        sourceOrderCount: metric.orders.size,
        lastSaleDate: metric.lastSaleDate,
        windowStart,
        windowEnd: asOfDate,
        historyComplete,
        autoApprovalEligible: decision.autoApprove,
        refreshedAt,
      };
    });
    for (let offset = 0; offset < values.length; offset += 8) {
      await db.insert(productCustomerCounts6m).values(values.slice(offset, offset + 8));
    }
    const activeRuns = await db.select({ id: productCustomerCountRuns.id }).from(productCustomerCountRuns).where(eq(productCustomerCountRuns.isActive, true));
    for (const active of activeRuns) await db.update(productCustomerCountRuns).set({ isActive: false }).where(eq(productCustomerCountRuns.id, active.id));
    await db.update(productCustomerCountRuns).set({ status: "completed", productCount: values.length, isActive: true, completedAt: refreshedAt }).where(eq(productCustomerCountRuns.id, run.id));
    return { runId: run.id, asOfDate, windowStart, windowEnd: asOfDate, sourceStartDate, sourceEndDate, historyComplete, productCount: values.length, qualifyingOrders: saleOrders.length, status: "completed" as const, refreshedAt };
  } catch (error) {
    await db.update(productCustomerCountRuns).set({ status: "failed", completedAt: new Date().toISOString() }).where(eq(productCustomerCountRuns.id, run.id));
    throw error;
  }
}

export async function ensureProductCustomerCountsFresh(actor = "System") {
  await ensureProductCustomerCountSchema();
  const db = getDb();
  const today = yangonDate();
  const [active] = await db.select().from(productCustomerCountRuns).where(eq(productCustomerCountRuns.isActive, true)).orderBy(desc(productCustomerCountRuns.id)).limit(1);
  return active?.status === "completed" && active.asOfDate === today
    ? { runId: active.id, asOfDate: active.asOfDate, windowStart: active.windowStart, windowEnd: active.windowEnd, sourceStartDate: active.sourceStartDate, sourceEndDate: active.sourceEndDate, historyComplete: active.historyComplete, productCount: active.productCount, status: "completed" as const, refreshedAt: active.completedAt }
    : refreshProductCustomerCounts6m(actor, today);
}

export async function activeProductCustomerCountsByCode(codes: string[]) {
  await ensureProductCustomerCountSchema();
  const db = getDb();
  const [active] = await db.select().from(productCustomerCountRuns).where(eq(productCustomerCountRuns.isActive, true)).orderBy(desc(productCustomerCountRuns.id)).limit(1);
  const map = new Map<string, CountRow>();
  if (!active) return { run: null, map };
  const normalized = [...new Set(codes.map(normalizeProductCode).filter(Boolean))];
  for (let offset = 0; offset < normalized.length; offset += 80) {
    const page = await db.select().from(productCustomerCounts6m).where(and(
      eq(productCustomerCounts6m.runId, active.id),
      inArray(productCustomerCounts6m.productCode, normalized.slice(offset, offset + 80)),
    ));
    for (const row of page) map.set(row.productCode, row);
  }
  return { run: active, map };
}

export async function listActiveProductCustomerCounts() {
  await ensureProductCustomerCountSchema();
  const db = getDb();
  const [run] = await db.select().from(productCustomerCountRuns).where(eq(productCustomerCountRuns.isActive, true)).orderBy(desc(productCustomerCountRuns.id)).limit(1);
  const rows = run ? await db.select().from(productCustomerCounts6m).where(eq(productCustomerCounts6m.runId, run.id)).orderBy(asc(productCustomerCounts6m.productName)) : [];
  return { run: run || null, rows };
}
