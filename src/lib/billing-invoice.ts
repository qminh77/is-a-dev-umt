import type { InvoiceData } from "@/types/invoice";
import { describeOrder, type BillingRow } from "./db/billing";
import type { Plan } from "./plans";

const dates = new Intl.DateTimeFormat("en-IN", {
  year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Kolkata",
});

export function buildInvoice(row: BillingRow, plan: Plan,
  customer: { name: string | null; email: string } | undefined): InvoiceData {
  const order = describeOrder(row);
  const amount = order.paid_amount ?? order.order_amount;
  const created = new Date(order.created_at);
  const start = new Date(order.paid_at ?? order.created_at);
  const end = new Date(order.expires_at ?? start.getTime() + 30 * 86_400_000);
  const issueDate = dates.format(created);
  const dueDate = dates.format(new Date(order.checkout_expires_at ?? created.getTime() + 15 * 86_400_000));
  const billingPeriod = { start: dates.format(start), end: dates.format(end) };
  return {
    orderId: order.order_id, orderRef: `INV-${order.order_id.toUpperCase()}`, status: order.status,
    planName: plan.name, planId: order.plan, amount, gstRate: null, gstAmount: null, total: amount,
    issueDate, dueDate, paidAt: order.paid_at ? dates.format(start) : null,
    nextRenewal: order.status === "ACTIVE" ? billingPeriod.end : null,
    paymentMethod: order.paid_at ? "Cashfree" : "—", transactionId: order.payment_id,
    billingPeriod,
    items: [{
      service: `${plan.name} Plan`,
      description: `Subdomain DNS management — up to ${plan.maxSubdomains} subdomains, ${plan.maxDnsRecords} DNS records`,
      period: `${billingPeriod.start} – ${billingPeriod.end}`, quantity: 1, unitPrice: amount, subtotal: amount,
    }],
    customer: { name: customer?.name ?? "User", email: customer?.email ?? "" },
    createdAt: order.created_at,
  };
}
