import type { PaymentParams } from "./checkout";

// Razorpay's own popup (the "Payment Options" window with UPI, cards, netbanking and
// wallets). Razorpay hosts the script and the window, so card details never touch this
// site. The script is only fetched when a shopper actually reaches the pay step.
//
// Flow: the backend has already created a Razorpay order for this shop order (that is
// what `PaymentParams` carries), `openRazorpay` shows the popup for it, and when the
// shopper has paid Razorpay hands back three values that the backend checks
// (POST /api/orders/:number/verify-payment) before the order counts as paid.

const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

/** What Razorpay returns to the page after a successful payment. */
export type RazorpaySuccess = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type RazorpayFailure = { error?: { description?: string; reason?: string } };

type RazorpayOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name?: string;
  description?: string;
  image?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: RazorpaySuccess) => void;
  modal?: { ondismiss?: () => void; confirm_close?: boolean };
};

type RazorpayInstance = {
  open(): void;
  on(event: "payment.failed", callback: (response: RazorpayFailure) => void): void;
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

let loading: Promise<void> | null = null;

/** Adds Razorpay's script to the page once. A failed load can be tried again. */
export function loadRazorpay(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Razorpay can only open in the browser."));
  if (window.Razorpay) return Promise.resolve();
  if (loading) return loading;

  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.Razorpay ? resolve() : reject(new Error("Razorpay did not start.")));
    script.onerror = () => {
      script.remove();
      reject(new Error("Razorpay could not be loaded."));
    };
    document.body.appendChild(script);
  }).catch((error: unknown) => {
    loading = null; // so the next "Pay Now" tries again
    throw error;
  });
  return loading;
}

/** How a popup session ended, other than by paying. */
export type PopupOutcome =
  | { type: "paid"; response: RazorpaySuccess }
  | { type: "dismissed" }
  | { type: "failed"; message: string };

/**
 * Opens the popup and resolves when the shopper has paid, closed it, or Razorpay reports a
 * failed attempt. (A failed attempt does not close the popup: the shopper can retry inside
 * it, and `onFailed` lets the page show the reason meanwhile.)
 */
export async function openRazorpay(
  payment: PaymentParams,
  { onFailed }: { onFailed?: (message: string) => void } = {},
): Promise<PopupOutcome> {
  if (!payment.keyId || !payment.razorpayOrderId) {
    return { type: "failed", message: "Online payment isn't available right now. Please try again later." };
  }
  await loadRazorpay();
  const Razorpay = window.Razorpay;
  if (!Razorpay) throw new Error("Razorpay did not start.");

  const keyId = payment.keyId;
  const orderId = payment.razorpayOrderId;

  return new Promise<PopupOutcome>((resolve) => {
    const popup = new Razorpay({
      key: keyId,
      order_id: orderId,
      amount: payment.amountPaise,
      currency: payment.currency,
      name: payment.name ?? "Bhumi Blend Organics",
      description: payment.description,
      // Razorpay fetches the logo itself, so it has to be reachable: not on localhost.
      ...(window.location.protocol === "https:" && { image: `${window.location.origin}/bb_logo_.png` }),
      prefill: payment.prefill,
      theme: { color: "#ce8e22" },
      handler: (response) => resolve({ type: "paid", response }),
      modal: { ondismiss: () => resolve({ type: "dismissed" }), confirm_close: true },
    });
    popup.on("payment.failed", (failure) => {
      onFailed?.(failure.error?.description || "The payment didn't go through. You can try again.");
    });
    popup.open();
  });
}
