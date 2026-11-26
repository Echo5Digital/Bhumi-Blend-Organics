// Alt text for the shop's pictures, with the search keywords each product / category is meant to
// be found by. The alt of a picture says what it shows and, where it truly fits, names the
// keyword once; it is never a list of keywords.
//
// Product pictures read their alt from here by slug. A product made later in the admin has no
// entry, so its pictures simply use its name.

/** The keyword phrase each product is found by (the product's own address is usually the keyword). */
const productKeyword: Record<string, string> = {
  "best-organic-body-lotion-for-dry-skin": "Best organic body lotion for dry skin",
  "aloe-pure-shampoo": "Best natural dandruff shampoo",
  "ayurvedic-anti-aging-cream": "Ayurvedic anti-aging cream India",
  "ayurvedic-exfoliation-glow-kit": "Best Ayurvedic skin care products",
  "ayurvedic-youth-revival-kit": "Ayurvedic skincare India",
  "bhumi-blend-mens-combo": "Organic beauty products online India",
  "bhumi-blend-organics-premium-combo-3-soap-set": "Organic body care products India",
  "bhumi-blend-organics-premium-combo-6-soap-set": "Organic body care products India",
  "bhumi-blend-premium-combo-box": "Organic beauty products online India",
  "best-ayurvedic-hair-oil": "Best Ayurvedic hair oil",
  "bhumi-blend-starter-combo-box": "Clean beauty products India",
  "brightening-clarifying-skin-care-range": "Best organic skincare for glowing skin",
  "essential-skin-repair-range": "Organic skin care products",
  "gua-sha-face-tool": "Natural skin care products",
  "luxury-shea-butter-soap": "Organic body care products India",
  "ayurvedic-clarifying-soap": "Kerala Ayurvedic skincare products",
  "ayurvedic-hair-tonic-for-hair-growth": "Ayurvedic hair tonic for hair growth",
  "saffron-face-cream-for-glowing-skin": "Saffron face cream for glowing skin",
  "revive-under-eye-corrector": "Natural skin care products",
  "buy-pure-aloe-vera-gel": "Buy pure aloe vera gel",
  "pure-leaf-aloe-conditioner": "Ayurvedic hair care products India",
  "best-ayurvedic-shampoo-for-hair-fall": "Best Ayurvedic shampoo for hair fall",
  "sacred-glow-sandalwood-soap": "Best Ayurvedic skin care products",
  "summer-essentials-luxury-kit": "Best natural skincare brand India",
  "natural-face-serum-for-dark-spots-india": "Natural face serum for dark spots India",
};

const withBrand = (name: string) => (/^bhumi blend/i.test(name) ? name : `Bhumi Blend ${name}`);

/** Alt for a product's main picture on a card: "<keyword>: Bhumi Blend <name>". */
export function productImageAlt(slug: string, name: string): string {
  const keyword = productKeyword[slug];
  return keyword ? `${keyword}: ${withBrand(name)}` : name;
}

/** Alt for the second (hover) picture on a card. */
export function productHoverAlt(name: string): string {
  return `${withBrand(name)}, alternate view`;
}

/** The first picture of a product page's gallery: its own description, led by the product's keyword. */
export function galleryFirstAlt(slug: string, alt: string): string {
  const keyword = productKeyword[slug];
  return keyword && alt && !alt.toLowerCase().startsWith(keyword.toLowerCase()) ? `${keyword}: ${alt}` : alt;
}

/** The keyword each category page is found by. */
export const categoryKeyword: Record<string, string> = {
  hair: "Ayurvedic hair care products India",
  face: "Ayurvedic skincare India",
  body: "Organic body care products India",
  combo: "Organic beauty products online India",
};
