import { contact as builtInContact } from "@/data/contact";
import type { BlogPost } from "@/data/blog";
import type { ProductDetail } from "@/data/productDetails";
import type { Product } from "@/data/products";
import { SITE_NAME, SITE_URL, absoluteUrl } from "@/lib/site";

// Structured data (schema.org, as JSON-LD) that tells search engines what each page is: the
// business, the website, the page itself with its breadcrumb trail, and for some pages a product, a
// list, a blog post or a set of questions. Every page prints ONE script holding all of it as a
// graph, built by <PageSchema> (components/PageSchema.tsx) from the pieces below.
//
// Nothing here is invented: every value is something the page already shows or the shop's settings
// hold. A value we don't have is left out rather than guessed.

export type SchemaNode = Record<string, unknown>;
export type Crumb = { name: string; path: string };
export type Contact = typeof builtInContact;

export const ORG_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;
const LOGO_PATH = "/bb_logo_.png";
const LANGUAGE = "en-IN";

/** Text without the little marks the blog's text uses: [[link]], **bold**, __underline__, {{italic}}. */
export function plain(text: string): string {
  return text.replace(/\[\[|\]\]|\*\*|__|\{\{|\}\}/g, "").replace(/\s+/g, " ").trim();
}

/** A social link without the tracking part of the shared address. */
function cleanUrl(href: string): string {
  try {
    const url = new URL(href);
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return href;
  }
}

/** The business: name, logo, contact details, address and social profiles (from the shop's Settings). */
export function organizationNode(contact: Contact): SchemaNode {
  const phone = contact.phoneHref.replace(/^tel:/, "");
  const lines = contact.addressLines;
  const last = lines[lines.length - 1] ?? "";
  const postalCode = last.match(/\b\d{6}\b/)?.[0];
  // "Kochi, Kerala 682017" -> city, state; the built-in text only has "Kochi – Ernakulam, 682017".
  const [locality, region] = last
    .replace(/\b\d{6}\b/, "")
    .replace(/[,\s]+$/, "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const logo = absoluteUrl(LOGO_PATH);

  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: SITE_NAME,
    legalName: contact.company,
    url: SITE_URL,
    logo: { "@type": "ImageObject", "@id": `${SITE_URL}/#logo`, url: logo, contentUrl: logo, width: 100, height: 96, caption: SITE_NAME },
    image: logo,
    email: contact.email,
    telephone: phone,
    address: {
      "@type": "PostalAddress",
      streetAddress: (lines.length > 1 ? lines.slice(0, -1) : lines).join(", "),
      // "Kochi – Ernakulam" (city and district) -> the city.
      addressLocality: locality?.split(/\s+[–-]\s+/)[0],
      addressRegion: region ?? "Kerala",
      postalCode,
      addressCountry: "IN",
    },
    contactPoint: [{ "@type": "ContactPoint", contactType: "customer support", telephone: phone, email: contact.email, areaServed: "IN" }],
    sameAs: [cleanUrl(contact.facebookHref), cleanUrl(contact.instagramHref)],
  };
}

export function websiteNode(): SchemaNode {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: SITE_URL,
    name: SITE_NAME,
    description: "Authentic Kerala Ayurvedic beauty products: herbal hair oils, natural shampoos, aloe vera gel, saffron face creams and more.",
    inLanguage: LANGUAGE,
    publisher: { "@id": ORG_ID },
  };
}

export function breadcrumbNode(pageUrl: string, crumbs: Crumb[]): SchemaNode {
  return {
    "@type": "BreadcrumbList",
    "@id": `${pageUrl}#breadcrumb`,
    itemListElement: [{ name: "Home", path: "/" }, ...crumbs].map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absoluteUrl(crumb.path),
    })),
  };
}

type WebPageOptions = {
  path: string;
  name: string;
  description: string;
  type?: "WebPage" | "AboutPage" | "ContactPage" | "CollectionPage" | "ItemPage";
  image?: string;
  hasBreadcrumb: boolean;
  /** The @id of the node this page is mainly about (a product, a list, a post...). */
  mainEntity?: string;
};

/** The page itself. */
export function webPageNode({ path, name, description, type = "WebPage", image, hasBreadcrumb, mainEntity }: WebPageOptions): SchemaNode {
  const url = absoluteUrl(path);
  return {
    "@type": type,
    "@id": `${url}#webpage`,
    url,
    name,
    description,
    inLanguage: LANGUAGE,
    isPartOf: { "@id": WEBSITE_ID },
    about: { "@id": ORG_ID },
    ...(image && { primaryImageOfPage: { "@type": "ImageObject", url: absoluteUrl(image) } }),
    ...(hasBreadcrumb && { breadcrumb: { "@id": `${url}#breadcrumb` } }),
    ...(mainEntity && { mainEntity: { "@id": mainEntity } }),
  };
}

/** The @id of the list on a page: the page's `mainEntity` points at it. */
export const itemListId = (path: string) => `${absoluteUrl(path)}#itemlist`;
/** The @id of the product on a product page. */
export const productId = (slug: string) => `${absoluteUrl(`/product/${slug}`)}#product`;

/** A list of pages (the products of a category, the posts of a blog page), in the order shown. */
export function itemListNode(path: string, items: { name: string; path: string; image?: string }[]): SchemaNode {
  return {
    "@type": "ItemList",
    "@id": itemListId(path),
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: absoluteUrl(item.path),
      name: item.name,
      ...(item.image && { image: absoluteUrl(item.image) }),
    })),
  };
}

/** One list entry per product: its name, address and photo. */
export function productListItems(products: Product[]) {
  return products.map((product) => ({ name: product.name, path: `/product/${product.slug}`, image: product.image }));
}

/** A product with its price, stock, photos and (when it has reviews) its rating. */
export function productNode(product: Product, detail: ProductDetail): SchemaNode {
  const url = absoluteUrl(`/product/${product.slug}`);
  const photos = [
    ...detail.gallery.filter((item) => item.kind !== "video").map((item) => item.src),
    product.image,
  ];
  const images = [...new Set(photos.filter(Boolean))].slice(0, 8).map(absoluteUrl);
  const description = detail.seoDescription?.trim() || detail.description[0] || detail.summary;
  const rated = detail.rating.value > 0 && detail.rating.count > 0;

  return {
    "@type": "Product",
    "@id": productId(product.slug),
    url,
    name: product.name,
    ...(description && { description }),
    image: images,
    ...(detail.sku && { sku: detail.sku }),
    brand: { "@type": "Brand", name: "Bhumi Blend" },
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: "INR",
      price: Number(product.price.toFixed(2)),
      availability: product.inStock === false ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@id": ORG_ID },
    },
    ...(rated && {
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: detail.rating.value,
        reviewCount: detail.rating.count,
        bestRating: 5,
        worstRating: 1,
      },
    }),
  };
}

/** The questions and answers a page shows (the product FAQ, a blog post's Q&A). */
export function faqNode(path: string, items: { question: string; answer: string }[]): SchemaNode | null {
  const real = items.filter((item) => item.question.trim() && item.answer.trim());
  if (real.length === 0) return null;
  return {
    "@type": "FAQPage",
    "@id": `${absoluteUrl(path)}#faq`,
    mainEntity: real.map((item) => ({
      "@type": "Question",
      name: plain(item.question),
      acceptedAnswer: { "@type": "Answer", text: plain(item.answer) },
    })),
  };
}

export const BLOG_PATH = "/blog";
export const BLOG_ID = `${absoluteUrl(BLOG_PATH)}#blog`;

/** The blog as a whole; every post belongs to it. */
export function blogNode(): SchemaNode {
  return {
    "@type": "Blog",
    "@id": BLOG_ID,
    url: absoluteUrl(BLOG_PATH),
    name: `${SITE_NAME} Blog`,
    description: "Skin care, hair care and body care tips from Bhumi Blend Organics: routines, ingredients and Ayurvedic advice.",
    inLanguage: LANGUAGE,
    publisher: { "@id": ORG_ID },
  };
}

/** A post's title without the dash some titles end with ("... Should You Look For? –"). */
export const cleanTitle = (title: string) => title.replace(/\s*[–-]\s*$/, "").trim();

/** The reference to a post's author: the shop itself, unless the post names a person (an email address is never a name). */
function authorOf(author: string | undefined): SchemaNode {
  const name = author?.trim();
  if (!name || name.includes("@") || /^bhumi\s?blend/i.test(name)) return { "@id": ORG_ID };
  return { "@type": "Person", name };
}

/** A blog post (its title, date, photo and summary come from data/blog.ts). */
export function blogPostingNode(post: BlogPost, path: string): SchemaNode {
  const url = absoluteUrl(path);
  const summary = post.excerpt.replace(/…$/, "").trim();
  return {
    "@type": "BlogPosting",
    "@id": `${url}#article`,
    headline: cleanTitle(post.title),
    description: summary,
    image: absoluteUrl(post.image),
    datePublished: post.date,
    dateModified: post.date,
    author: authorOf(post.author),
    publisher: { "@id": ORG_ID },
    mainEntityOfPage: { "@id": `${url}#webpage` },
    isPartOf: { "@id": BLOG_ID },
    inLanguage: LANGUAGE,
    ...(post.category && { articleSection: post.category }),
  };
}

type PageGraphOptions = Omit<WebPageOptions, "hasBreadcrumb"> & {
  /** The trail after "Home" (leave out for the home page itself). */
  crumbs?: Crumb[];
  /** The page's own nodes (a product, a list, a post, questions). */
  nodes?: (SchemaNode | null)[];
};

/** Everything one page says about itself: business, website, the page, its breadcrumb and its own nodes. */
export function pageGraph(contact: Contact, { crumbs = [], nodes = [], ...page }: PageGraphOptions): SchemaNode[] {
  const hasBreadcrumb = crumbs.length > 0;
  return [
    organizationNode(contact),
    websiteNode(),
    webPageNode({ ...page, hasBreadcrumb }),
    ...(hasBreadcrumb ? [breadcrumbNode(absoluteUrl(page.path), crumbs)] : []),
    ...nodes.filter((node): node is SchemaNode => node !== null),
  ];
}

/** The text put inside the script tag: `<` is escaped so no text in the data can end the tag. */
export function serializeSchema(graph: SchemaNode[]): string {
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
}
