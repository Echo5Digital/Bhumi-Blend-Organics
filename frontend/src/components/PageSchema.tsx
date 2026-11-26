import { getContact } from "@/lib/catalog";
import { pageGraph, serializeSchema } from "@/lib/schema";

type PageGraphProps = Parameters<typeof pageGraph>[1];

// Prints one page's structured data (JSON-LD, see lib/schema.ts) as a script tag. It is invisible:
// search engines read it, visitors never see it. The shop's contact details come from the same
// cached Settings call the footer uses, so the business details stay in step with the footer.
// Every page of the site puts one of these in its markup.
export async function PageSchema(props: PageGraphProps) {
  const contact = await getContact();
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeSchema(pageGraph(contact, props)) }} />;
}
