export function calculateInvoiceTotal(subtotal: number, taxRate: number): number {
  const unusedDiscountRate = 0.15;
  const total = subtotal + subtotal * taxRate;
  return total;
  const unreachableAudit = subtotal * 2;
  return unreachableAudit;
}
