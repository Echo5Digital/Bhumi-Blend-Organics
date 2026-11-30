"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { resetPassword } from "@/lib/auth";
import { TextField } from "@/components/checkout/Fields";
import { errorBox, primaryButton } from "./ui";

const MIN_PASSWORD = 8;

/** The messages without `field`'s (typing in a field takes its red message away). */
const without = (current: Record<string, string>, field: string) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== field));

// The page behind the link in the "Reset password" email: /my-account/reset-password?token=...
// The visitor chooses a new password; the backend checks the token (one hour, one use), sets it and logs every
// earlier login out. It doesn't log this visitor in: they go back to the login form with their new password.
// AccountShell shows this card instead of the login / dashboard on this one address.
export function ResetPasswordForm() {
  const token = useSearchParams().get("token")?.trim() ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // The backend said this link is no good (used, expired, or made up).
  const [linkProblem, setLinkProblem] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const found: Record<string, string> = {};
    if (password.length < MIN_PASSWORD) found.password = `Use at least ${MIN_PASSWORD} characters.`;
    if (confirm !== password) found.confirm = "The two passwords don't match.";
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(first === "password" ? "reset-password" : "reset-confirm")?.focus();
      return;
    }

    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (error) {
      if (error instanceof ApiError && error.code === "RESET_INVALID") {
        setLinkProblem(error.message);
      } else if (error instanceof ApiError && error.fields.password) {
        setErrors({ password: error.fields.password });
        document.getElementById("reset-password")?.focus();
      } else {
        setFormError(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4 p-6 sm:p-8">
        <h2 className="font-serif text-[22px] leading-snug text-[#222]">Password changed</h2>
        <p role="status" className="font-system text-[14px] leading-6 text-[#555]">
          Your password has been changed. You can now log in with your new password.
        </p>
        <Link href="/my-account" className={`${primaryButton} w-full`}>
          Log in
        </Link>
      </div>
    );
  }

  if (!token || linkProblem) {
    return (
      <div className="space-y-4 p-6 sm:p-8">
        <h2 className="font-serif text-[22px] leading-snug text-[#222]">This link can&apos;t be used</h2>
        <p role="alert" className="font-system text-[14px] leading-6 text-[#555]">
          {linkProblem || "This reset link is incomplete."} Go back to the login form and choose &ldquo;Forgot your password?&rdquo; to get a new one.
        </p>
        <Link href="/my-account" className={`${primaryButton} w-full`}>
          Back to log in
        </Link>
      </div>
    );
  }

  return (
    <form aria-label="Choose a new password" noValidate onSubmit={submit} className="space-y-4 p-6 sm:p-8">
      <div>
        <h2 className="font-serif text-[22px] leading-snug text-[#222]">Choose a new password</h2>
        <p className="mt-2 font-system text-[14px] leading-6 text-[#555]">Enter a new password for your account.</p>
      </div>

      <TextField
        id="reset-password"
        label="New password"
        type="password"
        autoComplete="new-password"
        value={password}
        error={errors.password}
        onChange={(value) => {
          setPassword(value);
          setErrors((current) => without(current, "password"));
        }}
      />
      {!errors.password && <p className="-mt-2 font-system text-[12px] leading-4 text-[#777]">At least {MIN_PASSWORD} characters.</p>}
      <TextField
        id="reset-confirm"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        value={confirm}
        error={errors.confirm}
        onChange={(value) => {
          setConfirm(value);
          setErrors((current) => without(current, "confirm"));
        }}
      />

      {formError && (
        <p role="alert" className={errorBox}>
          {formError}
        </p>
      )}

      <button type="submit" disabled={busy} className={`${primaryButton} w-full`}>
        {busy ? "Saving…" : "Save new password"}
      </button>
    </form>
  );
}
