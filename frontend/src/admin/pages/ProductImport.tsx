import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Notice, PageTitle, useTitle } from "../components/ui";
import { ApiError, api, uploadMedia } from "../lib/api";
import { useAuth } from "../lib/auth";
import { matchPhotos, photoCells, rankPhotos, usablePhoto, type PhotoHow } from "../lib/photoMatch";
import { IMPORT_FIELDS, buildImportRows, detectDelimiter, fieldLabel, mappingProblem, parseCsv, suggestMapping, type FieldKey } from "../lib/productCsv";

// Products → Import, in five steps: Upload CSV file → Review products → Photos → Import → Done!
// The file is read here (nothing is uploaded as a file); the rows go to the backend a few at a time, which checks each
// one with the same rules as Add New / Edit and adds or updates the product (services/productImport.ts).
// The review step lists the products found in the file, one row each, with their details. Which column is which field is
// guessed from the headings (suggestMapping); the dropdowns to change that only show when a column is missing or on request.
// The photos step takes the photo files, matches each to a product by file name (lib/photoMatch.ts) and lets the admin
// search for the ones that didn't match. "Finish" sends the matched photos to Cloudinary and then the rows; "Skip" sends the
// rows without any new photo.

type Step = "upload" | "map" | "photos" | "import" | "done";
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Upload CSV file" },
  { key: "map", label: "Review products" },
  { key: "photos", label: "Photos" },
  { key: "import", label: "Import" },
  { key: "done", label: "Done!" },
];

/** A photo file the admin chose in the photos step. `preview` is a local address for showing it; the file goes to Cloudinary only at Finish. */
type Photo = { id: number; file: File; name: string; preview: string };
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
const MAX_PHOTO = 5 * 1024 * 1024; // the backend's limit for one photo
const UPLOADS_AT_ONCE = 3;
const PICKER_SHOWS = 40;
const HOW_LABEL: Record<PhotoHow | "chosen", string> = { file: "photo name in your file", slug: "web address", sku: "SKU", name: "product name", chosen: "chosen by you" };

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
  const [editColumns, setEditColumns] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  /** Photo picked by hand for a row (by its line in the file): a photo's id, or null for "none". Rows not listed here use the match by file name. */
  const [choice, setChoice] = useState<Record<number, number | null>>({});
  const [openLine, setOpenLine] = useState<number | null>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  const [stage, setStage] = useState<"photos" | "rows">("rows");
  const [uploaded, setUploaded] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const nextPhotoId = useRef(1);
  const photosNow = useRef<Photo[]>([]);

  // The local previews of the chosen photos are let go when the screen is left.
  useEffect(() => {
    photosNow.current = photos;
  }, [photos]);
  useEffect(
    () => () => {
      for (const photo of photosNow.current) URL.revokeObjectURL(photo.preview);
    },
    [],
  );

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
    setEditColumns(false);
    setStep("map");
  }

  /** The step after the review: checks the choices made there, then asks for the photos. */
  function goToPhotos() {
    const missing = mappingProblem(mapping, updateExisting);
    if (missing) return setProblem(missing);
    const chosen = mapping.filter(Boolean);
    if (new Set(chosen).size !== chosen.length) return setProblem("Each product field can be chosen for only one column.");
    if (listed.length === 0) return setProblem("There is nothing to import: the columns chosen are empty in every row.");
    setProblem(null);
    setOpenLine(null);
    setStep("photos");
  }

  function addPhotos(list: FileList | null) {
    if (!list) return;
    const left: string[] = [];
    const added: Photo[] = [];
    const have = new Set(photos.map((photo) => `${photo.name}|${photo.file.size}`));
    for (const item of Array.from(list)) {
      if (!PHOTO_TYPES.includes(item.type)) left.push(`${item.name} (not a JPG, PNG, WebP, GIF or AVIF photo)`);
      else if (item.size > MAX_PHOTO) left.push(`${item.name} (over 5 MB)`);
      else if (!have.has(`${item.name}|${item.size}`)) {
        have.add(`${item.name}|${item.size}`);
        added.push({ id: nextPhotoId.current++, file: item, name: item.name, preview: URL.createObjectURL(item) });
      }
    }
    setPhotos((before) => [...before, ...added]);
    setPhotoNotice(left.length > 0 ? `Left out: ${left.slice(0, 4).join("; ")}${left.length > 4 ? ` and ${left.length - 4} more` : ""}.` : null);
    if (photoInput.current) photoInput.current.value = "";
  }

  function clearPhotos() {
    for (const photo of photos) URL.revokeObjectURL(photo.preview);
    setPhotos([]);
    setChoice({});
    setOpenLine(null);
    setPhotoNotice(null);
  }

  /**
   * Sends the rows to the backend. With `withPhotos` the photos matched in the photos step go to Cloudinary first (each one
   * once, a few at a time) and the rows carry their new addresses; without, no new photo is sent: a row keeps only a photo
   * address its own file gave that the shop can show.
   */
  async function run(withPhotos: boolean) {
    const rows = buildImportRows(table, mapping);
    const byLine = new Map(decisions.map((decision) => [decision.line, decision]));
    setProblem(null);
    setResults([]);
    setStopped(null);
    setStage(withPhotos ? "photos" : "rows");
    setProgress({ done: 0, total: rows.length });
    setUploaded(0);
    setStep("import");

    const addresses = new Map<number, string>();
    const failed = new Map<number, string>();
    if (withPhotos) {
      const queue = [...new Set(decisions.flatMap((decision) => [decision.photo?.id, decision.hover?.id]).filter((id): id is number => id !== undefined))];
      const total = queue.length;
      let finished = 0;
      let signedOut = false;
      setProgress({ done: 0, total });
      const worker = async () => {
        for (let id = queue.shift(); id !== undefined && !signedOut; id = queue.shift()) {
          const photo = photos.find((entry) => entry.id === id);
          if (!photo) continue;
          try {
            addresses.set(id, (await uploadMedia(photo.file, token)).url);
          } catch (caught) {
            if (caught instanceof ApiError && caught.status === 401) signedOut = true;
            failed.set(id, caught instanceof ApiError ? caught.message : "The upload failed.");
          }
          finished += 1;
          setProgress({ done: finished, total });
        }
      };
      await Promise.all(Array.from({ length: Math.min(UPLOADS_AT_ONCE, total) }, worker));
      if (signedOut) return logout();
      setUploaded(addresses.size);
      setStage("rows");
    }

    // Each row: the photo columns are replaced by what was decided (the new Cloudinary address, or the file's own usable one).
    const notes = new Map<number, string[]>();
    const toSend = rows.map((row) => {
      const decision = byLine.get(row.line);
      const values = { ...row.values };
      delete values.image;
      delete values.hoverImage;
      for (const [field, photo, address] of [["image", decision?.photo, decision?.address], ["hoverImage", decision?.hover, decision?.hoverAddress]] as const) {
        const sent = withPhotos && photo ? addresses.get(photo.id) : undefined;
        if (withPhotos && photo && !sent) notes.set(row.line, [...(notes.get(row.line) ?? []), `Photo “${photo.name}” couldn’t be uploaded (${failed.get(photo.id) ?? "the upload failed"}), so this product was imported without it.`]);
        const final = sent ?? address;
        if (final) values[field] = final;
      }
      return { ...row, values };
    });

    setProgress({ done: 0, total: toSend.length });
    const all: RowResult[] = [];
    try {
      for (let start = 0; start < toSend.length; start += BATCH) {
        const answer = await api<{ results: RowResult[] }>("/admin/products/import", { method: "POST", token, body: { updateExisting, rows: toSend.slice(start, start + BATCH) } });
        all.push(...answer.results.map((result) => (notes.has(result.line) ? { ...result, warnings: [...(result.warnings ?? []), ...(notes.get(result.line) ?? [])] } : result)));
        setResults([...all]);
        setProgress({ done: Math.min(start + BATCH, toSend.length), total: toSend.length });
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) logout();
      setStopped(`The import stopped after ${plural(all.length, "row")} of ${toSend.length}: ${caught instanceof ApiError ? caught.message : "something went wrong."} The rows before that were imported.`);
    }
    setShowLog(all.some((result) => result.status === "failed"));
    setStep("done");
  }

  function startAgain() {
    clearPhotos();
    setChoice({});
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

  // The review list: a row per product, a column per file column that will be imported (in the file's own order).
  // Name and the photo share the first column (the photo as a small picture, like the Products screen).
  const kept = headings.map((_, column) => column).filter((column) => mapping[column] && mapping[column] !== "name" && mapping[column] !== "image");
  const nameColumn = mapping.indexOf("name");
  const photoColumn = mapping.indexOf("image");
  const hasProductColumn = nameColumn >= 0 || photoColumn >= 0;
  const shownColumns = [...(hasProductColumn ? [-1] : []), ...kept];
  const listed = table
    .slice(1)
    .map((cells, index) => ({ line: index + 2, cells }))
    .filter((row) => mapping.some((field, column) => field && (row.cells[column] ?? "").trim() !== ""));
  const cellOf = (cells: string[], field: FieldKey) => {
    const column = mapping.indexOf(field);
    return column >= 0 ? (cells[column] ?? "").trim() : "";
  };
  const photoOf = (cells: string[]) => {
    const first = photoCells({ image: cellOf(cells, "image") }).main;
    return /^(https?:\/\/|\/)/i.test(first) ? first : "";
  };

  // The photos step: for each product, the photo file chosen for it (matched by file name, or picked by hand) and/or the
  // photo address its own row gives, when the shop can show that one.
  const wanted = listed.map((row) => {
    const named = photoCells({ image: cellOf(row.cells, "image"), hoverImage: cellOf(row.cells, "hoverImage") });
    return { name: cellOf(row.cells, "name"), slug: cellOf(row.cells, "slug"), sku: cellOf(row.cells, "sku"), photo: named.main, hoverPhoto: named.hover };
  });
  const matched = matchPhotos(wanted, photos.map((photo) => photo.name));
  const decisions = listed.map((row, index) => {
    const item = wanted[index];
    const picked = choice[row.line];
    const byHand = picked === undefined ? undefined : picked === null ? null : photos.find((photo) => photo.id === picked);
    const photo: Photo | null = byHand !== undefined ? byHand : matched[index].main !== null ? photos[matched[index].main] : null;
    const how: PhotoHow | "chosen" | null = byHand !== undefined ? (byHand ? "chosen" : null) : matched[index].how;
    return {
      line: row.line,
      name: item.name,
      sku: item.sku,
      photo,
      how,
      address: usablePhoto(item.photo) ? item.photo : "",
      named: item.photo,
      hover: matched[index].hover !== null ? photos[matched[index].hover] : null,
      hoverAddress: usablePhoto(item.hoverPhoto) ? item.hoverPhoto : "",
    };
  });
  const withPhoto = decisions.filter((decision) => decision.photo || decision.address).length;
  const usedUploads = new Set(decisions.flatMap((decision) => [decision.photo?.id, decision.hover?.id]).filter((id) => id !== undefined)).size;
  const leftOut = headings.map((heading, column) => ({ heading: heading.trim(), column })).filter((entry) => entry.heading && !mapping[entry.column]);
  const columnsNeeded = mappingProblem(mapping, updateExisting) !== null;
  const showColumns = editColumns || columnsNeeded;
  const numeric = new Set<string>(["price", "regularPrice", "stockQuantity", "rating", "position"]);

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
            <p className="hint">A file made with Export works as it is, and so does a WooCommerce product export. Only the fields of the Add New product screen are imported (name, address, prices, SKU, size, stock, photo, published, categories, home page rows). The photos are added in a step of their own after this one.</p>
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
            <h2>Products in your file</h2>
          </header>
          <div className="body">
            <p>
              {file?.name}:{" "}
              {shownColumns.length === 0 ? `${plural(table.length - 1, "row")} found.` : `${plural(listed.length, "product")} found. Check them below, then continue to the photos.`}
            </p>
            {leftOut.length > 0 && !columnsNeeded && (
              <p className="hint">
                Not imported (the importer doesn’t know these columns): {leftOut.slice(0, 8).map((entry) => entry.heading).join(", ")}
                {leftOut.length > 8 ? ` and ${leftOut.length - 8} more` : ""}.
              </p>
            )}
            {columnsNeeded && <p className="hint">The importer couldn’t tell which column is which. Choose them below.</p>}
            {!columnsNeeded && (
              <p className="hint">
                <button type="button" className="link-button" aria-expanded={showColumns} onClick={() => setEditColumns((value) => !value)}>
                  {showColumns ? "Hide the column settings" : "Change which column is which"}
                </button>
              </p>
            )}

            {showColumns && (
              <div className="table-wrap map-columns">
                <table className="list map-table">
                  <thead>
                    <tr>
                      <th>Column name</th>
                      <th>Import it as</th>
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
                            aria-label={`Import the column “${heading.trim() || column + 1}” as`}
                            value={mapping[column] ?? ""}
                            onChange={(event) => {
                              const next = [...mapping];
                              next[column] = event.target.value as FieldKey | "";
                              setMapping(next);
                              setEditColumns(true); // stays open, even once the choices are enough to list the products
                              setProblem(null);
                            }}
                          >
                            <option value="">Do not import</option>
                            {IMPORT_FIELDS.map((field) => (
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
            )}

            {shownColumns.length > 0 && (
              <div className="table-wrap import-list">
                <table className="list">
                  <thead>
                    <tr>
                      {shownColumns.map((column) => (
                        <th key={column} className={column >= 0 && numeric.has(mapping[column]) ? "num" : undefined}>
                          {column === -1 ? "Product" : fieldLabel(mapping[column] as FieldKey)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {listed.map((row) => (
                      <tr key={row.line}>
                        {shownColumns.map((column) => {
                          if (column === -1) {
                            const photo = photoColumn >= 0 ? photoOf(row.cells) : "";
                            const name = nameColumn >= 0 ? (row.cells[nameColumn] ?? "").trim() : "";
                            return (
                              <td key={column}>
                                <div className="import-product">
                                  {photoColumn >= 0 && (photo ? <img className="thumb" src={photo} alt="" loading="lazy" onError={(event) => (event.currentTarget.style.visibility = "hidden")} /> : <span className="thumb" aria-hidden="true" />)}
                                  <strong>{name ? shorten(name, 80) : "–"}</strong>
                                </div>
                              </td>
                            );
                          }
                          const value = (row.cells[column] ?? "").trim();
                          return (
                            <td key={column} className={numeric.has(mapping[column]) ? "num" : undefined} title={value.length > 80 ? value : undefined}>
                              {value ? shorten(value, 80) : <span className="muted">–</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <footer className="card-foot spread">
            <button type="button" className="link-button" onClick={() => setStep("upload")}>
              Back
            </button>
            <button type="button" className="btn primary" onClick={goToPhotos}>
              Continue
            </button>
          </footer>
        </section>
      )}

      {step === "photos" && (
        <section className="card tool-card">
          <header>
            <h2>Add the product photos</h2>
          </header>
          <div className="body">
            <p>
              Choose the photo files for these products. Each photo is matched to a product by its file name: the product’s name, web address or SKU (for example <em>aloe-pure-shampoo.jpg</em>), or the photo name in your file. A product that
              doesn’t match any photo can be given one by searching your photos.
            </p>
            <div className="photo-drop">
              <input ref={photoInput} type="file" multiple accept={PHOTO_TYPES.join(",")} className="sr-only" aria-label="Choose the product photos" onChange={(event) => addPhotos(event.target.files)} />
              <button type="button" className="btn" onClick={() => photoInput.current?.click()}>
                {photos.length > 0 ? "Add more photos" : "Choose photos"}
              </button>
              {photos.length > 0 && (
                <button type="button" className="link-button" onClick={clearPhotos}>
                  Remove all photos
                </button>
              )}
              <span className="hint">
                {photos.length > 0 ? `${plural(photos.length, "photo")} chosen. ` : ""}JPG, PNG, WebP, GIF or AVIF, 5 MB each at most.
              </span>
            </div>
            {photoNotice && <Notice kind="error" onDismiss={() => setPhotoNotice(null)}>{photoNotice}</Notice>}
            <p className="photo-summary" role="status">
              {withPhoto} of {plural(decisions.length, "product")} {withPhoto === 1 ? "has" : "have"} a photo.
              {decisions.length - withPhoto > 0 ? ` ${decisions.length - withPhoto} still ${decisions.length - withPhoto === 1 ? "needs" : "need"} one: use “Search photos”.` : ""}
            </p>
            {decisions.length - withPhoto > 0 && withPhoto > 0 && (
              <label className="tool-check">
                <input type="checkbox" checked={onlyMissing} onChange={(event) => setOnlyMissing(event.target.checked)} />
                <span>Show only the products without a photo</span>
              </label>
            )}
            <ul className="photo-match">
              {decisions
                .filter((decision) => !onlyMissing || (!decision.photo && !decision.address))
                .map((decision) => {
                  const shown = decision.photo?.preview ?? (decision.address ? (decision.address.startsWith("/") ? encodeURI(decision.address) : decision.address) : "");
                  const open = openLine === decision.line;
                  return (
                    <li key={decision.line} className={decision.photo || decision.address ? undefined : "missing"}>
                      <div className="photo-row">
                        {shown ? <img className="thumb" src={shown} alt="" onError={(event) => (event.currentTarget.style.visibility = "hidden")} /> : <span className="thumb" aria-hidden="true" />}
                        <div className="photo-info">
                          <strong>{decision.name ? shorten(decision.name, 80) : decision.sku || `Row ${decision.line}`}</strong>
                          <span className="muted">
                            {decision.photo ? (
                              <>
                                {decision.photo.name} <span className="badge instock">Matched: {decision.how ? HOW_LABEL[decision.how] : ""}</span>
                              </>
                            ) : decision.address ? (
                              <>
                                Photo address from your file <span className="badge instock">Used as it is</span>
                              </>
                            ) : (
                              <>
                                {decision.named ? `Your file says “${shorten(decision.named, 50)}”. ` : ""}
                                <span className="badge pending">No photo matched</span>
                              </>
                            )}
                            {decision.hover && <> · hover photo {decision.hover.name}</>}
                          </span>
                        </div>
                        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpenLine(open ? null : decision.line)}>
                          {decision.photo ? "Change" : "Search photos"}
                        </button>
                      </div>
                      {open && (
                        <PhotoPicker
                          about={decision.name || decision.sku}
                          photos={photos}
                          current={decision.photo?.id ?? null}
                          onPick={(id) => {
                            setChoice((before) => ({ ...before, [decision.line]: id }));
                            setOpenLine(null);
                          }}
                        />
                      )}
                    </li>
                  );
                })}
            </ul>
            <p className="hint">
              <strong>Finish</strong> sends the matched photos to Cloudinary and imports the products. <strong>Skip</strong> imports the products without adding any photo from here: products already in the shop keep theirs, and a new product is
              only added if your file gives it a photo address the shop can use.
            </p>
          </div>
          <footer className="card-foot spread">
            <button type="button" className="link-button" onClick={() => setStep("map")}>
              Back
            </button>
            <span className="foot-actions">
              <button type="button" className="btn" onClick={() => void run(false)}>
                Skip
              </button>
              <button type="button" className="btn primary" disabled={usedUploads === 0} onClick={() => void run(true)}>
                Finish
              </button>
            </span>
          </footer>
        </section>
      )}

      {step === "import" && (
        <section className="card tool-card">
          <header>
            <h2>{stage === "photos" ? "Uploading photos" : "Importing"}</h2>
          </header>
          <div className="body">
            <p>{stage === "photos" ? "Your photos are being uploaded… Please keep this page open." : "Your products are now being imported… Please keep this page open."}</p>
            <progress className="import-progress" max={progress.total} value={progress.done} aria-label="Import progress" />
            <p className="hint" role="status">
              {progress.done} of {progress.total} {stage === "photos" ? "photos" : "rows"} ({progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%)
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
              {uploaded > 0 ? ` ${plural(uploaded, "photo")} uploaded.` : ""}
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
                <table className="list stack">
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

/**
 * The box under a product in the photos step: type part of a photo's name to find it among the photos that were chosen
 * (the likeliest for this product come first), then click it.
 */
function PhotoPicker({ about, photos, current, onPick }: { about: string; photos: Photo[]; current: number | null; onPick: (id: number | null) => void }) {
  const [typed, setTyped] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    search.current?.focus();
  }, []);
  const order = rankPhotos(about, photos.map((photo) => photo.name), typed);
  const shown = order.slice(0, PICKER_SHOWS);
  return (
    <div className="photo-picker">
      <input ref={search} type="search" aria-label="Search your photos by file name" placeholder="Search your photos by name…" value={typed} onChange={(event) => setTyped(event.target.value)} />
      {photos.length === 0 && <p className="hint">Choose your photos first (“Choose photos” above), then search them here.</p>}
      {photos.length > 0 && shown.length === 0 && <p className="hint">No photo has that in its name.</p>}
      {shown.length > 0 && (
        <div className="photo-grid">
          {shown.map((index) => {
            const photo = photos[index];
            return (
              <button key={photo.id} type="button" className="photo-choice" aria-pressed={photo.id === current} onClick={() => onPick(photo.id)} title={photo.name}>
                <img src={photo.preview} alt="" loading="lazy" decoding="async" />
                <span>{photo.name}</span>
              </button>
            );
          })}
        </div>
      )}
      {order.length > shown.length && <p className="hint">Showing {shown.length} of {order.length}: type to narrow them down.</p>}
      {current !== null && (
        <button type="button" className="link-button" onClick={() => onPick(null)}>
          Don’t use a photo from here
        </button>
      )}
    </div>
  );
}
