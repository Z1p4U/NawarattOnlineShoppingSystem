import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb } from "../db";
import {
  balanceAdjustments,
  customerOpeningBalances,
  customers,
  dailyOutstandingSnapshots,
  orderEvents,
  orders,
  paymentTransactions,
} from "../db/schema";
import { normalizeCustomerKey } from "./customer-directory";
import { getOperationalPeriod } from "./operational-period";

export type HistoricalOutstandingRow = {
  date: string;
  customerKey: string;
  customerName: string;
  township: string;
  salesperson: string;
  route: string;
  openingBalance: number;
  saleVrAmount: number;
  paymentAmount: number;
  adjustmentAmount: number;
  closingBalance: number;
  dataStatus: "complete" | "incomplete";
};

export type HistoricalTransaction = {
  id: string;
  date: string;
  customerKey: string;
  type: "opening" | "sale_vr" | "payment" | "adjustment";
  reference: string;
  amount: number;
  detail: string;
};

type CustomerMeta = { customerKey: string; customerName: string; township: string; salesperson: string; route: string };
type Movement = { opening: number; sale: number; payment: number; adjustment: number };

const APPROVAL_EVENT_TYPES = ["sale_approve", "salesman_review_approve"];

const SALE_USER_MAP: Record<string, string> = {
  ztk: "Zaw Tun Kyaw",
  zmml: "Zin Mg Mg Lin",
  mm: "Myo Min",
  hlks: "Htin Lin Kyaw Swar",
  akz: "Aung Kyaw Zaw",
};

function myanmarDate(value = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Yangon" }).format(value);
}

function timestampDate(value: string) {
  const text = value?.trim();
  if (!text) return "";
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text) ? `${text.replace(" ", "T")}Z` : text;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? "" : myanmarDate(date);
}

function dateRange(start: string, end: string) {
  const dates: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const final = new Date(`${end}T00:00:00Z`);
  while (cursor <= final && dates.length < 367) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function movementKey(date: string, customerKey: string) {
  return `${date}\u0000${customerKey}`;
}

function addMovement(map: Map<string, Movement>, date: string, customerKey: string, field: keyof Movement, amount: number) {
  const key = movementKey(date, customerKey);
  const current = map.get(key) || { opening: 0, sale: 0, payment: 0, adjustment: 0 };
  current[field] += amount;
  map.set(key, current);
}

export function salespersonForUser(displayName: string) {
  return SALE_USER_MAP[displayName.trim().toLocaleLowerCase()] || displayName;
}

export async function calculateOutstandingHistory(startDate: string, endDate: string) {
  const db = getDb();
  const { officialStartDate } = await getOperationalPeriod();
  const today = myanmarDate();
  const safeStart = startDate < officialStartDate ? officialStartDate : startDate;
  const safeEnd = endDate > today ? today : endDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(safeStart) || !/^\d{4}-\d{2}-\d{2}$/.test(safeEnd) || safeStart > safeEnd) {
    throw new Error("Historical report date range is invalid");
  }

  const [customerRows, openingRows, orderRows, paymentRows, adjustmentRows, approvalEvents] = await Promise.all([
    db.select().from(customers).orderBy(asc(customers.customerName)),
    db.select().from(customerOpeningBalances).where(gte(customerOpeningBalances.asOfDate, officialStartDate)),
    db.select().from(orders).where(gte(orders.orderDate, officialStartDate)),
    db.select().from(paymentTransactions).where(gte(paymentTransactions.paymentDate, officialStartDate)),
    db.select().from(balanceAdjustments).where(gte(balanceAdjustments.adjustmentDate, officialStartDate)),
    db.select().from(orderEvents).where(inArray(orderEvents.eventType, APPROVAL_EVENT_TYPES)).orderBy(asc(orderEvents.createdAt), asc(orderEvents.id)),
  ]);

  const meta = new Map<string, CustomerMeta>();
  for (const customer of customerRows) {
    const canonical = normalizeCustomerKey(customer.customerName, customer.township);
    if (!meta.has(canonical) || customer.active) {
      meta.set(canonical, { customerKey: canonical, customerName: customer.customerName, township: customer.township, salesperson: customer.salesperson || "Admin", route: customer.route || "" });
    }
  }
  const resolveKey = (item: { customerKey?: string; customerName: string; township: string }) => {
    // Finance currently groups balances by normalized Customer Name + Township.
    // Use the same identity here so legacy duplicate customer-master keys do not
    // split one customer's payments and vouchers into separate ledgers.
    return normalizeCustomerKey(item.customerName, item.township);
  };
  const ensureMeta = (item: { customerKey?: string; customerName: string; township: string; salesperson?: string; route?: string }) => {
    const key = resolveKey(item);
    const existing = meta.get(key);
    if (!existing) meta.set(key, { customerKey: key, customerName: item.customerName, township: item.township, salesperson: item.salesperson || "Admin", route: item.route || "" });
    else if (item.salesperson && existing.salesperson === "Admin") existing.salesperson = item.salesperson;
    if (item.route && !existing?.route) (existing || meta.get(key)!).route = item.route;
    return key;
  };

  const movements = new Map<string, Movement>();
  const transactions: HistoricalTransaction[] = [];
  const sourceBalances = new Map<string, number>();
  const historicalBalances = new Map<string, number>();
  const effectivePaidTargets = new Map<string, number>();
  const incompleteKeys = new Set<string>();
  const approvalDateByOrder = new Map<number, string>();
  let recoveredApprovalEvents = 0;
  let excludedLegacyPaymentAmount = 0;

  for (const event of approvalEvents) {
    if (!approvalDateByOrder.has(event.orderId)) {
      const eventDate = timestampDate(event.createdAt);
      if (eventDate) approvalDateByOrder.set(event.orderId, eventDate);
    }
  }

  for (const row of openingRows) {
    const key = ensureMeta(row);
    addMovement(movements, row.asOfDate, key, "opening", row.openingOutstanding);
    sourceBalances.set(key, (sourceBalances.get(key) || 0) + row.openingOutstanding - row.paidAmount);
    effectivePaidTargets.set(key, (effectivePaidTargets.get(key) || 0) + row.paidAmount);
    historicalBalances.set(key, (historicalBalances.get(key) || 0) + row.openingOutstanding);
    transactions.push({ id: `opening-${row.id}`, date: row.asOfDate, customerKey: key, type: "opening", reference: "Opening Amount", amount: row.openingOutstanding, detail: row.note || "Opening Outstanding" });
  }

  for (const order of orderRows) {
    const key = ensureMeta(order);
    if (order.voucherStatus === "updated") {
      sourceBalances.set(key, (sourceBalances.get(key) || 0) + order.voucherAmount - order.paidAmount);
      effectivePaidTargets.set(key, (effectivePaidTargets.get(key) || 0) + order.paidAmount);
    }
    const storedPostingDate = order.saleApprovedAt ? timestampDate(order.saleApprovedAt) : "";
    const recoveredPostingDate = approvalDateByOrder.get(order.id) || "";
    const postingDate = storedPostingDate || recoveredPostingDate;
    if (!storedPostingDate && recoveredPostingDate && order.voucherStatus === "updated") recoveredApprovalEvents += 1;
    if (order.voucherStatus === "updated" && order.voucherAmount !== 0 && !postingDate) incompleteKeys.add(key);
    if (order.voucherStatus !== "updated" || !postingDate || postingDate < officialStartDate) continue;
    addMovement(movements, postingDate, key, "sale", order.voucherAmount);
    historicalBalances.set(key, (historicalBalances.get(key) || 0) + order.voucherAmount);
    transactions.push({ id: `order-${order.id}`, date: postingDate, customerKey: key, type: "sale_vr", reference: order.orderNo, amount: order.voucherAmount, detail: `${order.salesperson} • ${order.route} • Sale Men Approved / Delivery Ready` });
  }

  const remainingEffectivePaid = new Map(effectivePaidTargets);
  const sortedPayments = [...paymentRows].sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.id - b.id);
  for (const payment of sortedPayments) {
    const key = ensureMeta(payment);
    const remaining = remainingEffectivePaid.get(key) || 0;
    const appliedAmount = Math.min(payment.amount, remaining);
    excludedLegacyPaymentAmount += payment.amount - appliedAmount;
    if (appliedAmount <= 0) continue;
    remainingEffectivePaid.set(key, remaining - appliedAmount);
    addMovement(movements, payment.paymentDate, key, "payment", appliedAmount);
    historicalBalances.set(key, (historicalBalances.get(key) || 0) - appliedAmount);
    const allocationNote = appliedAmount < payment.amount ? ` • ${appliedAmount.toLocaleString()} of ${payment.amount.toLocaleString()} applied` : "";
    transactions.push({ id: `payment-${payment.id}`, date: payment.paymentDate, customerKey: key, type: "payment", reference: payment.orderId ? `Order #${payment.orderId}` : "Customer Payment", amount: -appliedAmount, detail: `${payment.method === "cash" ? "Cash" : "Banking"} • ${payment.enteredBy}${allocationNote}` });
  }

  for (const [key, remaining] of remainingEffectivePaid) {
    if (remaining > 0) incompleteKeys.add(key);
  }

  for (const adjustment of adjustmentRows) {
    const [adjustmentName = adjustment.customerKey, adjustmentTownship = ""] = adjustment.customerKey.split("|||");
    const key = normalizeCustomerKey(adjustmentName, adjustmentTownship);
    if (!meta.has(key)) meta.set(key, { customerKey: key, customerName: key.split("|||")[0] || key, township: key.split("|||")[1] || "", salesperson: "Admin", route: "" });
    addMovement(movements, adjustment.adjustmentDate, key, "adjustment", adjustment.amount);
    sourceBalances.set(key, (sourceBalances.get(key) || 0) + adjustment.amount);
    historicalBalances.set(key, (historicalBalances.get(key) || 0) + adjustment.amount);
    transactions.push({ id: `adjustment-${adjustment.id}`, date: adjustment.adjustmentDate, customerKey: key, type: "adjustment", reference: adjustment.reversalOf ? "Adjustment Reversal" : "Finance Adjustment", amount: adjustment.amount, detail: adjustment.reason });
  }

  for (const key of new Set([...sourceBalances.keys(), ...historicalBalances.keys()])) {
    if ((sourceBalances.get(key) || 0) !== (historicalBalances.get(key) || 0)) incompleteKeys.add(key);
  }

  const dates = dateRange(officialStartDate, safeEnd);
  const running = new Map<string, number>();
  const requestedRows: HistoricalOutstandingRow[] = [];
  for (const date of dates) {
    for (const [key, customer] of meta) {
      const movement = movements.get(movementKey(date, key)) || { opening: 0, sale: 0, payment: 0, adjustment: 0 };
      const prior = running.get(key) || 0;
      const openingBalance = prior + movement.opening;
      const closingBalance = openingBalance + movement.sale - movement.payment + movement.adjustment;
      running.set(key, closingBalance);
      if (date < safeStart) continue;
      const hasActivity = movement.opening !== 0 || movement.sale !== 0 || movement.payment !== 0 || movement.adjustment !== 0;
      if (!hasActivity && openingBalance === 0 && closingBalance === 0) continue;
      requestedRows.push({
        date,
        ...customer,
        openingBalance,
        saleVrAmount: movement.sale,
        paymentAmount: movement.payment,
        adjustmentAmount: movement.adjustment,
        closingBalance,
        dataStatus: incompleteKeys.has(key) ? "incomplete" : "complete",
      });
    }
  }

  return {
    rows: requestedRows,
    transactions: transactions.filter((item) => item.date >= safeStart && item.date <= safeEnd),
    meta: {
      officialStartDate,
      today,
      startDate: safeStart,
      endDate: safeEnd,
      dataStatus: incompleteKeys.size ? "incomplete" as const : "complete" as const,
      incompleteCustomerKeys: [...incompleteKeys],
      recognitionRule: "Sale Men Approved / Delivered Ready posting date • Asia/Yangon end-of-day",
      repairSummary: { recoveredApprovalEvents, excludedLegacyPaymentAmount },
    },
  };
}

export async function persistHistoricalSnapshots(rows: HistoricalOutstandingRow[], today: string) {
  const historicalRows = rows.filter((row) => row.date < today);
  if (!historicalRows.length) return 0;
  const db = getDb();
  const calculatedAt = new Date().toISOString();
  let saved = 0;
  for (let offset = 0; offset < historicalRows.length; offset += 20) {
    const chunk = historicalRows.slice(offset, offset + 20);
    const statements = chunk.map((row) => db.insert(dailyOutstandingSnapshots).values({
      snapshotDate: row.date,
      customerKey: row.customerKey,
      customerName: row.customerName,
      township: row.township,
      salesperson: row.salesperson,
      route: row.route,
      openingBalance: row.openingBalance,
      saleVrAmount: row.saleVrAmount,
      paymentAmount: row.paymentAmount,
      adjustmentAmount: row.adjustmentAmount,
      closingBalance: row.closingBalance,
      dataStatus: row.dataStatus,
      calculatedAt,
    }).onConflictDoUpdate({
      target: [dailyOutstandingSnapshots.snapshotDate, dailyOutstandingSnapshots.customerKey],
      set: {
        customerName: row.customerName, township: row.township, salesperson: row.salesperson, route: row.route,
        openingBalance: row.openingBalance, saleVrAmount: row.saleVrAmount, paymentAmount: row.paymentAmount,
        adjustmentAmount: row.adjustmentAmount, closingBalance: row.closingBalance, dataStatus: row.dataStatus, calculatedAt,
      },
    }));
    await db.batch(statements as [any, ...any[]]);
    saved += chunk.length;
  }
  return saved;
}

export async function snapshotRows(startDate: string, endDate: string) {
  return getDb().select().from(dailyOutstandingSnapshots)
    .where(and(gte(dailyOutstandingSnapshots.snapshotDate, startDate), lte(dailyOutstandingSnapshots.snapshotDate, endDate)))
    .orderBy(asc(dailyOutstandingSnapshots.snapshotDate), asc(dailyOutstandingSnapshots.customerName));
}
