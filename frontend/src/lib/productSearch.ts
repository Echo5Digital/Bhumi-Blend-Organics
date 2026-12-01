import type { SearchItem } from "@/lib/catalog";

// The homepage search box's matching, kept apart from the screen so it is easy to check.
//
// What someone types is cut into words. A product matches when EVERY word is found in its name or in
// its category words ("hair", "face", "body", "combo"...), so "hair" finds the whole Hair category
// and "hair oil" finds the hair oil. Products whose NAME has the words come first, then the ones that
// only match through their category, each group in the shop's own order.

/** Fewer letters than this is not a search yet ("a" would match nearly everything). */
export const MIN_SEARCH_LENGTH = 2;

/** "soaps" -> "soap", "boxes" -> "box": a shopper may type the plural of a name. */
function stem(word: string): string {
  if (word.length <= 3 || !word.endsWith("s") || word.endsWith("ss")) return word;
  return /(x|ch|sh)es$/.test(word) ? word.slice(0, -2) : word.slice(0, -1);
}

export function searchProducts(items: SearchItem[], query: string): SearchItem[] {
  if (query.trim().length < MIN_SEARCH_LENGTH) return [];
  const words = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(stem);
  if (words.length === 0) return [];

  const scored: { item: SearchItem; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const name = item.name.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (name.includes(word)) score += 2;
      else if (item.keywords.includes(word)) score += 1;
      else return; // a word that is nowhere: not a match
    }
    scored.push({ item, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map(({ item }) => item);
}
