import { useState } from "react";
import { Link } from "react-router";
import { MultiPick } from "../components/MultiPick";
import { ErrorNotice, Notice, PageTitle, useTitle } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { downloadCsv } from "../lib/csv";
import { EXPORT_COLUMNS, exportTable, type ExportProduct, type FieldKey } from "../lib/productCsv";
import type { Category } from "../lib/types";
import { useApi } from "../lib/useApi";

// Products → Export: a CSV file of the products, with a choice of columns, which products and which categories.
// A file made here can be brought back in with Products → Import.

const STATUSES = [
  { value: "all", label: "Export all products" },
  { value: "active", label: "Published products only" },
  { value: "hidden", label: "Hidden products only" },
];

export function ProductExport() {
  useTitle("Export products");
  const { token } = useAuth();
  const categories = useApi<{ items: Category[] }>("/admin/categories");
  const [columns, setColumns] = useState<string[]>([]);
  const [status, setStatus] = useState("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [meta, setMeta] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function generate() {
    setBusy(true);
    setMessage(null);
    try {
      const query = new URLSearchParams({ status });
      if (picked.length > 0) query.set("category", picked.join(","));
      if (meta) query.set("details", "1");
      const data = await api<{ items: ExportProduct[]; total: number }>(`/admin/products/export?${query}`, { token });
      if (data.items.length === 0) {
        setMessage({ kind: "error", text: "No products match those choices, so there is nothing to export." });
        return;
      }
      // Nothing picked means every column.
      const keys = (columns.length > 0 ? columns : EXPORT_COLUMNS.map((column) => column.key)) as FieldKey[];
      const names = new Map((categories.data?.items ?? []).map((item) => [item.slug, item.name]));
      const { header, rows } = exportTable(data.items, meta ? [...keys, "details"] : keys, names);
      const filename = `bhumiblend-products-${new Date().toLocaleDateString("en-CA")}.csv`;
      downloadCsv(filename, header, rows);
      setMessage({ kind: "success", text: `${data.total} ${data.total === 1 ? "product" : "products"} exported to ${filename}.` });
    } catch (caught) {
      setMessage({ kind: "error", text: caught instanceof ApiError ? caught.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageTitle title="Export products">
        <Link to="/products" className="btn">
          Back to products
        </Link>
      </PageTitle>
      {message && <Notice kind={message.kind} onDismiss={() => setMessage(null)}>{message.text}</Notice>}
      <ErrorNotice error={categories.error} />

      <section className="card tool-card">
        <header>
          <h2>Export products to a CSV file</h2>
        </header>
        <div className="body">
          <p>This tool allows you to generate and download a CSV file containing a list of all products.</p>
          <table className="form-table">
            <tbody>
              <tr>
                <th>Which columns should be exported?</th>
                <td>
                  <MultiPick label="Columns to export" placeholder="Export all columns" options={EXPORT_COLUMNS.map((column) => ({ value: column.key, label: column.label }))} value={columns} onChange={setColumns} />
                </td>
              </tr>
              <tr>
                <th>
                  <label htmlFor="export-status">Which products should be exported?</label>
                </th>
                <td>
                  <select id="export-status" className="tool-select" value={status} onChange={(event) => setStatus(event.target.value)}>
                    {STATUSES.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
              <tr>
                <th>Which product category should be exported?</th>
                <td>
                  <MultiPick label="Categories to export" placeholder="Export all categories" options={(categories.data?.items ?? []).map((item) => ({ value: item.slug, label: item.name }))} value={picked} onChange={setPicked} />
                </td>
              </tr>
              <tr>
                <th>
                  <label htmlFor="export-meta">Export custom meta?</label>
                </th>
                <td>
                  <label className="tool-check">
                    <input id="export-meta" type="checkbox" checked={meta} onChange={(event) => setMeta(event.target.checked)} /> Yes, export all custom meta
                  </label>
                  <p className="hint">Adds a “Page content (JSON)” column with each product’s page content (description, how to use, FAQ, gallery…).</p>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <footer className="card-foot">
          <button type="button" className="btn primary" disabled={busy} onClick={generate}>
            {busy ? "Generating…" : "Generate CSV"}
          </button>
        </footer>
      </section>
    </div>
  );
}
