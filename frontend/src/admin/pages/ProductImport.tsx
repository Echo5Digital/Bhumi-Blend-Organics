import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Notice, PageTitle, useTitle } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PRODUCT_FIELDS, buildImportRows, detectDelimiter, mappingProblem, parseCsv, suggestMapping, type FieldKey } from "../lib/productCsv";

// Products → Import, in the four steps of WooCommerce's importer: Upload CSV file → Column mapping → Import → Done!
// The file is read here (nothing is uploaded as a file); the rows go to the backend a few at a time, which checks each
// one with the same rules as Add New / Edit and adds or updates the product (services/productImport.ts).

type Step = "upload" | "map" | "import" | "done";
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Upload CSV file" },
  { key: "map", label: "Column mapping" },
  { key: "import", label: "Import" },
  { key: "done", label: "Done!" },
];

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 1000;
const BATCH = 25;

type RowResult = { line: number; status: "created" | "updated" | "skipped" | "failed"; name?: string; slug?: string; message?: string; warnings?: string[] };
const RESULT_LABEL: Record<RowResult["status"], { text: string; badge: string }> = {
  created: { text: "Added", badge: "instock" },
  updated: { text: "Updated", badge: "instock" },
  skipped: { text: "Skipped", badge: "pending" },
  failed: { text: "Failed", badge: "outofstock" },
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const shorten = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

export function ProductImport() {
  useTitle("Import products");
  const { token, logout } = useAuth();
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [delimiter, setDelimiter] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [table, setTable] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<(FieldKey | "")[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<RowResult[]>([]);
  const [stopped, setStopped] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Leaving while rows are still going in would stop the import half way: the browser asks first.
  useEffect(() => {
    if (step !== "import") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [step]);

  async function readFile(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setProblem(null);
    if (!/\.(csv|txt)$/i.test(file.name)) return setProblem("Please choose a CSV or TXT file.");
    if (file.size > MAX_BYTES) return setProblem("That file is too big: the most this tool takes is 5 MB.");
    let text: string;
    try {
      text = await file.text();
    } catch {
      return setProblem("That file couldn't be read. Please choose it again.");
    }
    const separator = delimiter.trim().toLowerCase() === "tab" ? "\t" : delimiter || detectDelimiter(text);
    const rows = parseCsv(text, separator);
    if (rows.length < 2) return setProblem("There are no products in that file: it needs a heading row and at least one product row.");
    if (rows.length - 1 > MAX_ROWS) return setProblem(`That file has ${rows.length - 1} rows. Up to ${MAX_ROWS} products can be imported at a time: please split it into smaller files.`);
    setTable(rows);
    setMapping(suggestMapping(rows[0].map((heading) => heading.trim())));
    setStep("map");
  }

  async function run() {
    const missing = mappingProblem(mapping, updateExisting);
    if (missing) return setProblem(missing);
    const chosen = mapping.filter(Boolean);
    if (new Set(chosen).size !== chosen.length) return setProblem("Each product field can be chosen for only one column.");
    const rows = buildImportRows(table, mapping);
    if (rows.length === 0) return setProblem("There is nothing to import: the columns chosen are empty in every row.");

    setProblem(null);
    setResults([]);
    setStopped(null);
    setProgress({ done: 0, total: rows.length });
    setStep("import");
    const all: RowResult[] = [];
    try {
      for (let start = 0; start < rows.length; start += BATCH) {
        const answer = await api<{ results: RowResult[] }>("/admin/products/import", { method: "POST", token, body: { updateExisting, rows: rows.slice(start, start + BATCH) } });
        all.push(...answer.results);
        setResults([...all]);
        setProgress({ done: Math.min(start + BATCH, rows.length), total: rows.length });
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) logout();
      setStopped(`The import stopped after ${plural(all.length, "row")} of ${rows.length}: ${caught instanceof ApiError ? caught.message : "something went wrong."} The rows before that were imported.`);
    }
    setShowLog(all.some((result) => result.status === "failed"));
    setStep("done");
  }

  function startAgain() {
    setStep("upload");
    setFile(null);
    setTable([]);
    setMapping([]);
    setResults([]);
    setStopped(null);
    setProblem(null);
    setShowLog(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  const current = STEPS.findIndex((entry) => entry.key === step);
  const count = (status: RowResult["status"]) => results.filter((result) => result.status === status).length;
  const headings = table[0] ?? [];
  const sample = (column: number) => {
    for (const row of table.slice(1, 6)) if ((row[column] ?? "").trim()) return shorten(row[column].trim(), 70);
    return "";
  };

  return (
    <div className="page">
      <PageTitle title="Import products">
        <Link to="/products" className="btn">
          Back to products
        </Link>
      </PageTitle>

      <ol className="import-steps" aria-label="Import progress">
        {STEPS.map((entry, index) => (
          <li key={entry.key} className={index === current ? "active" : index < current ? "done" : ""} aria-current={index === current ? "step" : undefined}>
            <span>{entry.label}</span>
          </li>
        ))}
      </ol>

      {problem && <Notice kind="error" onDismiss={() => setProblem(null)}>{problem}</Notice>}

      {step === "upload" && (
        <form className="card tool-card" onSubmit={readFile}>
          <header>
            <h2>Import products from a CSV file</h2>
          </header>
          <div className="body">
            <p>This tool allows you to import (or merge) product data to your store from a CSV or TXT file.</p>
            <p className="hint">A file made with Export works as it is, and so does a WooCommerce product export. Photos have to be on Cloudinary (upload them on the product’s page) or in the storefront’s folder, like /Hair-Oil.jpg.</p>
            <table className="form-table">
              <tbody>
                <tr>
                  <th>
                    <label htmlFor="import-file">Choose a CSV file from your computer:</label>
                  </th>
                  <td>
                    <input
                      id="import-file"
                      ref={fileInput}
                      type="file"
                      accept=".csv,.txt,text/csv,text/plain"
                      onChange={(event) => {
                        setFile(event.target.files?.[0] ?? null);
                        setProblem(null);
                      }}
                    />
                    <p className="hint">Maximum size: 5 MB</p>
                  </td>
                </tr>
                <tr>
                  <th>
                    <label htmlFor="import-update">Update existing products</label>
                  </th>
                  <td>
                    <label className="tool-check">
                      <input id="import-update" type="checkbox" checked={updateExisting} onChange={(event) => setUpdateExisting(event.target.checked)} />
                      <span>Existing products that match by ID, SKU or slug will be updated. Other products that do not exist will be skipped.</span>
                    </label>
                    <p className="hint">Left unticked, new products are added and rows that match a product already in the shop are skipped.</p>
                  </td>
                </tr>
                {advanced && (
                  <tr>
                    <th>
                      <label htmlFor="import-delimiter">CSV delimiter</label>
                    </th>
                    <td>
                      <input id="import-delimiter" className="tiny" type="text" maxLength={4} placeholder="detected" value={delimiter} onChange={(event) => setDelimiter(event.target.value)} />
                      <p className="hint">Leave empty to find it automatically (a comma, semicolon or tab), or type the character, or “tab”.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <footer className="card-foot spread">
            <button type="button" className="link-button" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}>
              {advanced ? "Hide advanced options" : "Show advanced options"}
            </button>
            <button type="submit" className="btn primary" disabled={!file}>
              Continue
            </button>
          </footer>
        </form>
      )}

      {step === "map" && (
        <section className="card tool-card">
          <header>
            <h2>Map CSV fields to products</h2>
          </header>
          <div className="body">
            <p>Select fields from your CSV file to map against products fields, or to ignore during import.</p>
            <p className="hint">
              {file?.name}: {plural(table.length - 1, "row")}.
            </p>
            <table className="list map-table">
              <thead>
                <tr>
                  <th>Column name</th>
                  <th>Map to field</th>
                </tr>
              </thead>
              <tbody>
                {headings.map((heading, column) => (
                  <tr key={column}>
                    <td>
                      <strong>{heading.trim() || "(no heading)"}</strong>
                      {sample(column) && <div className="muted map-sample">{sample(column)}</div>}
                    </td>
                    <td>
                      <select
                        aria-label={`Map the column “${heading.trim() || column + 1}” to a field`}
                        value={mapping[column] ?? ""}
                        onChange={(event) => {
                          const next = [...mapping];
                          next[column] = event.target.value as FieldKey | "";
                          setMapping(next);
                          setProblem(null);
                        }}
                      >
                        <option value="">Do not import</option>
                        {PRODUCT_FIELDS.map((field) => (
                          <option key={field.key} value={field.key}>
                            {field.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="card-foot spread">
            <button type="button" className="link-button" onClick={() => setStep("upload")}>
              Back
            </button>
            <button type="button" className="btn primary" onClick={run}>
              Run the importer
            </button>
          </footer>
        </section>
      )}

      {step === "import" && (
        <section className="card tool-card">
          <header>
            <h2>Importing</h2>
          </header>
          <div className="body">
            <p>Your products are now being imported… Please keep this page open.</p>
            <progress className="import-progress" max={progress.total} value={progress.done} aria-label="Import progress" />
            <p className="hint" role="status">
              {progress.done} of {progress.total} rows ({progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%)
            </p>
          </div>
        </section>
      )}

      {step === "done" && (
        <section className="card tool-card">
          <header>
            <h2>{stopped ? "Import stopped" : "Import complete!"}</h2>
          </header>
          <div className="body">
            <p className="import-summary">
              {plural(count("created"), "product")} imported, {plural(count("updated"), "product")} updated, {plural(count("skipped"), "product")} skipped, {plural(count("failed"), "product")} failed.
            </p>
            {stopped && <Notice kind="error">{stopped}</Notice>}
            {results.some((result) => result.warnings?.length) && <p className="hint">Some rows went in with a note, such as a category that doesn’t exist: see the import log.</p>}
            {results.length > 0 && (
              <p>
                <button type="button" className="link-button" aria-expanded={showLog} onClick={() => setShowLog((value) => !value)}>
                  {showLog ? "Hide import log" : "View import log"}
                </button>
              </p>
            )}
            {showLog && (
              <div className="table-wrap import-log">
                <table className="list">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Product</th>
                      <th>Result</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((result) => (
                      <tr key={result.line}>
                        <td>{result.line}</td>
                        <td>{result.name ?? "–"}</td>
                        <td>
                          <span className={`badge ${RESULT_LABEL[result.status].badge}`}>{RESULT_LABEL[result.status].text}</span>
                        </td>
                        <td>
                          {result.message}
                          {result.warnings?.map((warning) => (
                            <div key={warning} className="muted">
                              {warning}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <footer className="card-foot spread">
            <button type="button" className="link-button" onClick={startAgain}>
              Import another file
            </button>
            <Link to="/products" className="btn primary">
              View products
            </Link>
          </footer>
        </section>
      )}
    </div>
  );
}
