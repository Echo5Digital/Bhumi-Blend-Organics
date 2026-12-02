"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { canDownloadInvoice, canRequestReturn, deliveryProgress, downloadInvoice, fetchOrders, orderStatusLabel, startOrderPayment, type AccountOrder } from "@/lib/account";
import { ApiError } from "@/lib/api";
import { logout, useSession } from "@/lib/auth";
import { formatAddress, payForOrder, rupees, type PaymentParams } from "@/lib/checkout";
import type { RazorpaySuccess } from "@/lib/razorpay";
import { DeliveryTracker } from "./DeliveryTracker";
import { ReturnDialog } from "./ReturnDialog";
import { errorBox, primaryButton, secondaryButton, sectionHeading, successBox } from "./ui";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; orders: AccountOrder[] };

/** A payment that went through but wasn't confirmed yet: confirming it again must never ask for money twice. */
type Unconfirmed = { number: number; accessToken: string; payment: PaymentParams; response: RazorpaySuccess };

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

// /my-account/orders — the orders placed while logged in, newest first; each
// opens to show what was in it, where it goes and its tracking number. An order
// still waiting for its payment (the shopper left the pay step, or closed the
// Razorpay window) has a "Pay now" button under it that opens Razorpay again.
export function OrdersView() {
  const session = useSession();
  const token = session?.token;
  const [state, setState] = useState<State>({ status: "loading" });
  // Bumped after a payment so the list is fetched again (the order is "Processing" now).
  const [reloadKey, setReloadKey] = useState(0);
  // Which order is being paid (its button is busy), what to tell the shopper about it, and an unconfirmed payment.
  const [paying, setPaying] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ number: number; text: string; tone: "info" | "error" } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<Unconfirmed | null>(null);
  // Which order's invoice is being prepared (its button is busy).
  const [invoicing, setInvoicing] = useState<number | null>(null);
  // The order whose "Return" popup is open.
  const [returning, setReturning] = useState<AccountOrder | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchOrders(token)
      .then((result) => {
        if (!cancelled) setState({ status: "ready", orders: result.items });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            status: "error",
            message: error instanceof ApiError ? error.message : "We couldn't load your orders. Please try again.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  async function payNow(order: AccountOrder) {
    if (!token || paying !== null) return;
    setPaying(order.number);
    setNotice(null);
    const say = (text: string, tone: "info" | "error" = "error") => setNotice({ number: order.number, text, tone });

    try {
      // Either confirm a payment that already went through, or start a fresh one (which gives a new order token).
      const resumed = unconfirmed?.number === order.number ? unconfirmed : null;
      const { accessToken, payment } = resumed ?? (await startOrderPayment(token, order.number));
      const result = await payForOrder({ number: order.number, accessToken }, payment, {
        onFailed: (text) => say(text),
        resume: resumed?.response ?? null,
      });

      if (result.type === "paid") {
        setUnconfirmed(null);
        say("Payment received. Thank you! Your order is now being processed.", "info");
        setReloadKey((key) => key + 1);
      } else if (result.type === "closed") {
        say("The payment window was closed. Press Pay now when you are ready.", "info");
      } else if (result.type === "failed") {
        say(result.message);
      } else {
        if (result.retryable) setUnconfirmed({ number: order.number, accessToken, payment, response: result.response });
        say(result.message);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout(); // the login ran out: AccountShell shows the login form
        return;
      }
      say(error instanceof ApiError ? error.message : "We couldn't start the payment just now. Please try again.");
    } finally {
      setPaying(null);
    }
  }

  async function getInvoice(order: AccountOrder) {
    if (!token || invoicing !== null) return;
    setInvoicing(order.number);
    setNotice(null);
    try {
      await downloadInvoice(token, order.number);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout(); // the login ran out: AccountShell shows the login form
        return;
      }
      setNotice({
        number: order.number,
        text: error instanceof ApiError ? error.message : "We couldn't prepare your invoice. Please try again.",
        tone: "error",
      });
    } finally {
      setInvoicing(null);
    }
  }

  if (!token) return null; // AccountShell shows the login form instead

  return (
    <>
      <h2 className={sectionHeading}>Orders</h2>

      {state.status === "loading" && <p className="mt-5 text-[#777]">Loading your orders…</p>}

      {state.status === "error" && (
        <p role="alert" className={`${errorBox} mt-5`}>
          {state.message}
        </p>
      )}

      {state.status === "ready" && state.orders.length === 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-[3px] border border-[#eadcb6] bg-[#fbf3e0] px-5 py-4 text-[#6b4a10]">
          <p>No order has been made yet.</p>
          <Link href="/shop" className={`${primaryButton} !h-11 !px-6`}>
            Browse products
          </Link>
        </div>
      )}

      {state.status === "ready" && state.orders.length > 0 && (
        <ul className="mt-5 space-y-3">
          {state.orders.map((order) => {
            const progress = deliveryProgress(order);
            return (
              <li key={order.number}>
                <details className="group rounded-[3px] border border-[#e5e5e5] open:border-[#d9bd7a]">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-6 gap-y-1 p-4 marker:hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-gold [&::-webkit-details-marker]:hidden">
                    <span className="min-w-[80px] font-bold text-black">#{order.number}</span>
                    <span className="min-w-[130px]">{dateFormat.format(new Date(order.createdAt))}</span>
                    <span className="min-w-[110px] font-semibold text-brand-gold-dark">{orderStatusLabel(order)}</span>
                    <span className="ml-auto font-semibold text-black">{rupees.format(order.total)}</span>
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      className="h-5 w-5 fill-none stroke-current transition-transform duration-200 group-open:rotate-180"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </summary>

                  <div className="space-y-4 border-t border-[#eee] p-4">
                    {/* Paid orders show how far they have got: Order Confirmed, Shipped, Delivered. */}
                    {progress && (
                      <div className="px-1 pt-1 pb-3">
                        <DeliveryTracker done={progress} />
                      </div>
                    )}
                    <ul className="divide-y divide-[#f1f1f1]">
                      {order.items.map((item) => (
                        <li key={item.slug} className="flex justify-between gap-4 py-2">
                          <span>
                            {item.name}
                            {item.size ? <span className="text-[#777]"> · {item.size}</span> : null}
                            <span className="text-[#777]"> × {item.qty}</span>
                          </span>
                          <span className="shrink-0">{rupees.format(item.lineTotal)}</span>
                        </li>
                      ))}
                    </ul>

                    <dl className="space-y-1 text-[14px]">
                      <div className="flex justify-between gap-4">
                        <dt>Subtotal</dt>
                        <dd>{rupees.format(order.subtotal)}</dd>
                      </div>
                      {order.discountTotal > 0 && (
                        <div className="flex justify-between gap-4">
                          <dt>Coupon{order.coupon ? ` (${order.coupon.code})` : ""}</dt>
                          <dd>−{rupees.format(order.discountTotal)}</dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-4">
                        <dt>Shipping</dt>
                        <dd>{order.shippingTotal > 0 ? rupees.format(order.shippingTotal) : "Free"}</dd>
                      </div>
                      <div className="flex justify-between gap-4 font-bold text-black">
                        <dt>Total</dt>
                        <dd>{rupees.format(order.total)}</dd>
                      </div>
                    </dl>

                    <div className="text-[14px]">
                      <p className="font-semibold text-black">Shipping address</p>
                      <p className="mt-1 text-[#555]">
                        {order.shipping.firstName} {order.shipping.lastName}, {formatAddress(order.shipping)}
                      </p>
                    </div>

                    {order.tracking && (
                      <p className="text-[14px]">
                        <span className="font-semibold text-black">Tracking:</span> {order.tracking.carrier ? `${order.tracking.carrier} · ` : ""}
                        {order.tracking.trackingNumber}
                      </p>
                    )}

                    {/* Once the shop has marked the order Delivered: Return (opens a form) and the invoice as a PDF, at the bottom of the opened order. */}
                    {canDownloadInvoice(order) && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {canRequestReturn(order) && (
                          <button type="button" onClick={() => setReturning(order)} className={`${secondaryButton} !h-9 gap-1.5 !px-4 !text-[11px] !tracking-[0.1em]`}>
                            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                            </svg>
                            Return
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => getInvoice(order)}
                          disabled={invoicing !== null}
                          className={`${secondaryButton} !h-9 gap-1.5 !px-4 !text-[11px] !tracking-[0.1em] disabled:cursor-not-allowed disabled:opacity-60`}
                        >
                          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14" />
                          </svg>
                          {invoicing === order.number ? "Preparing…" : "Download invoice"}
                        </button>
                      </div>
                    )}
                  </div>
                </details>

                {order.canPay && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#eadcb6] bg-[#fbf3e0] px-4 py-3 text-[#6b4a10]">
                    <p className="text-[14px] leading-5">This order is waiting for its payment.</p>
                    <button type="button" onClick={() => payNow(order)} disabled={paying !== null} className={`${primaryButton} !h-11 !px-6`}>
                      {paying === order.number ? "Opening…" : unconfirmed?.number === order.number ? "Confirm payment" : "Pay now"}
                    </button>
                  </div>
                )}
                {notice?.number === order.number && (
                  <p role={notice.tone === "error" ? "alert" : "status"} className={`${notice.tone === "error" ? errorBox : successBox} mt-2`}>
                    {notice.text}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {returning && session && (
        <ReturnDialog key={returning.number} order={returning} name={session.customer.displayName} email={session.customer.email} token={session.token} onClose={() => setReturning(null)} />
      )}
    </>
  );
}
