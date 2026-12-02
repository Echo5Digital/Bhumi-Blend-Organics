"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MAX_RETURN_FILE, RETURN_FILE_TYPES, sendReturnRequest, type AccountOrder } from "@/lib/account";
import { ApiError } from "@/lib/api";
import { logout } from "@/lib/auth";
import { errorBox, primaryButton, secondaryButton } from "./ui";

// The popup behind the "Return" button on a delivered order (My Account → Orders): Reason, Name, Email, Order
// reference (typed, or a receipt / invoice attached) and Message. It is sent to the shop and appears in the
// admin's Returns screen. A native <dialog>: the page behind it is switched off, Esc closes it, and the keyboard
// stays inside it. It is only on the page while it is open, so every time it opens the form starts afresh.

type Field = "name" | "email" | "orderReference" | "message" | "file";
type Errors = Partial<Record<Field, string>>;

const input =
  "h-11 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 font-system text-[15px] text-[#1e1e1e] transition-colors duration-200 placeholder:text-[#a3a3a3] hover:border-[#9a9a9a] focus:border-brand-gold focus:outline-2 focus:outline-offset-0 focus:outline-brand-gold/30";
const labelClass = "mb-1.5 block font-system text-[14px] font-semibold text-[#1e1e1e]";

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const goodFile = (file: File) => /\.(pdf|jpe?g|png|webp)$/i.test(file.name);

function Row({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div>
      {label && (
        <label htmlFor={id} className={labelClass}>
          {label}
        </label>
      )}
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 font-system text-[12px] leading-4 text-[#cc1818]">
          {error}
        </p>
      )}
    </div>
  );
}

export function ReturnDialog({ order, name, email, token, onClose }: { order: AccountOrder; name: string; email: string; token: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [values, setValues] = useState({ name, email, message: "", reference: `#${order.number}` });
  // "Type it" (the order number, already filled in) or "Upload file" (a receipt / invoice).
  const [mode, setMode] = useState<"type" | "file">("type");
  const [file, setFile] = useState<File | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    // Keep the page behind from scrolling while the popup is open.
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // (No close() here: when this unmounts the dialog leaves the page and so leaves the top layer; closing it
    // would also fire "close" and tell the page to hide a popup that React is only re-mounting in development.)
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  const problems: Errors = {};
  if (!values.name.trim()) problems.name = "Please enter your name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) problems.email = "Please enter a valid email address.";
  if (values.message.trim().length < 5) problems.message = "Please tell us why you'd like to return this order.";
  if (mode === "type" && !values.reference.trim()) problems.orderReference = "Please type your order number.";
  if (mode === "file") {
    if (!file) problems.file = "Please choose your receipt or invoice.";
    else if (!goodFile(file)) problems.file = "Please choose a PDF, JPG, PNG or WebP file.";
    else if (file.size > MAX_RETURN_FILE) problems.file = `That file is too large (${MAX_RETURN_FILE / 1024 / 1024} MB at most).`;
  }
  const shown: Errors = {};
  for (const field of ["name", "email", "orderReference", "message", "file"] as const) {
    const message = serverErrors[field] ?? (attempted ? problems[field] : undefined);
    if (message) shown[field] = message;
  }

  const change = (field: "name" | "email" | "message" | "reference", value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => ({ ...current, [field === "reference" ? "orderReference" : field]: undefined }));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    setFormError("");
    const first = (["name", "email", "orderReference", "message", "file"] as const).find((field) => problems[field]);
    if (first) {
      document.getElementById(`return-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await sendReturnRequest(token, order.number, {
        name: values.name.trim(),
        email: values.email.trim(),
        orderReference: mode === "type" ? values.reference.trim() : "",
        message: values.message.trim(),
        file: mode === "file" ? file : null,
      });
      setSent(true);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout(); // the login ran out: AccountShell shows the login form
        return;
      }
      if (error instanceof ApiError) {
        const fields: Errors = {};
        for (const key of ["name", "email", "orderReference", "message", "file"] as const) if (error.fields[key]) fields[key] = error.fields[key];
        setServerErrors(fields);
        if (Object.keys(fields).length === 0) setFormError(error.message);
      } else {
        setFormError("Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  const tab = (value: "type" | "file", text: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => setMode(value)}
      className={`cursor-pointer rounded-full px-3.5 py-1.5 font-system text-[12px] font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-gold ${
        mode === value ? "bg-white text-[#1e1e1e] shadow-[0_1px_4px_rgba(0,0,0,0.18)]" : "text-[#777] hover:text-[#1e1e1e]"
      }`}
    >
      {text}
    </button>
  );

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dark area around the popup (the dialog box itself, not what is inside it) closes it.
        if (event.target === dialog.current && !busy) dialog.current?.close();
      }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-[520px] overflow-y-auto rounded-2xl border border-[#eadcb6] bg-white p-0 text-[#444] shadow-[0_30px_60px_-30px_rgba(60,40,10,0.6)] backdrop:bg-black/45"
    >
      <div className="relative p-6 sm:p-7">
        <button
          type="button"
          onClick={() => dialog.current?.close()}
          aria-label="Close"
          className="absolute top-4 right-4 grid h-9 w-9 cursor-pointer place-items-center rounded-full text-[#555] transition-colors duration-200 hover:bg-[#f3f3f3] focus-visible:outline-2 focus-visible:outline-brand-gold"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>

        {sent ? (
          <div className="py-6 text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#fbf3e0] text-brand-gold-dark">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-7 w-7 fill-none stroke-current" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
            <h3 id={titleId} className="mt-4 font-serif text-[24px] leading-snug text-[#222]">
              Return request sent
            </h3>
            <p role="status" className="mx-auto mt-2 max-w-[360px] text-[15px] leading-6">
              Thank you. We have your request for order #{order.number} and will get back to you by email.
            </p>
            <button type="button" onClick={() => dialog.current?.close()} className={`${secondaryButton} mt-6 !h-11 !px-8`}>
              Close
            </button>
          </div>
        ) : (
          <form noValidate onSubmit={submit} className="space-y-4">
            <div className="pr-10">
              <h3 id={titleId} className="font-serif text-[24px] leading-snug text-[#222]">
                Return request
              </h3>
              <p className="text-[14px] text-[#777]">Order #{order.number}</p>
            </div>

            <div>
              <span className={labelClass}>Reason</span>
              <div className="flex h-11 items-center gap-2.5 rounded-[8px] border border-[#d4d4d4] bg-[#f3f3f3] px-3 font-system text-[15px] font-semibold text-[#1e1e1e]">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-brand-gold-dark" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                </svg>
                Return
              </div>
            </div>

            <Row id="return-name" label="Name" error={shown.name}>
              <input id="return-name" type="text" autoComplete="name" placeholder="Your full name" value={values.name} onChange={(event) => change("name", event.target.value)} aria-invalid={shown.name ? true : undefined} aria-describedby={shown.name ? "return-name-error" : undefined} className={input} />
            </Row>

            <Row id="return-email" label="Email" error={shown.email}>
              <input id="return-email" type="email" autoComplete="email" placeholder="you@example.com" value={values.email} onChange={(event) => change("email", event.target.value)} aria-invalid={shown.email ? true : undefined} aria-describedby={shown.email ? "return-email-error" : undefined} className={input} />
            </Row>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <span className="font-system text-[14px] font-semibold text-[#1e1e1e]">Order reference</span>
                <div role="group" aria-label="How to give the order reference" className="inline-flex rounded-full bg-[#f1f1f1] p-0.5">
                  {tab("type", "Type it")}
                  {tab("file", "Upload file")}
                </div>
              </div>
              {mode === "type" ? (
                <Row id="return-orderReference" label="" error={shown.orderReference}>
                  <input id="return-orderReference" type="text" aria-label="Order reference" placeholder="Your order number" maxLength={120} value={values.reference} onChange={(event) => change("reference", event.target.value)} aria-invalid={shown.orderReference ? true : undefined} aria-describedby={shown.orderReference ? "return-orderReference-error" : undefined} className={input} />
                </Row>
              ) : (
                <div>
                  <label
                    htmlFor="return-file"
                    className={`flex min-h-[88px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed bg-[#fbf7ee] px-4 py-5 text-center font-system text-[14px] text-[#555] transition-colors duration-200 hover:bg-[#f8f0dc] ${shown.file ? "border-[#cc1818]" : "border-[#d9bd7a]"}`}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-[#8a8a8a]" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" />
                    </svg>
                    {file ? (
                      <span className="break-all font-semibold text-[#1e1e1e]">
                        {file.name} <span className="font-normal text-[#777]">({fileSize(file.size)})</span>
                      </span>
                    ) : (
                      "Upload a PDF or image of your receipt/invoice"
                    )}
                  </label>
                  <input
                    id="return-file"
                    type="file"
                    accept={RETURN_FILE_TYPES}
                    className="sr-only"
                    aria-invalid={shown.file ? true : undefined}
                    aria-describedby={shown.file ? "return-file-error" : undefined}
                    onChange={(event) => {
                      setFile(event.target.files?.[0] ?? null);
                      setServerErrors((current) => ({ ...current, file: undefined }));
                    }}
                  />
                  {file && (
                    <button type="button" onClick={() => setFile(null)} className="mt-1.5 cursor-pointer font-system text-[13px] text-brand-gold-dark underline underline-offset-4 hover:text-brand-gold">
                      Remove file
                    </button>
                  )}
                  {shown.file && (
                    <p id="return-file-error" role="alert" className="mt-1.5 font-system text-[12px] leading-4 text-[#cc1818]">
                      {shown.file}
                    </p>
                  )}
                </div>
              )}
            </div>

            <Row id="return-message" label="Message" error={shown.message}>
              <textarea
                id="return-message"
                rows={5}
                maxLength={2000}
                placeholder="Tell us why you'd like to return this order..."
                value={values.message}
                onChange={(event) => change("message", event.target.value)}
                aria-invalid={shown.message ? true : undefined}
                aria-describedby={shown.message ? "return-message-error" : undefined}
                className={`${input} block h-auto min-h-[120px] resize-y py-2.5 leading-6`}
              />
            </Row>

            {formError && (
              <p role="alert" className={errorBox}>
                {formError}
              </p>
            )}

            <button type="submit" disabled={busy} className={`${primaryButton} w-full`}>
              {busy ? "Sending…" : "Submit Return Request"}
            </button>
          </form>
        )}
      </div>
    </dialog>
  );
}
