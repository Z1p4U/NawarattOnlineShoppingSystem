import { getAppUser } from "../../../lib/app-user";
import { recordAuditLog } from "../../../lib/audit-log";
import { listActiveProductCustomerCounts, refreshProductCustomerCounts6m } from "../../../lib/product-customer-count";

export async function GET() {
  const user = await getAppUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await listActiveProductCustomerCounts();
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Customer Count report failed" }, { status: 500 });
  }
}

export async function POST() {
  const user = await getAppUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return Response.json({ error: "Admin သာ Customer Count ကို Manual Refresh လုပ်နိုင်ပါသည်" }, { status: 403 });
  try {
    const result = await refreshProductCustomerCounts6m(`${user.displayName} • Manual Refresh`);
    await recordAuditLog(user, {
      action: "product_customer_count_6m_refreshed",
      entityType: "management_report",
      entityId: result.runId,
      summary: `${result.windowStart} to ${result.windowEnd} • ${result.productCount} Products • History ${result.historyComplete ? "Complete" : "Incomplete"}`,
    });
    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Customer Count refresh failed" }, { status: 500 });
  }
}
