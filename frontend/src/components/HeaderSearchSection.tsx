import { HeaderSearch } from "@/components/HeaderSearch";
import { getSearchIndex, type SearchItem } from "@/lib/catalog";

// The navbar's search icon with its product list. Read behind <Suspense> in the header, like the
// menus: a header must never take a page down, so if the backend can't be reached the icon is
// simply left out (the page's own sections fail on their own, as they always did).
export async function HeaderSearchSection() {
  let items: SearchItem[];
  try {
    items = await getSearchIndex();
  } catch {
    return null;
  }
  return <HeaderSearch items={items} />;
}
