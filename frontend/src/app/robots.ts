import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

// /robots.txt: everything may be crawled, and the sitemap is where crawlers find the list of pages.
// The admin panel and the account pages are NOT listed here on purpose: a robots.txt is public, so
// naming the admin's address in it would only advertise it. Those pages keep out of search results
// with their own "noindex" setting instead.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
