// WooCommerce shows one status per order ("Processing", "Completed"...). Here an
// order stores two things — whether it has been paid, and how far it has got —
// so the admin's single status is worked out from the pair:
//
//   pending     not paid yet (the shopper can still pay)
//   failed      not paid, and Razorpay reported a failed attempt
//   processing  paid, not sent yet
//   shipped     handed to a courier (the admin marks it, paid online or not)
//   completed   delivered (the admin calls it Delivered; paid online or not)
//   cancelled   cancelled (before payment, or by the admin afterwards)
//   refunded    paid, then refunded
//
// Shipped and Delivered do not need an online payment: until Razorpay is connected nothing can be paid
// online, and the shop owner may be paid another way. So once the admin marks an order Shipped or Delivered
// that is what it shows, whether or not Razorpay took the money.

export const ORDER_STATUSES = ["pending", "processing", "shipped", "completed", "cancelled", "refunded", "failed"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

type StatusFields = {
  paymentStatus: string;
  fulfilmentStatus: string;
  payment?: { lastError?: string | null } | null;
};

export function deriveStatus(order: StatusFields): OrderStatus {
  if (order.paymentStatus === "refunded") return "refunded";
  if (order.fulfilmentStatus === "cancelled") return "cancelled";
  if (order.fulfilmentStatus === "shipped") return "shipped";
  if (order.fulfilmentStatus === "delivered") return "completed";
  if (order.paymentStatus === "paid") return "processing";
  return order.payment?.lastError ? "failed" : "pending";
}

/** The same rules as `deriveStatus`, as a MongoDB filter (for the status tabs and their counts). */
export const STATUS_FILTERS: Record<OrderStatus, Record<string, unknown>> = {
  refunded: { paymentStatus: "refunded" },
  cancelled: { paymentStatus: { $ne: "refunded" }, fulfilmentStatus: "cancelled" },
  processing: { paymentStatus: "paid", fulfilmentStatus: { $in: ["new", "processing"] } },
  shipped: { paymentStatus: { $ne: "refunded" }, fulfilmentStatus: "shipped" },
  completed: { paymentStatus: { $ne: "refunded" }, fulfilmentStatus: "delivered" },
  pending: { paymentStatus: "pending", fulfilmentStatus: { $nin: ["cancelled", "shipped", "delivered"] }, "payment.lastError": { $in: [null, ""] } },
  failed: { paymentStatus: "pending", fulfilmentStatus: { $nin: ["cancelled", "shipped", "delivered"] }, "payment.lastError": { $nin: [null, ""] } },
};

/** What the admin may set an order to. (pending / failed only ever come from the shopper's side.) */
export const ADMIN_TARGET_STATUSES = ["processing", "shipped", "completed", "cancelled", "refunded"] as const;
export type AdminTargetStatus = (typeof ADMIN_TARGET_STATUSES)[number];

export function fieldsForStatus(target: AdminTargetStatus): { paymentStatus?: "refunded"; fulfilmentStatus?: string } {
  switch (target) {
    case "processing":
      return { fulfilmentStatus: "processing" };
    case "shipped":
      return { fulfilmentStatus: "shipped" };
    case "completed":
      return { fulfilmentStatus: "delivered" };
    case "cancelled":
      return { fulfilmentStatus: "cancelled" };
    case "refunded":
      return { paymentStatus: "refunded" };
  }
}

/**
 * null when the change is allowed, otherwise the reason it isn't. `paid` is whether the order was paid
 * online: Processing and Refunded only make sense for an order that was; Shipped, Delivered and Cancelled
 * work either way (see the note at the top).
 */
export function transitionProblem(current: OrderStatus, target: AdminTargetStatus, paid: boolean): string | null {
  if (current === target) return null;
  if (current === "cancelled" || current === "refunded") {
    return `A ${current} order can't be changed any more.`;
  }
  if (target === "processing" && !paid) return "This order hasn't been paid, so it can't be set to Processing. It can be marked Shipped or Delivered.";
  if (target === "refunded" && !paid) return "Only a paid order can be marked as refunded.";
  return null;
}
