import type { MetadataRoute } from "next";
import { categories } from "@/data/categories";
import { blogPageSize, blogPosts } from "@/data/blog";
import { blogPostHref } from "@/data/blogArticles";
import { getCatalogue, getCategories } from "@/lib/catalog";
import { absoluteUrl } from "@/lib/site";

// The list of pages search engines are told about: /sitemap.xml (robots.txt points to it).
//
// It follows the shop, so nobody has to edit it:
//   - products and admin-made categories come from the backend (the same cached copy the pages use,
//     so an admin save shows up here too);
//   - blog posts come from data/blog.ts, with the post's own date.
// A page is only listed when it really exists, and the pages that are not for search are left out:
// cart, wishlist, checkout, My Account, the admin panel, and /why-bhumi-blend (kept hidden on purpose).
// A date is only given where one is known; guessing "today" for every page would be wrong.

const pages = [
  "/",
  "/shop",
  "/our-story",
  "/our-formula",
  "/ingredients-benefits",
  "/contact-us",
  "/shipping-and-delivery-policy",
  "/cancellation-and-refund-policy",
  "/privacy-policy",
  "/terms-and-conditions",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, adminCategories] = await Promise.all([getCatalogue(), getCategories()]);

  // hair, face, body and combo always have a page; any other category switched on in the admin gets one too.
  const categorySlugs = [...new Set([...categories.map((category) => category.slug), ...adminCategories.map((category) => category.slug)])];

  // Page 1 of the blog is /blog, page N is /blog/page/N.
  const blogPages = Array.from({ length: Math.ceil(blogPosts.length / blogPageSize) }, (_, index) => (index === 0 ? "/blog" : `/blog/page/${index + 1}`));

  const posts = blogPosts.filter((post) => blogPostHref(post.slug) !== "#");

  const entries: MetadataRoute.Sitemap = [
    ...pages.map((path) => ({ url: absoluteUrl(path) })),
    ...categorySlugs.map((slug) => ({ url: absoluteUrl(`/product-category/${slug}`) })),
    ...products.map((product) => ({ url: absoluteUrl(`/product/${product.slug}`) })),
    ...blogPages.map((path) => ({ url: absoluteUrl(path) })),
    ...posts.map((post) => ({ url: absoluteUrl(`/${post.slug}`), lastModified: post.date })),
  ];

  return entries;
}
