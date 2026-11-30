import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { ErrorNotice, Field, Loading, Notice, PageTitle, useTitle } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { useAuth, type Admin } from "../lib/auth";
import type { AdminUserRow } from "../lib/types";
import { useApi } from "../lib/useApi";

// Add a user, or change one: name, email address (the login ID), a new password, on / off. The password is
// only ever typed or generated here: it is stored scrambled, so nobody (not even this screen) can show it again.

const MIN_PASSWORD = 10;
const MAX_PASSWORD = 72;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 56 characters with no look-alikes (no I, l, O, o, 0, 1); 224 = 4 x 56, so every character is equally likely.
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
function randomPassword(): string {
  const out: string[] = [];
  while (out.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 224 && out.length < 16) out.push(CHARS[byte % CHARS.length]!);
    }
  }
  return out.join("");
}

type SaveResult = { user: AdminUserRow; admin?: Admin; token?: string };

function UserForm({ initial }: { initial: AdminUserRow | null }) {
  const { token, updateSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const creating = initial === null;
  const isYou = initial?.isYou ?? false;
  useTitle(creating ? "Add user" : `User ${initial.name}`);

  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);

  const [errors, setErrors] = useState<Record<string, string>>({});
  // Right after adding someone this page opens on their new account, with a reminder to pass the details on.
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(
    (location.state as { created?: boolean } | null)?.created
      ? { kind: "success", text: "User added. Give them their email address and the password you set: the password can't be shown again." }
      : null,
  );
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Please enter a name.";
    if (!EMAIL.test(email.trim())) found.email = "Please enter a valid email address.";
    if (creating || password !== "") {
      if (password.length < MIN_PASSWORD) found.password = `Use at least ${MIN_PASSWORD} characters.`;
      else if (password.length > MAX_PASSWORD) found.password = `Use ${MAX_PASSWORD} characters at most.`;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const body = {
      name: name.trim(),
      email: email.trim(),
      ...(password !== "" && { password }),
      ...(!creating && !isYou && { isActive }),
    };

    setBusy(true);
    try {
      if (creating) {
        const result = await api<SaveResult>("/admin/users", { method: "POST", token, body });
        navigate(`/users/${result.user.id}`, { replace: true, state: { created: true } });
      } else {
        const result = await api<SaveResult>(`/admin/users/${initial.id}`, { method: "PATCH", token, body });
        // Editing yourself: the top bar shows the new name, and a new password comes with a fresh login (the old one ended).
        if (result.admin && token) updateSession(result.admin, result.token ?? token);
        setMessage({
          kind: "success",
          text: password
            ? isYou
              ? "Saved. Your password is changed, and anywhere else you were logged in has been logged out."
              : `Saved. ${name.trim()}'s password is changed, and anywhere they were logged in has been logged out.`
            : "User saved.",
        });
        setPassword("");
        setShowPassword(false);
      }
    } catch (caught) {
      if (caught instanceof ApiError) {
        setErrors(caught.fields);
        setMessage({ kind: "error", text: Object.keys(caught.fields).length > 0 ? "Please fix the highlighted fields." : caught.message });
      } else setMessage({ kind: "error", text: "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!initial || !window.confirm(`Delete ${initial.name} (${initial.email}) for good? They won't be able to log in any more.`)) return;
    try {
      await api(`/admin/users/${initial.id}`, { method: "DELETE", token });
      navigate("/users", { replace: true });
    } catch (caught) {
      setMessage({ kind: "error", text: caught instanceof ApiError ? caught.message : "Something went wrong." });
    }
  }

  return (
    <div className="page">
      <PageTitle title={creating ? "Add new user" : "Edit user"}>
        <Link to="/users" className="btn">
          ← All users
        </Link>
      </PageTitle>
      {message && <Notice kind={message.kind} onDismiss={() => setMessage(null)}>{message.text}</Notice>}

      <form onSubmit={save} noValidate>
        <div className="grid-2">
          <section className="card">
            <div className="card-head">
              <h2>User details</h2>
            </div>
            <div className="body field-grid">
              <div className="full">
                <Field label="Name" htmlFor="name" error={errors.name} hint="Shown in the top bar when they are logged in.">
                  <input id="name" type="text" autoComplete="off" value={name} className={errors.name ? "invalid" : ""} onChange={(event) => setName(event.target.value)} />
                </Field>
              </div>
              <div className="full">
                <Field label="Email address (their login ID)" htmlFor="email" error={errors.email} hint="They log in with this address and the password below.">
                  <input id="email" type="email" autoComplete="off" value={email} className={errors.email ? "invalid" : ""} onChange={(event) => setEmail(event.target.value)} />
                </Field>
              </div>
              <div className="full">
                <Field
                  label={creating ? "Password" : "New password"}
                  htmlFor="password"
                  error={errors.password}
                  hint={
                    creating
                      ? `At least ${MIN_PASSWORD} characters. Tell them the password yourself: it can't be shown again.`
                      : `Leave empty to keep the current password. A new one logs them out of anywhere they are logged in now. At least ${MIN_PASSWORD} characters.`
                  }
                >
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      className={errors.password ? "invalid" : ""}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                    <button type="button" className="btn" onClick={() => setShowPassword((value) => !value)}>
                      {showPassword ? "Hide" : "Show"}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setPassword(randomPassword());
                        setShowPassword(true); // so you can read it and pass it on
                      }}
                    >
                      Generate
                    </button>
                  </div>
                </Field>
              </div>
            </div>
          </section>

          <aside>
            <section className="card">
              <div className="card-head">
                <h2>Account</h2>
              </div>
              <div className="body stack">
                {creating ? (
                  <p className="hint" style={{ margin: 0 }}>
                    The new user can log in straight away.
                  </p>
                ) : (
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input type="checkbox" checked={isYou ? true : isActive} disabled={isYou} onChange={(event) => setIsActive(event.target.checked)} />
                    Can log in
                  </label>
                )}
                {isYou && (
                  <p className="hint" style={{ margin: 0 }}>
                    This is your own account, so it can&apos;t be switched off or deleted.
                  </p>
                )}
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="submit" className="btn primary" disabled={busy}>
                    {busy ? "Saving…" : creating ? "Add user" : "Save changes"}
                  </button>
                </div>
                {!creating && !isYou && (
                  <button type="button" className="link-button danger" onClick={remove} style={{ textAlign: "left" }}>
                    Delete user
                  </button>
                )}
              </div>
            </section>
          </aside>
        </div>
      </form>
    </div>
  );
}

export function UserEdit() {
  const { id } = useParams();
  const creating = id === undefined;
  // (there is no single-user request: the list is short, and it also says which one is you)
  const list = useApi<{ items: AdminUserRow[] }>(creating ? null : "/admin/users");
  const user = list.data?.items.find((item) => item.id === id);

  if (!creating && !user) {
    return (
      <div className="page">
        <PageTitle title="Edit user" />
        <ErrorNotice error={list.error} />
        {!list.error && !list.data && <Loading />}
        {list.data && <Notice kind="error">There is no such user.</Notice>}
        <Link to="/users">← All users</Link>
      </div>
    );
  }
  return <UserForm key={id ?? "new"} initial={creating ? null : user!} />;
}
