"use client";

import { FileSpreadsheet, Printer, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type AppRole = "admin" | "sale" | "warehouse" | "purchase" | "delivery" | "finance" | "viewer";
type View = "single" | "comparison" | "ledger";
type HistoryRow = {
  date: string; customerKey: string; customerName: string; township: string; salesperson: string; route: string;
  openingBalance: number; saleVrAmount: number; paymentAmount: number; adjustmentAmount: number; closingBalance: number;
  dataStatus: "complete" | "incomplete";
};
type Transaction = { id: string; date: string; customerKey: string; type: "opening" | "sale_vr" | "payment" | "adjustment"; reference: string; amount: number; detail: string };
type HistoryResponse = {
  rows: HistoryRow[];
  transactions: Transaction[];
  meta: { officialStartDate: string; today: string; startDate: string; endDate: string; dataStatus: "complete" | "incomplete"; recognitionRule: string };
};

const SALE_PEOPLE = ["Zaw Tun Kyaw", "Zin Mg Mg Lin", "Myo Min", "Htin Lin Kyaw Swar", "Aung Kyaw Zaw", "Admin"];
const TEAM_A = new Set(["Zin Mg Mg Lin", "Myo Min", "Htin Lin Kyaw Swar", "Aung Kyaw Zaw"]);
const TEAM_B = new Set(["Admin", "Zaw Tun Kyaw"]);
const money = (value: number) => new Intl.NumberFormat("en-US").format(value || 0);
const localToday = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Yangon" }).format(new Date());
const shiftDate = (value: string, days: number) => { const date = new Date(`${value}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };

export default function HistoricalOutstandingReport({ role, notify }: { role: AppRole; notify: (message: string) => void }) {
  const today = localToday();
  const [view, setView] = useState<View>("single");
  const [singleDate, setSingleDate] = useState(today);
  const [startDate, setStartDate] = useState(shiftDate(today, -6));
  const [endDate, setEndDate] = useState(today);
  const [customerKey, setCustomerKey] = useState("");
  const [query, setQuery] = useState("");
  const [team, setTeam] = useState<"All" | "A" | "B">("All");
  const [salesperson, setSalesperson] = useState("All");
  const [route, setRoute] = useState("All");
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams({ mode: view === "single" ? "single" : view, date: singleDate, startDate, endDate });
      const response = await fetch(`/api/historical-outstanding?${params}`, { cache: "no-store" });
      const body = await response.json() as HistoryResponse & { error?: string };
      if (!response.ok) throw new Error(body.error || "Historical report load failed");
      setData(body);
      if (!customerKey && body.rows[0]) setCustomerKey(body.rows[0].customerKey);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Historical report load failed");
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, [view, singleDate, startDate, endDate]);

  const customerOptions = useMemo(() => {
    const map = new Map<string, HistoryRow>();
    for (const row of data?.rows || []) if (!map.has(row.customerKey)) map.set(row.customerKey, row);
    return [...map.values()].sort((a, b) => a.customerName.localeCompare(b.customerName));
  }, [data]);
  const routeOptions = useMemo(() => [...new Set(customerOptions.map((row) => row.route).filter(Boolean))].sort(), [customerOptions]);
  const visibleSalespeople = team === "A" ? SALE_PEOPLE.filter((name) => TEAM_A.has(name)) : team === "B" ? SALE_PEOPLE.filter((name) => TEAM_B.has(name)) : SALE_PEOPLE;
  const filteredRows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (data?.rows || []).filter((row) => {
      if (needle && !`${row.customerName} ${row.township}`.toLocaleLowerCase().includes(needle)) return false;
      if (team === "A" && !TEAM_A.has(row.salesperson)) return false;
      if (team === "B" && !TEAM_B.has(row.salesperson)) return false;
      if (salesperson !== "All" && row.salesperson !== salesperson) return false;
      if (route !== "All" && row.route !== route) return false;
      return true;
    });
  }, [data, query, route, salesperson, team]);
  const singleRows = useMemo(() => filteredRows.filter((row) => row.date === singleDate), [filteredRows, singleDate]);
  const dates = useMemo(() => [...new Set(filteredRows.map((row) => row.date))].sort(), [filteredRows]);
  const comparisonRows = useMemo(() => {
    const map = new Map<string, { meta: HistoryRow; balances: Record<string, number> }>();
    for (const row of filteredRows) {
      const item = map.get(row.customerKey) || { meta: row, balances: {} };
      item.balances[row.date] = row.closingBalance;
      map.set(row.customerKey, item);
    }
    return [...map.values()].map((item) => ({ ...item, change: (item.balances[dates.at(-1) || ""] || 0) - (item.balances[dates[0] || ""] || 0) })).sort((a, b) => b.change - a.change);
  }, [dates, filteredRows]);
  const ledgerRows = useMemo(() => filteredRows.filter((row) => row.customerKey === customerKey).sort((a, b) => a.date.localeCompare(b.date)), [customerKey, filteredRows]);
  const ledgerTransactions = useMemo(() => (data?.transactions || []).filter((item) => item.customerKey === customerKey), [customerKey, data]);
  const totals = useMemo(() => singleRows.reduce((sum, row) => ({ opening: sum.opening + row.openingBalance, sale: sum.sale + row.saleVrAmount, payment: sum.payment + row.paymentAmount, adjustment: sum.adjustment + row.adjustmentAmount, closing: sum.closing + row.closingBalance }), { opening: 0, sale: 0, payment: 0, adjustment: 0, closing: 0 }), [singleRows]);

  async function exportExcel() {
    if (!data) return;
    const XLSX = await import("xlsx");
    const rows = view === "single"
      ? [["Customer", "Township", "Sale Man", "Route", "Opening Balance", "Daily Sale VR", "Daily Payment", "Finance Adjustment", "Closing Outstanding", "Data Status"], ...singleRows.map((row) => [row.customerName, row.township, row.salesperson, row.route, row.openingBalance, row.saleVrAmount, row.paymentAmount, row.adjustmentAmount, row.closingBalance, row.dataStatus])]
      : view === "comparison"
        ? [["Customer", "Township", "Sale Man", ...dates, "Balance Change", "Data Status"], ...comparisonRows.map((row) => [row.meta.customerName, row.meta.township, row.meta.salesperson, ...dates.map((date) => row.balances[date] || 0), row.change, row.meta.dataStatus])]
        : [["Date", "Opening Balance", "Sale VR", "Payment", "Adjustment", "Closing Outstanding", "Data Status"], ...ledgerRows.map((row) => [row.date, row.openingBalance, row.saleVrAmount, row.paymentAmount, row.adjustmentAmount, row.closingBalance, row.dataStatus])];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), view === "single" ? "Single Date" : view === "comparison" ? "Comparison" : "Customer Ledger");
    if (view === "ledger") XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Date", "Type", "Reference", "Amount", "Detail"], ...ledgerTransactions.map((item) => [item.date, item.type, item.reference, item.amount, item.detail])]), "Transactions");
    XLSX.writeFile(workbook, `Nawaratt_Historical_Outstanding_${view}_${view === "single" ? singleDate : `${startDate}_${endDate}`}.xlsx`);
    notify("Historical Outstanding Excel ထုတ်ပြီးပါပြီ");
  }

  async function recalculate() {
    setRecalculating(true);
    try {
      const response = await fetch("/api/historical-outstanding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ startDate: view === "single" ? singleDate : startDate, endDate: view === "single" ? singleDate : endDate }) });
      const body = await response.json() as { saved?: number; error?: string };
      if (!response.ok) throw new Error(body.error || "Recalculation failed");
      notify(`${body.saved || 0} Historical Snapshots ပြန်လည်တွက်ချက်ပြီးပါပြီ`);
      await load();
    } catch (error) { notify(error instanceof Error ? error.message : "Recalculation failed"); }
    finally { setRecalculating(false); }
  }

  return <div className="historical-outstanding" id="historical-outstanding-report">
    <div className="historical-report-toolbar">
      <div className="historical-view-tabs"><button className={view === "single" ? "active" : ""} onClick={() => setView("single")}>Single Date</button><button className={view === "comparison" ? "active" : ""} onClick={() => setView("comparison")}>Date Comparison</button><button className={view === "ledger" ? "active" : ""} onClick={() => setView("ledger")}>Customer Ledger</button></div>
      <div className="historical-actions"><button onClick={() => void exportExcel()} disabled={!data || loading}><FileSpreadsheet size={16} />Excel</button><button onClick={() => window.print()} disabled={!data || loading}><Printer size={16} />PDF / Print</button>{role === "admin" && <button onClick={() => void recalculate()} disabled={recalculating}><RefreshCw size={16} className={recalculating ? "spin" : ""} />Recalculate</button>}</div>
    </div>
    <div className="historical-date-filters">
      {view === "single" ? <label><span>Historical Date</span><input type="date" value={singleDate} max={today} onChange={(event) => setSingleDate(event.target.value)} /></label> : <><label><span>Start Date</span><input type="date" value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} /></label><label><span>End Date</span><input type="date" value={endDate} min={startDate} max={today} onChange={(event) => setEndDate(event.target.value)} /></label></>}
      {view === "ledger" && <label className="historical-customer-select"><span>Customer</span><select value={customerKey} onChange={(event) => setCustomerKey(event.target.value)}>{customerOptions.map((row) => <option value={row.customerKey} key={row.customerKey}>{row.customerName} • {row.township}</option>)}</select></label>}
      <label className="historical-search"><span>Customer Search</span><div><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Customer / Township" /></div></label>
      <label><span>Sale Team</span><select value={team} onChange={(event) => { const next = event.target.value as "All" | "A" | "B"; setTeam(next); setSalesperson("All"); }}><option value="All">All Teams</option><option value="A">Team A</option><option value="B">Team B</option></select></label>
      <label><span>Sale Men</span><select value={salesperson} onChange={(event) => setSalesperson(event.target.value)}><option value="All">All Sale Men</option>{visibleSalespeople.map((name) => <option key={name}>{name}</option>)}</select></label>
      <label><span>Route</span><select value={route} onChange={(event) => setRoute(event.target.value)}><option value="All">All Routes</option>{routeOptions.map((name) => <option key={name}>{name}</option>)}</select></label>
    </div>
    {data?.meta.dataStatus === "incomplete" && <div className="historical-incomplete"><ShieldAlert size={19} /><div><strong>Historical Data Incomplete</strong><span>Finance current balance နှင့် Historical transaction history မကိုက်သော Customer များကို Zero ဖြည့်မထားပါ။ “Incomplete” အဖြစ် သီးခြားပြထားပါသည်။</span></div></div>}
    <div className="historical-rule"><b>Recognition:</b> {data?.meta.recognitionRule || "Sale Men Approved / Delivery Ready"}<span>{loading ? "Loading…" : `${filteredRows.length} customer-day records`}</span></div>
    {view === "single" ? <div className="historical-table-wrap"><table><thead><tr><th>Customer</th><th>Sale Men</th><th>Route</th><th>Opening Balance</th><th>Daily Sale VR</th><th>Daily Payment</th><th>Finance Adjustment</th><th>Closing Outstanding</th><th>Status</th></tr></thead><tbody>{singleRows.length === 0 ? <tr><td colSpan={9}>ရွေးထားသောရက်အတွက် Data မရှိသေးပါ</td></tr> : singleRows.map((row) => <tr key={row.customerKey}><td><b>{row.customerName}</b><small>{row.township}</small></td><td>{row.salesperson}</td><td>{row.route || "—"}</td><td>{money(row.openingBalance)}</td><td>{money(row.saleVrAmount)}</td><td>{money(row.paymentAmount)}</td><td className={row.adjustmentAmount < 0 ? "negative" : ""}>{money(row.adjustmentAmount)}</td><td className="closing">{money(row.closingBalance)}</td><td><span className={`history-status ${row.dataStatus}`}>{row.dataStatus === "complete" ? "Complete" : "Incomplete"}</span></td></tr>)}</tbody><tfoot><tr><th colSpan={3}>Grand Total</th><th>{money(totals.opening)}</th><th>{money(totals.sale)}</th><th>{money(totals.payment)}</th><th>{money(totals.adjustment)}</th><th>{money(totals.closing)}</th><th /></tr></tfoot></table></div>
      : view === "comparison" ? <div className="historical-table-wrap comparison"><table><thead><tr><th>Customer</th><th>Sale Men</th>{dates.map((date) => <th key={date}>{date}</th>)}<th>Balance Change</th><th>Status</th></tr></thead><tbody>{comparisonRows.length === 0 ? <tr><td colSpan={dates.length + 4}>Comparison Data မရှိသေးပါ</td></tr> : comparisonRows.map((row) => <tr key={row.meta.customerKey}><td><b>{row.meta.customerName}</b><small>{row.meta.township}</small></td><td>{row.meta.salesperson}</td>{dates.map((date) => <td key={date}>{money(row.balances[date] || 0)}</td>)}<td className={row.change < 0 ? "negative" : row.change > 0 ? "positive" : ""}>{row.change > 0 ? "+" : ""}{money(row.change)}</td><td><span className={`history-status ${row.meta.dataStatus}`}>{row.meta.dataStatus === "complete" ? "Complete" : "Incomplete"}</span></td></tr>)}</tbody></table></div>
      : <><div className="historical-table-wrap"><table><thead><tr><th>Date</th><th>Opening Balance</th><th>Sale VR</th><th>Payment</th><th>Adjustment</th><th>Closing Outstanding</th><th>Status</th></tr></thead><tbody>{ledgerRows.length === 0 ? <tr><td colSpan={7}>Customer Ledger Data မရှိသေးပါ</td></tr> : ledgerRows.map((row) => <tr key={`${row.customerKey}-${row.date}`}><td>{row.date}</td><td>{money(row.openingBalance)}</td><td>{money(row.saleVrAmount)}</td><td>{money(row.paymentAmount)}</td><td className={row.adjustmentAmount < 0 ? "negative" : ""}>{money(row.adjustmentAmount)}</td><td className="closing">{money(row.closingBalance)}</td><td><span className={`history-status ${row.dataStatus}`}>{row.dataStatus === "complete" ? "Complete" : "Incomplete"}</span></td></tr>)}</tbody></table></div><div className="historical-transactions"><h3>Transaction Drill-down</h3>{ledgerTransactions.length === 0 ? <p>Transactions မရှိသေးပါ</p> : ledgerTransactions.map((item) => <div key={item.id}><span><b>{item.date}</b><small>{item.type.replace("_", " ")}</small></span><span><b>{item.reference}</b><small>{item.detail}</small></span><strong className={item.amount < 0 ? "negative" : ""}>{item.amount > 0 ? "+" : ""}{money(item.amount)}</strong></div>)}</div></>}
  </div>;
}
