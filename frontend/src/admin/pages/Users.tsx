import { useState } from "react";
import { Link } from "react-router";
import { ErrorNotice, Notice, PageTitle, useTitle } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, formatDateTime, timeAgo } from "../lib/format";
import type { AdminUserRow } from "../lib/types";
import { useApi } from "../lib/useApi";

// The people who can log in to this admin panel. Add someone with the button above (a name, an email address
// and a password you choose), and tell them the details yourself: the password is never shown again or emailed.

export function Users() {
  useTitle("Users");
  const { token } = useAuth();
  const { data, error, loading, reload } = useApi<{ items: AdminUserRow[]; total: number }>("/admin/users");
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = data?.items ?? [];

  const failed = (caught: unknown) => setMessage({ kind: "error", text: caught instanceof ApiError ? caught.message : "Something went wrong." });

  async function setActive(user: AdminUserRow, isActive: boolean) {
    if (!isActive && !window.confirm(`Switch off ${user.name}? They won't be able to log in, and anywhere they are logged in now stops working.`)) return;
    setBusy(true);
    try {
      await api(`/admin/users/${user.id}`, { method: "PATCH", token, body: { isActive } });
      setMessage({ kind: "success", text: isActive ? `${user.name} can log in again.` : `${user.name} is switched off.` });
      reload();
    } catch (caught) {
      failed(caught);
    } finally {
      setBusy(false);
    }
  }

  async function remove(user: AdminUserRow) {
    if (!window.confirm(`Delete ${user.name} (${user.email}) for good? They won't be able to log in any more.`)) return;
    setBusy(true);
    try {
      await api(`/admin/users/${user.id}`, { method: "DELETE", token });
      setMessage({ kind: "success", text: `${user.name} is deleted.` });
      reload();
    } catch (caught) {
      failed(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageTitle title="Users">
        <Link to="/users/new" className="btn">
          Add user
        </Link>
      </PageTitle>
      <p className="hint" style={{ marginTop: 0 }}>
        People who can log in to this admin panel, with their email address and the password you set. Everyone listed here can do everything in the admin, including adding and removing users.
      </p>
      {message && <Notice kind={message.kind} onDismiss={() => setMessage(null)}>{message.text}</Notice>}
      <ErrorNotice error={error} />

      <div className={`table-wrap ${loading && data ? "loading-dim" : ""}`}>
        <table className="list stack">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email address (login ID)</th>
              <th>Status</th>
              <th>Last login</th>
              <th>Added</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="empty">
                  {loading ? "Loading users…" : "No users found."}
                </td>
              </tr>
            )}
            {rows.map((user) => (
              <tr key={user.id}>
                <td>
                  <Link to={`/users/${user.id}`} className="strong">
                    {user.name}
                  </Link>
                  {user.isYou && <span className="muted"> (you)</span>}
                  <div className="row-actions">
                    <span>
                      <Link to={`/users/${user.id}`}>Edit</Link>
                    </span>
                    {!user.isYou && (
                      <span>
                        <button type="button" className="link-button" disabled={busy} onClick={() => setActive(user, !user.isActive)}>
                          {user.isActive ? "Switch off" : "Switch on"}
                        </button>
                      </span>
                    )}
                    {!user.isYou && (
                      <span>
                        <button type="button" className="link-button danger" disabled={busy} onClick={() => remove(user)}>
                          Delete
                        </button>
                      </span>
                    )}
                  </div>
                </td>
                <td style={{ wordBreak: "break-all" }}>{user.email}</td>
                <td>
                  <span className={`badge ${user.isActive ? "processing" : "cancelled"}`}>{user.isActive ? "Active" : "Switched off"}</span>
                </td>
                <td title={user.lastLoginAt ? formatDateTime(user.lastLoginAt) : undefined}>{user.lastLoginAt ? timeAgo(user.lastLoginAt) : "Never"}</td>
                <td>{formatDate(user.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
