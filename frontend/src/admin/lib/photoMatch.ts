// Products → Import, the photos step: which of the photo files the admin chose goes with which product.
// A photo is matched by its FILE NAME: the product's name, its web address (slug) or its SKU written as a file name
// ("Aloe Pure Shampoo.jpg", "aloe-pure-shampoo.png", "BB-100.webp"), or the photo name the file itself gives in its Photo
// column. Capitals, dashes, underscores, spaces and the extension don't matter. Photos that match nothing are picked by
// hand with a search box (rankPhotos puts the likeliest ones first). No screen code in here (the backend's tests run it too).

const words = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The words of a product's name, slug or SKU: "Aloe-Pure Shampoo" → "aloe pure shampoo". */
export const textKey = words;

/**
 * The words of a photo's file name or address: no folders, no extension, no WordPress size ("-300x300", "-scaled").
 * "https://shop.example/wp-content/Aloe-Gel-300x300.JPG?x=1" → "aloe gel".
 */
export function fileKey(value: string): string {
  let name = (value.trim().split(/[?#]/)[0] ?? "").trim();
  name = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // not an encoded address: use it as it is
  }
  return words(name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/-\d{2,4}x\d{2,4}$/i, "").replace(/-scaled$/i, ""));
}

/** What the file says about one product's photos (all of it optional). */
export type PhotoWanted = { name?: string; slug?: string; sku?: string; photo?: string; hoverPhoto?: string };
export type PhotoHow = "file" | "slug" | "sku" | "name";
/** `main` and `hover` are positions in the list of file names that was given, or null. */
export type PhotoMatch = { main: number | null; how: PhotoHow | null; hover: number | null };

/**
 * For each product, the file whose name matches: first the photo name written in its row, then its slug, its SKU, its name.
 * Only a whole-name match counts here; the rest is left for the admin to pick (so a wrong photo never goes in by itself).
 * The hover photo is matched only when the row names one.
 */
export function matchPhotos(wanted: PhotoWanted[], files: string[]): PhotoMatch[] {
  const byKey = new Map<string, number>();
  files.forEach((file, index) => {
    const key = fileKey(file);
    if (key && !byKey.has(key)) byKey.set(key, index);
  });
  const find = (key: string) => (key ? (byKey.get(key) ?? null) : null);
  return wanted.map((item) => {
    const tries: [PhotoHow, string][] = [
      ["file", item.photo ? fileKey(item.photo) : ""],
      ["slug", textKey(item.slug ?? "")],
      ["sku", textKey(item.sku ?? "")],
      ["name", textKey(item.name ?? "")],
    ];
    let main: number | null = null;
    let how: PhotoHow | null = null;
    for (const [reason, key] of tries) {
      const found = find(key);
      if (found !== null) {
        main = found;
        how = reason;
        break;
      }
    }
    return { main, how, hover: item.hoverPhoto ? find(fileKey(item.hoverPhoto)) : null };
  });
}

/**
 * The files to offer for a product, likeliest first (the most words in common with `about`, the product's name), and only
 * those whose name has every word of what was typed in the search box. Returns positions in `files`.
 */
export function rankPhotos(about: string, files: string[], typed = ""): number[] {
  const wanted = new Set(words(about).split(" ").filter(Boolean));
  const needed = words(typed).split(" ").filter(Boolean);
  return files
    .map((file, index) => {
      const key = fileKey(file);
      const parts = key.split(" ").filter(Boolean);
      const union = new Set([...parts, ...wanted]).size || 1;
      return { index, key, score: parts.filter((part) => wanted.has(part)).length / union };
    })
    .filter((entry) => needed.every((word) => entry.key.includes(word)))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .map((entry) => entry.index);
}

/** Photos the shop can show: an address on Cloudinary, or a file in the storefront's folder ("/Hair-Oil.jpg"). The backend's okPhoto says the same. */
export function usablePhoto(url: string): boolean {
  return url.length <= 600 && !/\s/.test(url) && (/^https:\/\/res\.cloudinary\.com\//i.test(url) || (url.startsWith("/") && !url.startsWith("//")));
}

/**
 * The main and hover photo a row names in its Photo / Hover photo cells. A WooCommerce "Images" cell lists several
 * addresses ("a.jpg, b.jpg"): the first is the main photo and the second the hover photo.
 */
export function photoCells(values: { image?: string; hoverImage?: string }): { main: string; hover: string } {
  const listed = (values.image ?? "")
    .split(/\n|,\s*(?=https?:\/\/|\/)/)
    .map((part) => part.trim())
    .filter(Boolean);
  return { main: listed[0] ?? "", hover: (values.hoverImage ?? "").trim() || listed[1] || "" };
}
