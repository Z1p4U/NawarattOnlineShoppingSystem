export type SaleTeam = "A" | "B";

export type SaleTeamCustomerAssignment = {
  team: SaleTeam;
  salesperson: string;
  customerName: string;
  township: string;
};

export const SALE_TEAM_CUSTOMERS: SaleTeamCustomerAssignment[] = [];

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

const assignmentMap = new Map(
  SALE_TEAM_CUSTOMERS.map((item) => [`${normalize(item.customerName)}|||${normalize(item.township)}`, item]),
);
const assignmentByName = new Map<string, SaleTeamCustomerAssignment>();
const duplicateNames = new Set<string>();
for (const item of SALE_TEAM_CUSTOMERS) {
  const key = normalize(item.customerName);
  if (assignmentByName.has(key)) duplicateNames.add(key);
  else assignmentByName.set(key, item);
}
for (const key of duplicateNames) assignmentByName.delete(key);

export function canonicalSalesperson(value: string) {
  return normalize(value) === "admin" ? "Admin" : value.trim();
}

export function teamForSalesperson(value: string): SaleTeam | "" {
  return canonicalSalesperson(value) === "Admin" ? "B" : "";
}

export function getListedSaleTeamAssignment(customerName: string, township: string) {
  return assignmentMap.get(`${normalize(customerName)}|||${normalize(township)}`) || assignmentByName.get(normalize(customerName)) || null;
}

export function getSaleTeamAssignment(customerName: string, township: string, fallbackSalesperson = "") {
  const listed = getListedSaleTeamAssignment(customerName, township);
  if (listed) return listed;
  const salesperson = canonicalSalesperson(fallbackSalesperson);
  const team = teamForSalesperson(salesperson);
  return team ? { team, salesperson, customerName, township } : null;
}

