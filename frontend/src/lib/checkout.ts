// Shared bits for the /checkout page: the address shape, its validation, the
// list of Indian states, the rupee formatter and the calls that place and cancel
// an order. No state lives here and nothing is stored in the browser — the page
// keeps the form in memory, and the order itself is recorded by the backend.

import { ApiError, api } from "@/lib/api";
import { openRazorpay, type RazorpaySuccess } from "@/lib/razorpay";

export const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
});

/** States and union territories, in the order a shopper expects to scan them. */
export const INDIAN_STATES = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
] as const;

export type Address = {
  firstName: string;
  lastName: string;
  country: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pin: string;
  phone: string;
};

/** An address as the backend returns it: `line2` is left out when it was empty. */
export type StoredAddress = Omit<Address, "line2"> & { line2?: string };

/** A stored address ready to put in the form (every field a string). */
export const toAddress = (stored: StoredAddress): Address => ({ ...stored, line2: stored.line2 ?? "" });

export const emptyAddress: Address = {
  firstName: "",
  lastName: "",
  country: "India",
  line1: "",
  line2: "",
  city: "",
  state: "",
  pin: "",
  phone: "",
};

/** The address fields in the order they appear on the page (used to focus the first mistake). */
export const ADDRESS_FIELDS = [
  "firstName",
  "lastName",
  "line1",
  "line2",
  "city",
  "state",
  "pin",
  "phone",
] as const satisfies readonly (keyof Address)[];

export type AddressErrors = Partial<Record<keyof Address, string>>;

export function validateEmail(email: string): string | undefined {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ? undefined
    : "Please enter a valid email address.";
}

export function validateAddress(address: Address): AddressErrors {
  const errors: AddressErrors = {};
  if (!address.firstName.trim()) errors.firstName = "Please enter your first name.";
  if (!address.lastName.trim()) errors.lastName = "Please enter your last name.";
  if (!address.line1.trim()) errors.line1 = "Please enter your address.";
  if (!address.city.trim()) errors.city = "Please enter your city.";
  if (!(INDIAN_STATES as readonly string[]).includes(address.state)) {
    errors.state = "Please select a state.";
  }
  if (!/^[1-9]\d{5}$/.test(address.pin.trim())) {
    errors.pin = "Please enter a valid 6-digit PIN code.";
  }
  // Allow spaces, dashes and a +91 / 0 prefix; what is left must be 10 digits.
  const phoneDigits = address.phone.replace(/[\s()-]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, "");
  if (!/^\d{10}$/.test(phoneDigits)) errors.phone = "Please enter a valid 10-digit phone number.";
  return errors;
}

/** What the backend needs to place an order (POST /api/orders). */
export type OrderInput = {
  items: { slug: string; qty: number }[];
  email: string;
  shipping: Address;
  billingSameAsShipping: boolean;
  billing?: Address;
  note?: string;
  couponCode?: string;
};

/** What the Razorpay popup needs. The backend sends none (null) while Razorpay isn't set up. */
export type PaymentParams = {
  keyId?: string;
  razorpayOrderId?: string;
  amountPaise: number;
  currency: string;
  /** Shown at the top of the popup. */
  name?: string;
  /** "Order #15931" */
  description?: string;
  /** Filled in so the shopper doesn't retype their details. */
  prefill?: { name?: string; email?: string; contact?: string };
};

/** An order the backend has recorded, as the pay step shows it. */
export type PlacedOrder = {
  number: number;
  /** "November 19, 2026" */
  date: string;
  total: number;
  /** The secret that lets this browser cancel the order (sent as `X-Order-Token`). */
  accessToken: string;
  /** What the Razorpay popup needs; null while online payment isn't set up. */
  payment: PaymentParams | null;
};

/**
 * Place the order with the backend, which prices the cart itself (so what is charged can't be
 * tampered with) and numbers it. It needs the logged-in shopper's token (there is no guest
 * checkout): the order is saved in their account, and with a missing or expired token the
 * backend answers 401 and records nothing.
 */
export async function placeOrder(input: OrderInput, token: string): Promise<PlacedOrder> {
  const response = await api<{
    order: { number: number; createdAt: string; total: number };
    accessToken: string;
    payment: PaymentParams | null;
  }>("/orders", { method: "POST", body: input, token });
  return {
    number: response.order.number,
    date: new Date(response.order.createdAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
    total: response.order.total,
    accessToken: response.accessToken,
    payment: response.payment,
  };
}

/**
 * "Pay Now" while online payment isn't set up: nothing can be paid yet, so this is the moment the
 * order counts as placed. The backend tells the shop owner (the "New order" email).
 */
export async function confirmOrder(order: PlacedOrder): Promise<void> {
  await api(`/orders/${order.number}/confirm`, { method: "POST", headers: { "X-Order-Token": order.accessToken } });
}

/**
 * After the Razorpay popup says "paid": the backend checks the signature (so a made-up success can't
 * mark an order paid), takes the stock off the shelf and tells the shop owner (the "New order" email).
 */
export async function verifyPayment(
  order: Pick<PlacedOrder, "number" | "accessToken">,
  response: RazorpaySuccess,
): Promise<void> {
  await api(`/orders/${order.number}/verify-payment`, {
    method: "POST",
    body: response,
    headers: { "X-Order-Token": order.accessToken },
  });
}

/** How one try at paying ended. */
export type PaymentResult =
  /** Razorpay took the payment and the backend confirmed it: the order is paid. */
  | { type: "paid" }
  /** The popup was closed without paying. Nothing happened. */
  | { type: "closed" }
  /** The popup couldn't open (offline, blocked) or Razorpay couldn't take the payment. `message` says why. */
  | { type: "failed"; message: string }
  /** Money was taken but the backend didn't confirm it. Offer `retryable` ones again with `resume: response`: never ask the shopper to pay twice. */
  | { type: "unconfirmed"; response: RazorpaySuccess; retryable: boolean; message: string };

/**
 * One try at paying for an order with Razorpay's popup, then asking the backend to confirm it. Shared by
 * the checkout's pay step and "Pay now" in My Account, so both behave the same.
 *
 * `onFailed` hears about a declined attempt while the popup is still open (the shopper can retry in it).
 * `resume` is a payment that went through earlier but wasn't confirmed: it is confirmed again instead
 * of opening the popup.
 */
export async function payForOrder(
  order: Pick<PlacedOrder, "number" | "accessToken">,
  payment: PaymentParams,
  { onFailed, resume }: { onFailed?: (message: string) => void; resume?: RazorpaySuccess | null } = {},
): Promise<PaymentResult> {
  let response = resume ?? null;
  if (!response) {
    let popup: Awaited<ReturnType<typeof openRazorpay>>;
    try {
      popup = await openRazorpay(payment, { onFailed });
    } catch {
      // Razorpay's script didn't load (offline, or blocked by an extension).
      return { type: "failed", message: "The payment window couldn't be opened. Please check your connection and try again." };
    }
    if (popup.type === "dismissed") return { type: "closed" };
    if (popup.type === "failed") return { type: "failed", message: popup.message };
    response = popup.response;
  }

  try {
    await verifyPayment(order, response);
  } catch (error) {
    // A dropped connection or a busy server can be retried; a refusal ("invalid signature") can't.
    const retryable = !(error instanceof ApiError) || error.status === 0 || error.status === 429 || error.status >= 500;
    return {
      type: "unconfirmed",
      response,
      retryable,
      message: retryable
        ? "Your payment went through, but we couldn't confirm it just now. Please don't pay again: press Confirm payment to try once more."
        : "We couldn't verify this payment. If money was taken from your account, it will be matched to your order shortly. Please contact us with your order number.",
    };
  }
  return { type: "paid" };
}

/** The pay step's "Cancel": marks the order cancelled (only possible before it is paid). */
export async function cancelOrder(order: PlacedOrder): Promise<void> {
  await api(`/orders/${order.number}/cancel`, { method: "POST", headers: { "X-Order-Token": order.accessToken } });
}

/** "line 1, line 2, City 682001, Kerala, India, 9876543210" — the one-line summary on the address card. */
export function formatAddress(address: StoredAddress): string {
  return [
    address.line1.trim(),
    (address.line2 ?? "").trim(),
    `${address.city.trim()} ${address.pin.trim()}`.trim(),
    address.state,
    address.country,
    address.phone.trim(),
  ]
    .filter(Boolean)
    .join(", ");
}
