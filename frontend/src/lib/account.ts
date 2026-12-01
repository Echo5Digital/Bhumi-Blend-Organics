import { api } from "@/lib/api";
import type { Customer } from "@/lib/auth";
import type { Address, PaymentParams, StoredAddress } from "@/lib/checkout";

// The calls a logged-in visitor's account pages make. Each takes the session
// token (lib/auth.ts) and rejects with an ApiError (lib/api.ts) on failure.

export type AccountOrder = {
  number: number;
  createdAt: string;
  email: string;
  items: {
    slug: string;
    name: string;
    image?: string;
    size?: string;
    unitPrice: number;
    regularPrice?: number;
    qty: number;
    lineTotal: number;
  }[];
  shipping: StoredAddress;
  billing: StoredAddress;
  coupon?: { code: string; discount: number };
  subtotal: number;
  discountTotal: number;
  shippingTotal: number;
  total: number;
  paymentStatus: "pending" | "paid" | "refunded";
  fulfilmentStatus: "new" | "processing" | "shipped" | "delivered" | "cancelled";
  tracking?: { carrier?: string; trackingNumber: string; shippedAt?: string };
  /** Still unpaid and open, with a Razorpay payment ready: "Pay now" can be offered. */
  canPay: boolean;
};

export const fetchCustomer = (token: string) => api<{ customer: Customer }>("/account/me", { token }).then((r) => r.customer);

export const fetchOrders = (token: string) =>
  api<{ items: AccountOrder[]; total: number }>("/account/orders?limit=50", { token });

/**
 * "Pay now" on an unpaid order: what Razorpay's popup needs, plus a fresh token for confirming the
 * payment (the one from checkout only lived in that browser tab). See `payForOrder` in lib/checkout.ts.
 */
export const startOrderPayment = (token: string, number: number) =>
  api<{ accessToken: string; payment: PaymentParams }>(`/account/orders/${number}/pay`, { method: "POST", token });

export const saveAddress =(token: string, kind: "shipping" | "billing", address: Address) =>
  api<{ customer: Customer }>(`/account/addresses/${kind}`, { method: "PUT", body: address, token }).then((r) => r.customer);

export const saveDetails = (
  token: string,
  details: { firstName?: string; lastName?: string; email?: string; currentPassword?: string; newPassword?: string },
) => api<{ customer: Customer }>("/account/me", { method: "PATCH", body: details, token }).then((r) => r.customer);

/**
 * How far an order has got on the delivery tracker (Order Confirmed, Shipped, Delivered): 1, 2 or 3 steps
 * done. null when there is nothing to track: it was cancelled or refunded, or it is still waiting for its
 * payment and the shop hasn't sent it (the shop can mark an order Shipped or Delivered before it is paid online).
 */
export function deliveryProgress(order: Pick<AccountOrder, "paymentStatus" | "fulfilmentStatus">): 1 | 2 | 3 | null {
  if (order.paymentStatus === "refunded" || order.fulfilmentStatus === "cancelled") return null;
  if (order.fulfilmentStatus === "delivered") return 3;
  if (order.fulfilmentStatus === "shipped") return 2;
  return order.paymentStatus === "paid" ? 1 : null;
}

/** What the shopper sees for an order: awaiting payment, processing, shipped, delivered, cancelled or refunded. */
export function orderStatusLabel(order: Pick<AccountOrder, "paymentStatus" | "fulfilmentStatus">): string {
  if (order.paymentStatus === "refunded") return "Refunded";
  // Shipped and Delivered show whether or not the order was paid online (see deliveryProgress).
  if (order.paymentStatus === "pending" && order.fulfilmentStatus !== "shipped" && order.fulfilmentStatus !== "delivered") {
    return order.fulfilmentStatus === "cancelled" ? "Cancelled" : "Awaiting payment";
  }
  switch (order.fulfilmentStatus) {
    case "shipped":
      return "Shipped";
    case "delivered":
      return "Delivered";
    case "cancelled":
      return "Cancelled";
    default:
      return "Processing";
  }
}
