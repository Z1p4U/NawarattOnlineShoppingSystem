import { calculateOutstandingHistory, persistHistoricalSnapshots, salespersonForUser } from "../../../lib/outstanding-history";
import { getAppUser, roleAllowed } from "../../../lib/app-user";
import { recordAuditLog } from "../../../lib/audit-log";

const MAX_COMPARISON_DAYS = 31;

function cleanDate(value: string | null) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value! : "";
}

function dayCount(start: string, end: string) {
  return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

function accessibleRows<T extends { salesperson: string }>(rows: T[], user: NonNullable<Awaited<ReturnType<typeof getAppUser>>>) {
  if (user.role !== "sale") return rows;
  const salesperson = salespersonForUser(user.displayName);
  return rows.filter((row) => row.salesperson === salesperson);
}

export async function GET(request: Request) {
  const user = await getAppUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!roleAllowed(user.role, ["finance", "sale"])) return Response.json({ error: "Admin, Finance နှင့် Sale Team သာ ကြည့်နိုင်ပါသည်" }, { status: 403 });
  try {
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") || "single";
    const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Yangon" }).format(new Date());
    const date = cleanDate(url.searchParams.get("date")) || today;
    const startDate = cleanDate(url.searchParams.get("startDate")) || date;
    const endDate = cleanDate(url.searchParams.get("endDate")) || date;
    if (startDate > endDate) return Response.json({ error: "Start Date သည် End Date ထက် မကျော်ရပါ" }, { status: 400 });
    if (mode === "comparison" && dayCount(startDate, endDate) > MAX_COMPARISON_DAYS) return Response.json({ error: `Date Comparison ကို ${MAX_COMPARISON_DAYS} ရက်အတွင်းသာ ရွေးပါ` }, { status: 400 });
    const result = await calculateOutstandingHistory(mode === "single" ? date : startDate, mode === "single" ? date : endDate);
    const visibleRows = accessibleRows(result.rows, user);
    const visibleKeys = new Set(visibleRows.map((row) => row.customerKey));
    const visibleTransactions = result.transactions.filter((item) => visibleKeys.has(item.customerKey));
    // Past dates are materialized idempotently whenever the report is read.
    // Today remains real-time and is never served from a stale snapshot.
    await persistHistoricalSnapshots(visibleRows, result.meta.today);
    return Response.json({ rows: visibleRows, transactions: visibleTransactions, meta: { ...result.meta, dataStatus: visibleRows.some((row) => row.dataStatus === "incomplete") ? "incomplete" : "complete" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Historical Outstanding report could not be loaded";
    return Response.json({ error: message.includes("no such table") ? "Historical report database is preparing. Please refresh after deployment completes." : message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getAppUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return Response.json({ error: "Admin သာ Historical Snapshot Recalculate လုပ်နိုင်ပါသည်" }, { status: 403 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const startDate = cleanDate(String(body.startDate || ""));
    const endDate = cleanDate(String(body.endDate || ""));
    if (!startDate || !endDate || startDate > endDate) return Response.json({ error: "Recalculation Date Range ကို စစ်ပါ" }, { status: 400 });
    const result = await calculateOutstandingHistory(startDate, endDate);
    const saved = await persistHistoricalSnapshots(result.rows, result.meta.today);
    await recordAuditLog(user, { action: "historical_outstanding_recalculated", entityType: "daily_outstanding_snapshot", summary: `${startDate} → ${endDate} • ${saved} customer-day snapshots` });
    return Response.json({ saved, meta: result.meta });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Historical Snapshot Recalculation failed" }, { status: 500 });
  }
}
