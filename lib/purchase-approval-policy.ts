export const AUTO_APPROVAL_CUSTOMER_THRESHOLD = 5;

export type PurchaseApprovalDecision = {
  autoApprove: boolean;
  approvalMethod: "auto_6m_customer_count" | "salesman_confirmation_required";
  reason: string;
};

export function classifyPurchaseApproval(input: {
  productCode: string;
  customerCount6m: number;
  historyComplete: boolean;
}): PurchaseApprovalDecision {
  if (!input.productCode.trim()) {
    return { autoApprove: false, approvalMethod: "salesman_confirmation_required", reason: "Product Code missing — manual confirmation required" };
  }
  if (!input.historyComplete) {
    return { autoApprove: false, approvalMethod: "salesman_confirmation_required", reason: "Six-month sales history incomplete — manual confirmation required" };
  }
  if (input.customerCount6m >= AUTO_APPROVAL_CUSTOMER_THRESHOLD) {
    return { autoApprove: true, approvalMethod: "auto_6m_customer_count", reason: `Customer Count (6M) ${input.customerCount6m} ≥ ${AUTO_APPROVAL_CUSTOMER_THRESHOLD}` };
  }
  return { autoApprove: false, approvalMethod: "salesman_confirmation_required", reason: `Customer Count (6M) ${input.customerCount6m} < ${AUTO_APPROVAL_CUSTOMER_THRESHOLD}` };
}
