// The shop's public address and name, used wherever a full URL is needed (the structured data that
// search engines read, for one). Set NEXT_PUBLIC_SITE_URL if the shop is ever served from another
// address; without it the live address is used, also while developing, because the data describes
// the real site.

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.bhumiblend.com").replace(/\/+$/, "");
export const SITE_NAME = "Bhumi Blend Organics";

/** Spaces and brackets in file names (e.g. "/Hair-Oil (1).jpg") must be percent-encoded, once. */
function encodePath(path: string): string {
  try {
    return encodeURI(decodeURI(path));
  } catch {
    return encodeURI(path);
  }
}

/** "/shop" or "/Body-Lotion.jpg" -> "https://www.bhumiblend.com/shop"; a full address is kept as it is. */
export function absoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const path = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  return path === "/" ? SITE_URL : `${SITE_URL}${encodePath(path)}`;
}
