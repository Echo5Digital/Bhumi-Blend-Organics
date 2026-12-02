import { API_URL, ApiError, api } from "@/lib/api";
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

/** An invoice is offered once the shop has marked the order Delivered (and not when its money went back). The backend checks the same. */
export const canDownloadInvoice = (order: Pick<AccountOrder, "paymentStatus" | "fulfilmentStatus">) =>
  order.fulfilmentStatus === "delivered" && order.paymentStatus !== "refunded";

/** A return can be asked for once the shop has marked the order Delivered (and not when its money went back). The backend checks the same. */
export const canRequestReturn = canDownloadInvoice;

/** A receipt or invoice for a return request: a PDF or a JPG, PNG or WebP photo, 8 MB at most (the backend checks again). */
export const RETURN_FILE_TYPES = ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";
export const MAX_RETURN_FILE = 8 * 1024 * 1024;

/** "Return" on a delivered order: sends the popup form (and the receipt, if one was chosen) to the shop. */
export function sendReturnRequest(
  token: string,
  number: number,
  request: { name: string; email: string; orderReference: string; message: string; file?: File | null },
) {
  const form = new FormData();
  form.append("name", request.name);
  form.append("email", request.email);
  form.append("orderReference", request.orderReference);
  form.append("message", request.message);
  if (request.file) form.append("file", request.file);
  return api<{ status: string }>(`/account/orders/${number}/return`, { method: "POST", body: form, token });
}

/**
 * "Download invoice": fetches the order's PDF (the login token goes in a header, so it can't be a plain
 * link) and hands it to the browser as a file called Invoice-<number>.pdf.
 */
export async function downloadInvoice(token: string, number: number): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/account/orders/${number}/invoice`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach the store just now. Please check your connection and try again.");
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, data?.error?.code ?? "UNKNOWN_ERROR", data?.error?.message ?? "We couldn't prepare your invoice. Please try again.");
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `Invoice-${number}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// My Account → Address: the saved addresses, a plain list. Each call answers with the whole customer (its new list).
export const addAddress = (token: string, address: Address) =>
  api<{ customer: Customer }>("/account/addresses", { method: "POST", body: address, token }).then((r) => r.customer);

export const updateAddress = (token: string, id: string, address: Address) =>
  api<{ customer: Customer }>(`/account/addresses/${id}`, { method: "PUT", body: address, token }).then((r) => r.customer);

export const deleteAddress = (token: string, id: string) =>
  api<{ customer: Customer }>(`/account/addresses/${id}`, { method: "DELETE", token }).then((r) => r.customer);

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
