import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ErrorNotice, Notice, PageTitle, Pagination, useTitle } from "../components/ui";
import { ApiError, api, openProtectedFile } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime, timeAgo } from "../lib/format";
import type { ReturnList, ReturnRow } from "../lib/types";
import { useApi } from "../lib/useApi";

// The return requests shoppers send with the "Return" button on a delivered order (My Account → Orders). An
// inbox: a request is "New" until you mark it as handled. A receipt they attached opens with "View file".
// Nothing here changes the order itself; use "Reply" to answer by email.

type Tab = "all" | "new" | "handled";
const TABS: Tab[] = ["all", "new", "handled"];
const TAB_LABELS: Record<Tab, string> = { all: "All", new: "New", handled: "Handled" };
const BULK = [
  { value: "handled", label: "Mark as handled" },
  { value: "unhandled", label: "Mark as new" },
  { value: "delete", label: "Delete permanently" },
] as const;

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export function Returns() {
  useTitle("Returns");
  const { token } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = (TABS.includes(params.get("status") as Tab) ? params.get("status") : "all") as Tab;
  const search = params.get("search") ?? "";
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);

  const [searchText, setSearchText] = useState(search);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState("");
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  /** Change some filters; any change but paging goes back to page 1. */
  const update = (changes: Record<string, string | null>) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === "") next.delete(key);
        else next.set(key, value);
      }
      if (!("page" in changes)) next.delete("page");
      return next;
    });

  const query = new URLSearchParams({ status, page: String(page), limit: "20" });
  if (search) query.set("search", search);
  const { data, error, loading, reload } = useApi<ReturnList>(`/admin/returns?${query}`);
  const counts = data?.counts;
  const rows = data?.items ?? [];
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  // Showing requests is looking at them: tell the backend which new ones are on screen, so the red bell in the top
  // bar goes away. The list itself is not fetched again, so the red dots stay beside them until you leave or reload.
  useEffect(() => {
    const unseen = (data?.items ?? []).filter((row) => !row.isSeen).map((row) => row.id);
    if (unseen.length === 0) return;
    api("/admin/returns/seen", { method: "POST", token, body: { ids: unseen } })
      .then(() => window.dispatchEvent(new Event("admin:returns-changed")))
      .catch(() => {
        // not worth a message: the bell simply stays until the next visit
      });
  }, [data, token]);

  /** Something changed: refresh this list and the "new" number in the menu. */
  function changed(text: string) {
    setMessage({ kind: "success", text });
    setSelected(new Set());
    reload();
    window.dispatchEvent(new Event("admin:returns-changed"));
  }
  const failed = (caught: unknown) => setMessage({ kind: "error", text: caught instanceof ApiError ? caught.message : "Something went wrong." });

  async function setHandled(row: ReturnRow, isHandled: boolean) {
    setBusy(true);
    try {
      await api(`/admin/returns/${row.id}`, { method: "PATCH", token, body: { isHandled } });
      changed(isHandled ? `The return request from ${row.name} is marked as handled.` : `The return request from ${row.name} is marked as new.`);
    } catch (caught) {
      failed(caught);
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: ReturnRow) {
    if (!window.confirm(`Delete the return request from ${row.name} for good?`)) return;
    setBusy(true);
    try {
      await api(`/admin/returns/${row.id}`, { method: "DELETE", token });
      changed(`The return request from ${row.name} is deleted.`);
    } catch (caught) {
      failed(caught);
    } finally {
      setBusy(false);
    }
  }

  async function viewFile(row: ReturnRow) {
    try {
      await openProtectedFile(`/admin/returns/${row.id}/file`, token);
    } catch (caught) {
      failed(caught);
    }
  }

  async function applyBulk(event: FormEvent) {
    event.preventDefault();
    if (!bulk || selected.size === 0) return;
    if (bulk === "delete" && !window.confirm(`Delete ${selected.size} ${selected.size === 1 ? "return request" : "return requests"} for good?`)) return;
    setBusy(true);
    try {
      const result = await api<{ updated: number }>("/admin/returns/bulk", { method: "POST", token, body: { ids: [...selected], action: bulk } });
      setBulk("");
      const noun = result.updated === 1 ? "return request" : "return requests";
      changed(`${result.updated} ${noun} ${bulk === "handled" ? "marked as handled" : bulk === "unhandled" ? "marked as new" : "deleted"}.`);
    } catch (caught) {
      failed(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageTitle title="Returns" />

      {message && <Notice kind={message.kind} onDismiss={() => setMessage(null)}>{message.text}</Notice>}
      <ErrorNotice error={error} />

      <ul className="subsubsub">
        {TABS.map((tab) => (
          <li key={tab}>
            <a
              href="#"
              className={status === tab ? "current" : ""}
              onClick={(event) => {
                event.preventDefault();
                update({ status: tab === "all" ? null : tab });
              }}
            >
              {TAB_LABELS[tab]} <span className="num">({counts?.[tab] ?? 0})</span>
            </a>
          </li>
        ))}
      </ul>

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          update({ search: searchText.trim() });
        }}
      >
        <span className="right" style={{ marginLeft: 0, order: 2 }}>
          <span className="search-box">
            <input type="search" aria-label="Search return requests" placeholder="Name, email, order number or words in the message" value={searchText} onChange={(event) => setSearchText(event.target.value)} />
            <button type="submit" className="btn">
              Search returns
            </button>
          </span>
        </span>
      </form>

      <form className="toolbar" onSubmit={applyBulk}>
        <select aria-label="Bulk actions" value={bulk} onChange={(event) => setBulk(event.target.value)}>
          <option value="">Bulk actions</option>
          {BULK.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="submit" className="btn" disabled={busy || !bulk || selected.size === 0}>
          Apply
        </button>
        <Pagination page={data?.page ?? 1} pages={data?.pages ?? 1} total={data?.total ?? 0} onPage={(next) => update({ page: String(next) })} noun="return requests" />
      </form>

      <div className={`table-wrap ${loading && data ? "loading-dim" : ""}`}>
        <table className="list stack">
          <thead>
            <tr>
              <th className="check">
                <input
                  type="checkbox"
                  aria-label="Select all return requests on this page"
                  checked={allSelected}
                  onChange={(event) => setSelected(event.target.checked ? new Set(rows.map((row) => row.id)) : new Set())}
                />
              </th>
              <th>From</th>
              <th>Order</th>
              <th>Message</th>
              <th>Received</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  {loading ? "Loading return requests…" : status === "all" && !search ? "No return requests yet. What shoppers send with the “Return” button on a delivered order appears here." : "No return requests found."}
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="check">
                  <input
                    type="checkbox"
                    aria-label={`Select the return request from ${row.name}`}
                    checked={selected.has(row.id)}
                    onChange={(event) =>
                      setSelected((previous) => {
                        const next = new Set(previous);
                        if (event.target.checked) next.add(row.id);
                        else next.delete(row.id);
                        return next;
                      })
                    }
                  />
                </td>
                <td className="author-cell">
                  {!row.isSeen && <span className="unseen-dot" title="Just arrived" aria-label="Just arrived" />}
                  <span style={row.isHandled ? undefined : { fontWeight: 700 }}>{row.name}</span>
                  <div className="muted" style={{ fontSize: 12, wordBreak: "break-all" }}>
                    {row.email}
                  </div>
                  <div className="row-actions">
                    <span>
                      <a href={`mailto:${row.email}?subject=${encodeURIComponent(`Re: your return request for order #${row.order}`)}`}>Reply</a>
                    </span>
                    <span>
                      <button type="button" className="link-button" disabled={busy} onClick={() => setHandled(row, !row.isHandled)}>
                        {row.isHandled ? "Mark as new" : "Mark as handled"}
                      </button>
                    </span>
                    <span>
                      <button type="button" className="link-button danger" disabled={busy} onClick={() => remove(row)}>
                        Delete
                      </button>
                    </span>
                  </div>
                </td>
                <td>
                  <Link to={`/orders/${row.order}`} className="strong">
                    #{row.order}
                  </Link>
                  {row.orderReference && row.orderReference.replace("#", "") !== String(row.order) && (
                    <div className="muted" style={{ fontSize: 12, wordBreak: "break-word" }}>
                      Reference: {row.orderReference}
                    </div>
                  )}
                </td>
                <td className="review-cell">
                  <div className="review-text">{row.message}</div>
                  {row.attachment && (
                    <div style={{ fontSize: 12, marginTop: 4 }}>
                      Receipt:{" "}
                      <button type="button" className="link-button" onClick={() => viewFile(row)}>
                        View file
                      </button>{" "}
                      <span className="muted">
                        ({row.attachment.filename}, {fileSize(row.attachment.size)})
                      </span>
                    </div>
                  )}
                </td>
                <td title={formatDateTime(row.createdAt)}>{timeAgo(row.createdAt)}</td>
                <td>
                  <span className={`badge ${row.isHandled ? "completed" : "pending"}`}>{row.isHandled ? "Handled" : "New"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="toolbar">
        <Pagination page={data?.page ?? 1} pages={data?.pages ?? 1} total={data?.total ?? 0} onPage={(next) => update({ page: String(next) })} noun="return requests" />
      </div>
    </div>
  );
}
