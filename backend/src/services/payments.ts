import crypto from "node:crypto";
import type { Env } from "../config/env.js";
import { HttpError } from "../lib/httpError.js";

// Razorpay, behind a small interface so the rest of the app (and the tests)
// never touch the network. The real one talks to Razorpay's REST API with the
// key id + secret; until those are in `.env`, `configured` is false: orders are
// still placed (as "pending payment", see services/orders.ts) but nothing can be
// paid for, and creating a Razorpay order answers 503 "payments not set up".

export type GatewayOrder = { id: string; amount: number; currency: string };

export type GatewayRefund = { id: string; status: string; amount: number };

/** What `checkCredentials` found out about the keys in `.env`. */
export type CredentialCheck =
  | { status: "not-configured" }
  | { status: "ok"; mode: "test" | "live" | "unknown" }
  | { status: "rejected" }
  | { status: "unreachable"; detail: string };

export interface PaymentGateway {
  readonly configured: boolean;
  /** Public key id the browser needs to open the Razorpay popup. */
  readonly keyId: string | undefined;
  createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes?: Record<string, string>;
  }): Promise<GatewayOrder>;
  /**
   * Sends money back to the shopper for a payment that was captured. The whole amount when
   * `amountPaise` is left out. Throws a 502 whose message says why Razorpay refused (it is read by the admin).
   */
  refundPayment(input: { paymentId: string; amountPaise?: number; notes?: Record<string, string> }): Promise<GatewayRefund>;
  /** Asks Razorpay whether the keys work, so a wrong key shows up at start-up and not on the first sale. Never throws. */
  checkCredentials(): Promise<CredentialCheck>;
  /** Checks the signature the popup returns after a payment (proves it was really paid). */
  verifyPaymentSignature(input: { orderId: string; paymentId: string; signature: string }): boolean;
  /** Checks that a webhook call really came from Razorpay. */
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

const hmacHex = (secret: string, payload: string | Buffer) =>
  crypto.createHmac("sha256", secret).update(payload).digest("hex");

/** Razorpay explains a refusal as { error: { description } }. */
function reasonFrom(text: string): string {
  try {
    const description = (JSON.parse(text) as { error?: { description?: unknown } }).error?.description;
    return typeof description === "string" ? description.slice(0, 200) : "";
  } catch {
    return "";
  }
}

export function createRazorpayGateway(
  env: Pick<Env, "RAZORPAY_KEY_ID" | "RAZORPAY_KEY_SECRET" | "RAZORPAY_WEBHOOK_SECRET">,
): PaymentGateway {
  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET;

  const authorization = () => `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;

  /** One call to Razorpay's API. `failure` turns a refusal (with Razorpay's own reason, if any) into the error to throw. */
  async function call<T>(method: "GET" | "POST", path: string, body: unknown, failure: (reason: string) => HttpError): Promise<T> {
    if (!keyId || !keySecret) {
      throw HttpError.unavailable("Online payments are not set up yet.", "PAYMENTS_NOT_CONFIGURED");
    }
    let response: Response;
    try {
      response = await fetch(`https://api.razorpay.com/v1${path}`, {
        method,
        headers: { "Content-Type": "application/json", Authorization: authorization() },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpError(502, "PAYMENT_GATEWAY_ERROR", "Could not reach the payment provider. Please try again.");
    }
    if (!response.ok) {
      // Razorpay's reason can mention account details, so it goes to the log; `failure` decides who else sees it.
      const text = await response.text().catch(() => "");
      console.error(`Razorpay ${method} ${path} failed:`, response.status, text);
      throw failure(reasonFrom(text));
    }
    return (await response.json()) as T;
  }

  return {
    configured: Boolean(keyId && keySecret),
    keyId,

    async createOrder({ amountPaise, receipt, notes }) {
      const body = await call<{ id: string; amount: number; currency: string }>(
        "POST",
        "/orders",
        { amount: amountPaise, currency: "INR", receipt, notes },
        // the shopper reads this one, so no detail
        () => new HttpError(502, "PAYMENT_GATEWAY_ERROR", "The payment provider could not start this payment. Please try again."),
      );
      return { id: body.id, amount: body.amount, currency: body.currency };
    },

    async refundPayment({ paymentId, amountPaise, notes }) {
      const body = await call<{ id: string; status: string; amount: number }>(
        "POST",
        `/payments/${encodeURIComponent(paymentId)}/refund`,
        { ...(amountPaise !== undefined && { amount: amountPaise }), speed: "normal", notes },
        // the admin reads this one: say why Razorpay said no ("already refunded", "not enough balance"...)
        (reason) => new HttpError(502, "REFUND_FAILED", `Razorpay could not refund this payment${reason ? `: ${reason}` : ""}. Nothing was changed on the order.`),
      );
      return { id: body.id, status: body.status, amount: body.amount };
    },

    async checkCredentials() {
      if (!keyId || !keySecret) return { status: "not-configured" };
      try {
        const response = await fetch("https://api.razorpay.com/v1/orders?count=1", {
          headers: { Authorization: authorization() },
          signal: AbortSignal.timeout(10_000),
        });
        if (response.status === 401) return { status: "rejected" };
        if (!response.ok) return { status: "unreachable", detail: `Razorpay answered ${response.status}` };
        return { status: "ok", mode: keyId.startsWith("rzp_test_") ? "test" : keyId.startsWith("rzp_live_") ? "live" : "unknown" };
      } catch (error) {
        return { status: "unreachable", detail: error instanceof Error ? error.message : "no answer" };
      }
    },

    verifyPaymentSignature({ orderId, paymentId, signature }) {
      if (!keySecret) return false;
      return safeEqual(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
    },

    verifyWebhookSignature(rawBody, signature) {
      if (!webhookSecret || !signature) return false;
      return safeEqual(hmacHex(webhookSecret, rawBody), signature);
    },
  };
}

/**
 * The lines printed when the server starts, so pasting the keys can be confirmed at once:
 * whether payments are on, test or live, whether Razorpay accepts the keys, and whether the
 * webhook secret is set. Never throws (a slow Razorpay must not stop the server).
 */
export async function describePayments(gateway: PaymentGateway, env: Pick<Env, "RAZORPAY_WEBHOOK_SECRET">): Promise<string[]> {
  const check = await gateway.checkCredentials();
  if (check.status === "not-configured") {
    return ["Payments: Razorpay keys are not set, so orders are placed as \"pending payment\" (add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to .env)."];
  }
  if (check.status === "rejected") {
    return ["Payments: Razorpay REJECTED the keys in .env (wrong, or a test key mixed with a live secret). Customers can't pay until they are fixed."];
  }
  if (check.status === "unreachable") {
    return [`Payments: keys are set but Razorpay could not be reached to check them (${check.detail}).`];
  }
  const lines = [
    check.mode === "live"
      ? "Payments: Razorpay accepted the keys. LIVE mode: real money."
      : check.mode === "test"
        ? "Payments: Razorpay accepted the keys. TEST mode: no real money."
        : "Payments: Razorpay accepted the keys.",
  ];
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    lines.push("Payments: RAZORPAY_WEBHOOK_SECRET is empty. Payments are still confirmed from the browser, but a shopper who closes the tab after paying, and refunds started in the Razorpay dashboard, won't be picked up.");
  }
  return lines;
}
