"use client";

import { useState, type FormEvent } from "react";
import { addAddress, deleteAddress, updateAddress } from "@/lib/account";
import { ApiError } from "@/lib/api";
import { logout, updateCustomer, useSession, type Customer, type SavedAddress } from "@/lib/auth";
import {
  ADDRESS_FIELDS,
  emptyAddress,
  formatAddress,
  toAddress,
  validateAddress,
  type Address,
  type AddressErrors,
} from "@/lib/checkout";
import { AddressFields } from "@/components/checkout/AddressFields";
import { errorBox, primaryButton, secondaryButton, sectionHeading, textLink } from "./ui";

// The form for a new address, or for changing a saved one. It is only on the page while it is open, so every
// time it opens it starts afresh (from the shopper's name, or from the saved address).
function AddressForm({ initial, save, onClose }: { initial?: SavedAddress; save: (address: Address) => Promise<Customer>; onClose: () => void }) {
  const session = useSession();
  const [draft, setDraft] = useState<Address>(() =>
    initial ? toAddress(initial) : { ...emptyAddress, firstName: session?.customer.firstName ?? "", lastName: session?.customer.lastName ?? "" },
  );
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<AddressErrors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const clientErrors = validateAddress(draft);
  const shown: AddressErrors = {};
  for (const field of ADDRESS_FIELDS) {
    const message = serverErrors[field] ?? (attempted ? clientErrors[field] : undefined);
    if (message) shown[field] = message;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    setFormError("");
    const firstBad = ADDRESS_FIELDS.find((field) => clientErrors[field]);
    if (firstBad) {
      document.getElementById(`shipping-${firstBad}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      updateCustomer(await save(draft));
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout(); // the login ran out: AccountShell shows the login form
        return;
      }
      if (error instanceof ApiError) {
        const fields = Object.fromEntries(Object.entries(error.fields).filter(([key]) => (ADDRESS_FIELDS as readonly string[]).includes(key)));
        setServerErrors(fields);
        if (Object.keys(fields).length === 0) setFormError(error.message);
      } else {
        setFormError("Something went wrong. Please try again.");
      }
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-4 rounded-[3px] border border-[#d9bd7a] p-5">
      <AddressFields
        prefix="shipping"
        value={draft}
        errors={shown}
        onChange={(field, value) => {
          setDraft((current) => ({ ...current, [field]: value }));
          setServerErrors((current) => ({ ...current, [field]: undefined }));
        }}
        onBlur={() => {}}
      />
      {formError && (
        <p role="alert" className={errorBox}>
          {formError}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Saving…" : "Save address"}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// One saved address, with Edit and Delete (Delete asks once more before it removes anything).
function SavedAddressCard({ address, token, onEdit }: { address: SavedAddress; token: string; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setBusy(true);
    setError("");
    try {
      updateCustomer(await deleteAddress(token, address.id));
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        logout();
        return;
      }
      setError(failure instanceof ApiError ? failure.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col justify-between gap-4 rounded-[3px] border border-[#e5e5e5] p-5">
      <address className="text-[15px] leading-[1.7] not-italic text-[#444]">
        <span className="font-semibold text-black">
          {address.firstName} {address.lastName}
        </span>
        <br />
        {formatAddress(address)}
      </address>

      {error && (
        <p role="alert" className={errorBox}>
          {error}
        </p>
      )}

      {confirming ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px]">
          <span className="text-black">Delete this address?</span>
          <button type="button" onClick={remove} disabled={busy} className={`${textLink} font-semibold`}>
            {busy ? "Deleting…" : "Yes, delete"}
          </button>
          <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={textLink}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="flex gap-5 text-[14px]">
          <button type="button" onClick={onEdit} className={textLink}>
            Edit
          </button>
          <button type="button" onClick={() => setConfirming(true)} className={textLink}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

// /my-account/address — the shopper's saved addresses: add one, change one, delete one, and add another.
export function AddressesView() {
  const session = useSession();
  // Which form is open: a new address ("new"), a saved address (its id), or none.
  const [editing, setEditing] = useState<"new" | string | null>(null);
  if (!session) return null;
  const { token } = session;
  // A login saved before the list existed has none until AccountShell has refreshed it.
  const saved = session.customer.addressBook ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2 className={sectionHeading}>Address</h2>
        {saved.length > 0 && editing === null && (
          <button type="button" onClick={() => setEditing("new")} className={`${secondaryButton} !h-10 !px-5`}>
            Add another address
          </button>
        )}
      </div>

      {saved.length === 0 && editing !== "new" && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-[3px] border border-[#eadcb6] bg-[#fbf3e0] px-5 py-4 text-[#6b4a10]">
          <p>No address has been saved yet.</p>
          <button type="button" onClick={() => setEditing("new")} className={`${primaryButton} !h-11 !px-6`}>
            Add address
          </button>
        </div>
      )}

      {editing === "new" && (
        <div className="mt-5">
          <AddressForm save={(address) => addAddress(token, address)} onClose={() => setEditing(null)} />
        </div>
      )}

      {saved.length > 0 && (
        <ul className="mt-5 grid gap-5 lg:grid-cols-2">
          {saved.map((address) => (
            <li key={address.id} className={editing === address.id ? "lg:col-span-2" : undefined}>
              {editing === address.id ? (
                <AddressForm initial={address} save={(next) => updateAddress(token, address.id, next)} onClose={() => setEditing(null)} />
              ) : (
                <SavedAddressCard address={address} token={token} onEdit={() => setEditing(address.id)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
