import type { HydratedDocument } from "mongoose";
import { HttpError } from "../lib/httpError.js";
import { toPaise } from "../lib/money.js";
import { deriveStatus, fieldsForStatus, transitionProblem, type AdminTargetStatus } from "../lib/orderStatus.js";
import { Order, type OrderRecord } from "../models/Order.js";
import type { PaymentGateway } from "./payments.js";
import { restoreStock } from "./stock.js";

type OrderDocument = HydratedDocument<OrderRecord>;

const LABELS: Record<string, string> = {
  pending: "Pending payment",
  failed: "Failed",
  processing: "Processing",
  shipped: "Shipped",
  completed: "Delivered",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

const rupees = (amount: number) => `₹${amount.toFixed(2)}`;

/** Add a note to an order (in memory; the caller saves). */
export function addNote(order: OrderDocument, text: string, author: string, customerNote = false) {
  order.notes.push({ text, author, customerNote, createdAt: new Date() } as never);
}

/**
 * Give an order's items back to the shelf, once. The flag is flipped in the database first, so two
 * clicks (or a click and a webhook) can't give the stock back twice. True when stock was returned.
 */
async function giveStockBack(order: OrderDocument): Promise<boolean> {
  const flagged = await Order.findOneAndUpdate({ _id: order._id, stockReduced: true }, { $set: { stockReduced: false } });
  if (!flagged) return false;
  await restoreStock(flagged.items);
  order.stockReduced = false;
  return true;
}

/**
 * Move an order to a new status, the way the admin's dropdown / bulk actions do:
 * checks the change is allowed, gives the stock back if the order is being
 * cancelled or refunded, stamps the shipping time, and writes a note saying who
 * did it. Throws 409 when the change isn't allowed. Saves the order.
 *
 * Refunding an order that was paid through Razorpay really sends the money back (the whole
 * order total, to the shopper's original payment method). That happens FIRST: if Razorpay
 * refuses, this throws and the order is left exactly as it was.
 */
export async function changeOrderStatus(order: OrderDocument, target: AdminTargetStatus, adminName: string, gateway?: PaymentGateway) {
  const current = deriveStatus(order);
  if (current === target) return;

  const problem = transitionProblem(current, target, order.paymentStatus === "paid");
  if (problem) throw HttpError.conflict(problem, "INVALID_STATUS_CHANGE");

  let refundNote: string | undefined;
  if (target === "refunded" && gateway?.configured && order.payment?.razorpayPaymentId) {
    const refund = await gateway.refundPayment({
      paymentId: order.payment.razorpayPaymentId,
      amountPaise: toPaise(order.total),
      notes: { orderNumber: String(order.number) },
    });
    order.set("payment.refundId", refund.id);
    order.set("payment.refundedAt", new Date());
    refundNote = `Refund of ${rupees(order.total)} started with Razorpay (${refund.id}). Razorpay sends it to the customer's original payment method; it usually reaches them in 5 to 7 working days.`;
  }

  if (target === "cancelled" || target === "refunded") await giveStockBack(order);

  const fields = fieldsForStatus(target);
  if (fields.paymentStatus) order.paymentStatus = fields.paymentStatus;
  if (fields.fulfilmentStatus) order.fulfilmentStatus = fields.fulfilmentStatus as OrderRecord["fulfilmentStatus"];
  if (target === "shipped" && !order.tracking?.shippedAt) order.set("tracking.shippedAt", new Date());

  addNote(order, `Order status changed from ${LABELS[current]} to ${LABELS[target]}.`, adminName);
  if (refundNote) addNote(order, refundNote, "System");
  await order.save();
}

/**
 * Razorpay says a refund finished or failed (the webhook's `refund.processed` / `refund.failed`).
 *
 * - Finished, on an order still marked paid: the refund was made in the Razorpay dashboard, not from
 *   here, so a full refund moves the order to Refunded (and the stock goes back); a part refund is
 *   only noted and the order stays paid.
 * - Finished, on an order the admin already refunded: records that the money is on its way.
 * - Failed: a note, so the admin knows to look in the Razorpay dashboard.
 *
 * Safe to call twice for the same refund (Razorpay retries webhooks): it never repeats a note.
 * Returns whether the shop's stock changed. Saves the order.
 */
export async function recordRefundEvent(
  order: OrderDocument,
  kind: "processed" | "failed",
  refund: { id: string; amountPaise?: number },
): Promise<{ stockChanged: boolean }> {
  const amount = refund.amountPaise === undefined ? "" : ` of ${rupees(refund.amountPaise / 100)}`;
  const noteOnce = (text: string) => {
    if (order.notes.some((note) => note.text === text)) return false;
    addNote(order, text, "System");
    return true;
  };

  if (kind === "failed") {
    if (noteOnce(`Razorpay could not complete refund ${refund.id}${amount}. Please check it in the Razorpay dashboard.`)) await order.save();
    return { stockChanged: false };
  }

  let stockChanged = false;
  let announced = false;
  if (order.paymentStatus === "paid") {
    const full = refund.amountPaise === undefined || refund.amountPaise >= toPaise(order.total);
    if (!full) {
      if (noteOnce(`Part refund${amount} (${refund.id}) processed in Razorpay. The order stays paid.`)) await order.save();
      return { stockChanged: false };
    }
    order.paymentStatus = "refunded";
    order.set("payment.refundId", refund.id);
    order.set("payment.refundedAt", new Date());
    stockChanged = await giveStockBack(order);
    announced = noteOnce(`Refunded from the Razorpay dashboard${amount} (${refund.id}). Status changed to Refunded${stockChanged ? "; the items went back into stock" : ""}.`);
  }

  if (order.paymentStatus === "refunded" && !order.payment?.refundProcessedAt) {
    order.set("payment.refundProcessedAt", new Date());
    if (!announced) noteOnce(`Razorpay finished refund ${refund.id}${amount}: the money is on its way to the customer.`);
  }
  if (order.isModified()) await order.save();
  return { stockChanged };
}
