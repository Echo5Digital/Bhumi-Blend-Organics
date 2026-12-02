import mongoose from "mongoose";
import { ZodError } from "zod";
import { HttpError } from "../lib/httpError.js";
import { checkPrices, createSchema, updateSchema, withStockRules } from "../lib/productSchemas.js";
import { toUpdate } from "../lib/updates.js";
import { Category } from "../models/Category.js";
import { Product } from "../models/Product.js";

// The admin's Products → Import: rows of a CSV file (already matched to the shop's product fields on the screen)
// become new products, or change existing ones. Every row is checked with the same rules as Add New / Edit
// (lib/productSchemas.ts), one at a time, so a bad row never stops the others and is reported with its line number.

/** The product fields a CSV column can be matched to (the same keys the screen sends). */
export const IMPORT_FIELDS = [
  "id",
  "name",
  "slug",
  "sku",
  "price",
  "regularPrice",
  "weight",
  "inStock",
  "stockQuantity",
  "isActive",
  "categories",
  "collections",
  "image",
  "hoverImage",
  "images",
  "rating",
  "position",
  "description",
  "details",
] as const;

export type ImportRow = { line: number; values: Record<string, string> };
export type RowResult = {
  line: number;
  status: "created" | "updated" | "skipped" | "failed";
  /** The product's name, when it is known. */
  name?: string;
  slug?: string;
  message?: string;
  /** Things that were left out of a row that still went through (an unknown category...). */
  warnings?: string[];
};

/** A problem with one row, said in words the shop owner can act on. */
class RowProblem extends Error {}
const fail = (message: string): never => {
  throw new RowProblem(message);
};

// ---- reading cells -----------------------------------------------------------------------------------------

/** "₹1,299.50", "Rs. 799", "799" → a number. */
export function parseNumber(label: string, raw: string): number {
  const text = raw.replace(/₹|rs\.?|inr/gi, "").replace(/[\s,]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return fail(`${label} “${raw}” is not a number.`);
  return Number(text);
}

export function parseWhole(label: string, raw: string): number {
  const value = parseNumber(label, raw);
  if (!Number.isInteger(value)) return fail(`${label} “${raw}” must be a whole number.`);
  return value;
}

const YES = new Set(["1", "true", "yes", "y"]);
const NO = new Set(["0", "false", "no", "n"]);

/** In stock? 1 / 0, yes / no, true / false, "in stock" / "out of stock". */
export function parseInStock(raw: string): boolean {
  const text = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (YES.has(text) || text === "instock") return true;
  if (NO.has(text) || text === "outofstock") return false;
  return fail(`In stock? “${raw}” should be 1 or 0 (or yes / no, in stock / out of stock).`);
}

/** Published? 1 / 0, yes / no, published / draft / hidden. (A WooCommerce export uses 1, 0 and -1.) */
export function parsePublished(raw: string): boolean {
  const text = raw.trim().toLowerCase();
  if (YES.has(text) || ["published", "publish", "active", "visible"].includes(text)) return true;
  if (NO.has(text) || ["-1", "draft", "hidden", "private", "pending", "inactive"].includes(text)) return false;
  return fail(`Published “${raw}” should be 1 or 0 (or yes / no, published / hidden).`);
}

/** "Hair Care > Hair Oil, Skin Care" → ["Hair Oil", "Skin Care"] (a WooCommerce path counts as its last part). */
export function splitList(raw: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const piece of raw.split(/[,;|\n]/)) {
    const last = piece.split(">").pop()?.trim() ?? "";
    if (last && !seen.has(last.toLowerCase())) {
      seen.add(last.toLowerCase());
      items.push(last);
    }
  }
  return items;
}

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100)
    .replace(/-+$/g, "");
}

/** A description cell (plain text, or the HTML of a WooCommerce export) → the product page's paragraphs. */
export function toParagraphs(raw: string): string[] {
  return raw
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6]|ul|ol)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * Photos must be ones the storefront can show: an address on Cloudinary (where the admin's uploads go) or a file in the
 * storefront's own folder ("/Hair-Oil.jpg"). Any other website's address would stop the shop's pages from loading.
 */
export function okPhoto(url: string): boolean {
  return url.length <= 600 && !/\s/.test(url) && (/^https:\/\/res\.cloudinary\.com\//i.test(url) || (url.startsWith("/") && !url.startsWith("//")));
}

const photoHelp = "Use a photo address from res.cloudinary.com (upload it on the product’s page first) or a path like /Hair-Oil.jpg.";

// ---- the import ----------------------------------------------------------------------------------------------

type Existing = { _id: unknown; slug: string; name: string; price: number; regularPrice?: number | null; image: { url: string; publicId?: string | null }; categories: { category: string; position: number }[]; collections: { key: string; position: number }[]; details?: unknown };

export async function importProducts(rows: ImportRow[], updateExisting: boolean): Promise<RowResult[]> {
  const categories = await Category.find().select("slug name").lean();
  const categoryBySlug = new Map(categories.map((category) => [category.slug.toLowerCase(), category.slug]));
  const categoryByName = new Map(categories.map((category) => [category.name.toLowerCase(), category.slug]));
  const top = await Product.findOne().sort({ position: -1 }).select("position").lean();
  let nextPosition = (top?.position ?? 0) + 1;

  /** The next free place on a category page / home-page row, counted once and then kept up to date. */
  const places = new Map<string, number>();
  async function nextPlace(kind: "category" | "collection", key: string) {
    const id = `${kind}:${key}`;
    if (!places.has(id)) places.set(id, await Product.countDocuments(kind === "category" ? { "categories.category": key } : { "collections.key": key }));
    const place = places.get(id) ?? 0;
    places.set(id, place + 1);
    return place;
  }

  async function findExisting(values: Record<string, string>): Promise<{ product: Existing; by: string } | null> {
    const id = (values.id ?? "").trim();
    const sku = (values.sku ?? "").trim();
    const slug = slugify(values.slug ?? "");
    let product: Existing | null = null;
    let by = "";
    if (id && mongoose.isValidObjectId(id)) {
      product = (await Product.findById(id).lean()) as Existing | null;
      by = "ID";
    }
    if (!product && sku) {
      product = (await Product.findOne({ sku }).lean()) as Existing | null;
      by = "SKU";
    }
    if (!product && slug) {
      product = (await Product.findOne({ slug }).lean()) as Existing | null;
      by = "slug";
    }
    return product ? { product, by } : null;
  }

  async function uniqueSlug(name: string) {
    const base = slugify(name) || "product";
    for (let attempt = 1; ; attempt += 1) {
      const slug = attempt === 1 ? base : `${base}-${attempt}`;
      if (!(await Product.exists({ slug }))) return slug;
    }
  }

  async function importOne(row: ImportRow): Promise<RowResult> {
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(row.values)) values[key] = value.trim();
    const mapped = (key: string) => key in values; // the file has a column for it (it may be empty in this row)
    const warnings: string[] = [];

    const match = await findExisting(values);
    const existing = match?.product ?? null;
    const label = values.name || existing?.name || values.sku || values.slug || undefined;
    const result = (status: RowResult["status"], extra: Partial<RowResult> = {}): RowResult => ({ line: row.line, status, ...(label && { name: label }), ...extra, ...(warnings.length > 0 && { warnings }) });

    if (existing && !updateExisting) return result("skipped", { slug: existing.slug, message: `Already in the shop (matched by ${match?.by}). Tick “Update existing products” to change it.` });
    if (!existing && updateExisting) return result("skipped", { message: "No product in the shop matches this row, so there is nothing to update." });

    const data: Record<string, unknown> = {};
    if (values.name) data.name = values.name;
    if (values.slug) {
      const slug = slugify(values.slug);
      if (!slug) fail(`Slug “${values.slug}” has no letters or numbers.`);
      data.slug = slug;
    }
    if (values.sku) data.sku = values.sku;
    if (values.weight) data.weight = values.weight;

    // Prices. A file with only "Regular price" and an empty "Price" (a WooCommerce export without a sale) means: sold at the regular price.
    let price = values.price ? parseNumber("Price", values.price) : undefined;
    let regular = values.regularPrice ? parseNumber("Regular price", values.regularPrice) : undefined;
    if (price === undefined && regular !== undefined && (!existing || mapped("price"))) {
      price = regular;
      regular = undefined;
      if (existing) data.regularPrice = null;
    }
    if (price !== undefined && regular !== undefined && regular === price) {
      regular = undefined;
      if (existing) data.regularPrice = null;
    }
    if (price !== undefined) data.price = price;
    if (regular !== undefined) data.regularPrice = regular;

    if (values.stockQuantity) data.stockQuantity = parseWhole("Stock quantity", values.stockQuantity);
    if (values.inStock) data.inStock = parseInStock(values.inStock);
    if (values.isActive) data.isActive = parsePublished(values.isActive);
    if (values.rating) data.rating = parseNumber("Rating", values.rating);
    if (values.position) data.position = parseWhole("Position", values.position);

    // Photos.
    const listed = values.images ? values.images.split(/[,\n]/).map((url) => url.trim()).filter(Boolean) : [];
    const main = values.image || listed[0];
    const hover = values.hoverImage || listed[1];
    for (const [field, url] of [["image", main], ["hoverImage", hover]] as const) {
      if (!url) continue;
      if (!okPhoto(url)) fail(`Photo “${url.length > 80 ? `${url.slice(0, 77)}…` : url}” can’t be used. ${photoHelp}`);
      const current = field === "image" ? existing?.image : (existing as { hoverImage?: Existing["image"] } | null)?.hoverImage;
      data[field] = current?.url === url ? current : { url };
    }

    // Categories and home-page rows: the cell replaces the product's list; places already held are kept.
    if (values.categories) {
      const slugs: string[] = [];
      for (const name of splitList(values.categories)) {
        const slug = categoryBySlug.get(name.toLowerCase()) ?? categoryByName.get(name.toLowerCase());
        if (slug) slugs.push(slug);
        else warnings.push(`Category “${name}” doesn’t exist in the shop, so it was left out.`);
      }
      if (slugs.length > 0) {
        data.categories = [];
        for (const slug of [...new Set(slugs)]) {
          const held = existing?.categories.find((entry) => entry.category === slug);
          (data.categories as unknown[]).push({ category: slug, position: held ? held.position : await nextPlace("category", slug) });
        }
      }
    }
    if (values.collections) {
      const keys = [...new Set(splitList(values.collections).map(slugify).filter(Boolean))];
      if (keys.length > 0) {
        data.collections = [];
        for (const key of keys) {
          const held = existing?.collections.find((entry) => entry.key === key);
          (data.collections as unknown[]).push({ key, position: held ? held.position : await nextPlace("collection", key) });
        }
      }
    }

    // Page content: the whole thing as JSON, and/or just the description text on top of it.
    let details: Record<string, unknown> | undefined;
    if (values.details) {
      try {
        const parsed: unknown = JSON.parse(values.details);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return fail("Page content (JSON) must be an object, like {\"description\": [...]}.");
        details = parsed as Record<string, unknown>;
      } catch (error) {
        if (error instanceof RowProblem) throw error;
        return fail("Page content (JSON) isn’t valid JSON.");
      }
    }
    if (values.description) {
      const paragraphs = toParagraphs(values.description);
      if (paragraphs.length > 0) details = { ...(details ?? (existing?.details as Record<string, unknown> | undefined) ?? {}), description: paragraphs };
    }
    if (details) data.details = details;

    if (existing) {
      // What the file only repeats (the SKU or name it was matched by, a price that is already that price) isn't a change.
      const current = existing as unknown as Record<string, unknown>;
      for (const key of Object.keys(data)) {
        if (JSON.stringify(data[key] ?? null) === JSON.stringify(current[key] ?? null)) delete data[key];
      }
      if (Object.keys(data).length === 0) return result("skipped", { slug: existing.slug, message: "Nothing to change in this row." });
      if (typeof data.slug === "string" && data.slug !== existing.slug && (await Product.exists({ slug: data.slug, _id: { $ne: existing._id } }))) {
        fail(`Slug “${data.slug}” is already used by another product.`);
      }
      const changes = updateSchema.parse(withStockRules(data));
      checkPrices(changes.price ?? existing.price, changes.regularPrice === undefined ? existing.regularPrice : changes.regularPrice);
      const saved = await Product.findByIdAndUpdate(existing._id, toUpdate(changes), { returnDocument: "after", runValidators: true }).lean();
      return result("updated", { name: saved?.name ?? existing.name, slug: saved?.slug ?? existing.slug });
    }

    // A new product needs a name, a price and a photo.
    if (!data.name) fail("A name is needed to add a new product.");
    if (data.price === undefined) fail("A price is needed to add a new product.");
    if (!data.image) fail(`A photo is needed to add a new product. ${photoHelp}`);
    data.slug = typeof data.slug === "string" ? data.slug : await uniqueSlug(String(data.name));
    if (data.position === undefined) data.position = nextPosition++;
    const fields = createSchema.parse(withStockRules(data));
    checkPrices(fields.price, fields.regularPrice);
    const created = await Product.create(fields);
    return result("created", { name: created.name, slug: created.slug });
  }

  const results: RowResult[] = [];
  for (const row of rows) {
    try {
      results.push(await importOne(row));
    } catch (error) {
      if (error instanceof RowProblem || error instanceof HttpError) results.push({ line: row.line, status: "failed", ...(row.values.name && { name: row.values.name }), message: error.message });
      else if (error instanceof ZodError) {
        const issue = error.issues[0];
        results.push({ line: row.line, status: "failed", ...(row.values.name && { name: row.values.name }), message: `${issue?.path.join(".") || "Row"}: ${issue?.message ?? "not valid"}` });
      } else throw error;
    }
  }
  return results;
}
