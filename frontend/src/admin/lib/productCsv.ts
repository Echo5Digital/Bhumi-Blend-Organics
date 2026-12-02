// Products → Import / Export, the parts that are only about CSV files: reading a file into rows, guessing which
// column is which product field, and writing the export. No screen code in here (the backend's tests run it too).
// What each field may contain, and what happens to a row, is decided by the backend (services/productImport.ts).

export type FieldKey =
  | "id"
  | "name"
  | "slug"
  | "sku"
  | "price"
  | "regularPrice"
  | "weight"
  | "inStock"
  | "stockQuantity"
  | "isActive"
  | "categories"
  | "collections"
  | "image"
  | "hoverImage"
  | "images"
  | "rating"
  | "position"
  | "description"
  | "details";

export type ProductField = {
  key: FieldKey;
  /** The column heading in an export, and the name in the import's "Map to field" lists. */
  label: string;
  /** Other headings that mean the same (lower case, letters and numbers only): WooCommerce's, mostly. */
  aliases: string[];
  /**
   * In the export's column list AND in the import's "Import it as" list. These are the short fields of the Add New product
   * screen (name, address, prices, SKU, size, stock, photos, published, categories, home page rows): not the page content
   * (description, usage, FAQ, gallery...), and not ID, Rating or Position, which that screen has no field for. A column of a
   * file that is none of these is left out of the import.
   */
  exportable: boolean;
};

export const PRODUCT_FIELDS: ProductField[] = [
  { key: "id", label: "ID", aliases: ["id"], exportable: false },
  { key: "name", label: "Name", aliases: ["name", "product name", "title"], exportable: true },
  { key: "slug", label: "Slug", aliases: ["slug", "handle"], exportable: true },
  { key: "sku", label: "SKU", aliases: ["sku"], exportable: true },
  { key: "price", label: "Price", aliases: ["price", "sale price", "selling price"], exportable: true },
  { key: "regularPrice", label: "Regular price", aliases: ["regular price", "original price", "mrp"], exportable: true },
  { key: "weight", label: "Pack size", aliases: ["pack size", "size"], exportable: true },
  { key: "inStock", label: "In stock?", aliases: ["in stock", "stock status"], exportable: true },
  { key: "stockQuantity", label: "Stock quantity", aliases: ["stock quantity", "stock", "quantity"], exportable: true },
  { key: "isActive", label: "Published", aliases: ["published", "status"], exportable: true },
  { key: "categories", label: "Categories", aliases: ["categories", "category"], exportable: true },
  { key: "collections", label: "Collections", aliases: ["collections"], exportable: true },
  // WooCommerce's "Images" cell lists several addresses: the first is the main photo, the second the hover photo (photoMatch.ts).
  { key: "image", label: "Photo", aliases: ["photo", "image", "main image", "images", "photo file", "image file", "file name", "filename"], exportable: true },
  { key: "hoverImage", label: "Hover photo", aliases: ["hover photo", "hover image"], exportable: true },
  { key: "images", label: "Images", aliases: ["images"], exportable: false },
  { key: "rating", label: "Rating", aliases: ["rating"], exportable: false },
  { key: "position", label: "Position", aliases: ["position"], exportable: false },
  { key: "description", label: "Description", aliases: ["description"], exportable: false },
  { key: "details", label: "Page content (JSON)", aliases: ["page content json", "page content"], exportable: false },
];

export const EXPORT_COLUMNS = PRODUCT_FIELDS.filter((field) => field.exportable);
/** The fields a column can be imported as: the same ones the export writes. */
export const IMPORT_FIELDS = EXPORT_COLUMNS;

const fieldByKey = new Map(PRODUCT_FIELDS.map((field) => [field.key, field]));
export const fieldLabel = (key: FieldKey) => fieldByKey.get(key)?.label ?? key;

// ---- reading a file --------------------------------------------------------------------------------------------

/** The delimiter a file uses, from its first row: a comma, a semicolon or a tab (a comma when unclear). */
export function detectDelimiter(text: string): string {
  const first = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  let quoted = false;
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  for (const char of first) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char in counts) counts[char] += 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 0 ? best[0] : ",";
}

/**
 * CSV text → rows of cells. Quoted cells may hold the delimiter, line breaks and doubled quotes ("" = one quote);
 * a leading byte-order mark and blank lines are ignored.
 */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (!(row.length === 1 && row[0].trim() === "")) rows.push(row);
    row = [];
  };
  for (let index = text.charCodeAt(0) === 0xfeff ? 1 : 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRow();
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

const normalise = (heading: string) => heading.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** For each column heading, the product field it most likely is ("" = not recognised: left out). Each field is picked once. */
export function suggestMapping(headings: string[]): (FieldKey | "")[] {
  const taken = new Set<FieldKey>();
  return headings.map((heading) => {
    const wanted = normalise(heading);
    const field = IMPORT_FIELDS.find((candidate) => !taken.has(candidate.key) && candidate.aliases.includes(wanted));
    if (!field) return "";
    taken.add(field.key);
    return field.key;
  });
}

/** What the importer needs, or a sentence saying what is missing from the choices made. */
export function mappingProblem(mapping: (FieldKey | "")[], updateExisting: boolean): string | null {
  const chosen = new Set(mapping.filter(Boolean));
  if (updateExisting) {
    if (!chosen.has("id") && !chosen.has("sku") && !chosen.has("slug")) return "To update products, choose which column holds their ID, SKU or Slug.";
  } else if (!chosen.has("name")) {
    return "Choose which column holds the product Name.";
  }
  return null;
}

/** The data rows (everything after the heading row) as the importer wants them: just the chosen columns, keyed by field. */
export function buildImportRows(table: string[][], mapping: (FieldKey | "")[]): { line: number; values: Record<string, string> }[] {
  const rows: { line: number; values: Record<string, string> }[] = [];
  table.slice(1).forEach((cells, index) => {
    const values: Record<string, string> = {};
    mapping.forEach((field, column) => {
      if (field) values[field] = (cells[column] ?? "").trim();
    });
    if (Object.values(values).some((value) => value !== "")) rows.push({ line: index + 2, values });
  });
  return rows;
}

// ---- writing the export --------------------------------------------------------------------------------------------

/** A product as the export reads it (the admin's product, with its page content only when that was asked for). */
export type ExportProduct = {
  id: string;
  slug: string;
  name: string;
  sku?: string;
  price: number;
  regularPrice?: number;
  image: { url: string };
  hoverImage?: { url: string };
  rating?: number;
  weight?: string;
  categories: { category: string; position: number }[];
  collections: { key: string; position: number }[];
  position: number;
  inStock: boolean;
  stockQuantity?: number;
  isActive: boolean;
  details?: unknown;
};

/** The cell for one product and one field. Categories are written by name, as a WooCommerce file does. */
export function exportCell(product: ExportProduct, key: FieldKey, categoryNames: Map<string, string>): string | number {
  switch (key) {
    case "id":
      return product.id;
    case "name":
      return product.name;
    case "slug":
      return product.slug;
    case "sku":
      return product.sku ?? "";
    case "price":
      return product.price;
    case "regularPrice":
      return product.regularPrice ?? "";
    case "weight":
      return product.weight ?? "";
    case "inStock":
      return product.inStock && product.stockQuantity !== 0 ? 1 : 0;
    case "stockQuantity":
      return product.stockQuantity ?? "";
    case "isActive":
      return product.isActive ? 1 : 0;
    case "categories":
      return product.categories.map((entry) => categoryNames.get(entry.category) ?? entry.category).join(", ");
    case "collections":
      return product.collections.map((entry) => entry.key).join(", ");
    case "image":
      return product.image.url;
    case "hoverImage":
      return product.hoverImage?.url ?? "";
    case "images":
      return [product.image.url, product.hoverImage?.url].filter(Boolean).join(", ");
    case "rating":
      return product.rating ?? "";
    case "position":
      return product.position;
    case "description": {
      const description = (product.details as { description?: unknown } | null | undefined)?.description;
      return Array.isArray(description) ? description.filter((line) => typeof line === "string").join("\n\n") : "";
    }
    case "details":
      return product.details ? JSON.stringify(product.details) : "";
  }
}

/** The export file's heading row and one row per product, for the chosen fields (in the order they are listed here). */
export function exportTable(products: ExportProduct[], keys: FieldKey[], categoryNames: Map<string, string>) {
  const ordered = PRODUCT_FIELDS.filter((field) => keys.includes(field.key));
  return {
    header: ordered.map((field) => field.label),
    rows: products.map((product) => ordered.map((field) => exportCell(product, field.key, categoryNames))),
  };
}
