"use client";

import { CheckCircle2, FileSpreadsheet, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

type CountRow = {
  id: number;
  productCode: string;
  productName: string;
  uniqueCustomerCount: number;
  sourceOrderCount: number;
  lastSaleDate: string;
  windowStart: string;
  windowEnd: string;
  historyComplete: boolean;
  autoApprovalEligible: boolean;
  refreshedAt: string;
};

type CountRun = {
  id: number;
  asOfDate: string;
  windowStart: string;
  windowEnd: string;
  sourceStartDate: string;
  sourceEndDate: string;
  historyComplete: boolean;
  productCount: number;
  status: string;
  completedAt: string;
};

export default function ProductCustomerCountReport({ isAdmin, notify }: { isAdmin: boolean; notify: (message: string) => void }) {
  const [rows, setRows] = useState<CountRow[]>([]);
  const [run, setRun] = useState<CountRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "auto" | "manual" | "incomplete">("all");
  const [sort, setSort] = useState<"count-desc" | "count-asc" | "name-asc">("count-desc");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/product-customer-counts", { cache: "no-store" });
      const data = await response.json() as { error?: string; rows?: CountRow[]; run?: CountRun | null };
      if (!response.ok) throw new Error(data.error || "Customer Count report load failed");
      setRows(data.rows || []);
      setRun(data.run || null);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Customer Count report load failed");
    } finally { setLoading(false); }
  }, [notify]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      const matchesText = !needle || `${row.productCode} ${row.productName}`.toLocaleLowerCase().includes(needle);
      const matchesFilter = filter === "all" || filter === "auto" && row.autoApprovalEligible || filter === "manual" && !row.autoApprovalEligible || filter === "incomplete" && !row.historyComplete;
      return matchesText && matchesFilter;
    }).sort((left, right) => sort === "name-asc" ? left.productName.localeCompare(right.productName) : sort === "count-asc" ? left.uniqueCustomerCount - right.uniqueCustomerCount || left.productName.localeCompare(right.productName) : right.uniqueCustomerCount - left.uniqueCustomerCount || left.productName.localeCompare(right.productName));
  }, [filter, query, rows, sort]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 10));
  const safePage = Math.min(page, pageCount);
  const visible = filtered.slice((safePage - 1) * 10, safePage * 10);

  async function refresh() {
    if (!isAdmin || refreshing) return;
    setRefreshing(true);
    try {
      const response = await fetch("/api/product-customer-counts", { method: "POST" });
      const data = await response.json() as { error?: string; productCount?: number };
      if (!response.ok) throw new Error(data.error || "Customer Count refresh failed");
      notify(`Customer Count (6M) ${data.productCount || 0} Products Refresh ပြီးပါပြီ`);
      await load();
    } catch (error) { notify(error instanceof Error ? error.message : "Customer Count refresh failed"); }
    finally { setRefreshing(false); }
  }

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Product Customer Count (6M)"],
      ["Window", run ? `${run.windowStart} to ${run.windowEnd}` : "—"],
      ["Source Coverage", run ? `${run.sourceStartDate || "—"} to ${run.sourceEndDate || "—"}` : "—"],
      ["History", run?.historyComplete ? "Complete" : "Incomplete — Manual confirmation required"],
      [],
      ["Product Code", "Product Name", "Customer Count (6M)", "Sale Orders", "Last Sale Date", "Approval", "History Complete", "Refreshed At"],
      ...filtered.map((row) => [row.productCode, row.productName, row.uniqueCustomerCount, row.sourceOrderCount, row.lastSaleDate || "", row.autoApprovalEligible ? "Auto Approved" : "Salesman Confirmation", row.historyComplete ? "Yes" : "No", row.refreshedAt]),
    ]);
    sheet["!cols"] = [{ wch: 18 }, { wch: 36 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 24 }, { wch: 18 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(workbook, sheet, "Customer Count 6M");
    XLSX.writeFile(workbook, `Nawaratt_Product_Customer_Count_6M_${run?.asOfDate || "report"}.xlsx`);
    notify(`Customer Count (6M) Excel — ${filtered.length} Products ထုတ်ပြီးပါပြီ`);
  }

  return <div className="product-customer-count-report">
    <div className={`customer-count-coverage ${run?.historyComplete ? "complete" : "incomplete"}`}>
      {run?.historyComplete ? <CheckCircle2 size={19} /> : <ShieldAlert size={19} />}
      <span><strong>{run?.historyComplete ? "Six-month history complete" : "Historical sales coverage incomplete"}</strong><small>{run ? `Source ${run.sourceStartDate || "—"} to ${run.sourceEndDate || "—"} • Window ${run.windowStart} to ${run.windowEnd}` : "Customer Count ကို Refresh လုပ်ရန်လိုသည်"}{!run?.historyComplete ? " • Auto approval disabled; Salesman confirmation required" : ""}</small></span>
    </div>
    <div className="customer-count-tools">
      <label><Search size={16} /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Product Code / Name ရှာရန်" /></label>
      <select value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter); setPage(1); }}><option value="all">All Products</option><option value="auto">Auto Approval Eligible</option><option value="manual">Salesman Confirmation</option><option value="incomplete">History Incomplete</option></select>
      <select value={sort} onChange={(event) => { setSort(event.target.value as typeof sort); setPage(1); }}><option value="count-desc">Customer Count အများဆုံး</option><option value="count-asc">Customer Count အနည်းဆုံး</option><option value="name-asc">Product A–Z</option></select>
      <button onClick={() => void exportExcel()} disabled={!filtered.length}><FileSpreadsheet size={15} />Excel</button>
      {isAdmin && <button onClick={() => void refresh()} disabled={refreshing}><RefreshCw className={refreshing ? "spin" : ""} size={15} />{refreshing ? "Refreshing…" : "Manual Refresh"}</button>}
    </div>
    <div className="customer-count-summary"><span><b>{filtered.length}</b> Products</span><span><b>{rows.filter((row) => row.autoApprovalEligible).length}</b> Auto Eligible</span><span><b>{rows.filter((row) => !row.autoApprovalEligible).length}</b> Manual</span><small>Last Refresh: {run?.completedAt || "—"}</small></div>
    {loading ? <div className="customer-count-empty">Loading…</div> : !visible.length ? <div className="customer-count-empty">Product data မရှိသေးပါ</div> : <div className="customer-count-table"><div className="head"><span>Product</span><span>Customer Count (6M)</span><span>Sale Orders</span><span>Last Sale</span><span>Approval</span></div>{visible.map((row) => <div key={row.id}><span><strong>{row.productName}</strong><small>{row.productCode}</small></span><b>{row.uniqueCustomerCount}</b><b>{row.sourceOrderCount}</b><span>{row.lastSaleDate || "—"}</span><em className={row.autoApprovalEligible ? "auto" : "manual"}>{row.autoApprovalEligible ? "Auto Approved" : !row.historyComplete ? "Manual • History" : "Salesman Confirm"}</em></div>)}</div>}
    {pageCount > 1 && <div className="customer-count-pagination"><button disabled={safePage <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button><span>Page {safePage} / {pageCount}</span><button disabled={safePage >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}>Next</button></div>}
  </div>;
}
