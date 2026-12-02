import { describe, expect, it } from "vitest";
import { fileKey, matchPhotos, photoCells, rankPhotos, textKey, usablePhoto } from "../../frontend/src/admin/lib/photoMatch.js";
import { okPhoto } from "../src/services/productImport.js";

// Products → Import → the photos step: matching the chosen photo files to the products by file name.

describe("file names as words", () => {
  it("ignores capitals, dashes, underscores, spaces and the extension", () => {
    expect(fileKey("Aloe-Gel_2.JPG")).toBe("aloe gel 2");
    expect(fileKey("Aloe Pure   Shampoo.webp")).toBe("aloe pure shampoo");
    expect(fileKey("no-extension")).toBe("no extension");
  });

  it("takes the last part of an address or a path, without the query or a WordPress size", () => {
    expect(fileKey("https://shop.example/wp-content/uploads/2024/01/Aloe-Gel-300x300.jpg?x=1")).toBe("aloe gel");
    expect(fileKey("https://shop.example/a/Aloe-Gel-scaled.png")).toBe("aloe gel");
    expect(fileKey(String.raw`C:\photos\Hair%20Oil.png`)).toBe("hair oil");
    expect(fileKey("/Almond-Oil.jpg")).toBe("almond oil");
  });

  it("writes accented letters plainly, and a product's name the same way as a file's", () => {
    expect(textKey("Crème Brûlée Soap")).toBe("creme brulee soap");
    expect(fileKey("Creme-Brulee-Soap.jpg")).toBe(textKey("Crème Brûlée Soap"));
  });
});

describe("matching photos to products", () => {
  const files = ["aloe-pure-shampoo.jpg", "BB-103.PNG", "Ayurvedic Hair Oil.webp", "rosemary-serum-front.jpg", "Hover_Shot.jpg", "from-the-file.jpeg"];

  it("matches by slug, SKU and name, and says which", () => {
    const found = matchPhotos(
      [
        { name: "Aloe Pure Shampoo", slug: "aloe-pure-shampoo", sku: "X-1" },
        { name: "Combo Soap Set", slug: "combo-soap-set", sku: "BB-103" },
        { name: "Ayurvedic Hair Oil", slug: "hair-oil-ayurvedic", sku: "" },
      ],
      files,
    );
    expect(found.map((entry) => [entry.main, entry.how])).toEqual([
      [0, "slug"],
      [1, "sku"],
      [2, "name"],
    ]);
  });

  it("prefers the photo name written in the row, then slug, then SKU, then name", () => {
    const [entry] = matchPhotos([{ name: "Aloe Pure Shampoo", slug: "aloe-pure-shampoo", sku: "BB-103", photo: "https://old.example/uploads/From-The-File-300x300.jpeg" }], files);
    expect(entry).toMatchObject({ main: 5, how: "file" });
    expect(matchPhotos([{ name: "Hair Oil", slug: "aloe-pure-shampoo", sku: "BB-103" }], files)[0]).toMatchObject({ main: 0, how: "slug" });
    expect(matchPhotos([{ name: "Ayurvedic Hair Oil", sku: "BB-103" }], files)[0]).toMatchObject({ main: 1, how: "sku" });
  });

  it("matches only a whole file name: similar names are left for the admin to pick", () => {
    const [entry] = matchPhotos([{ name: "Rosemary Serum", slug: "rosemary-serum", sku: "RS-1" }], files);
    expect(entry).toEqual({ main: null, how: null, hover: null });
  });

  it("finds a hover photo only when the row names one", () => {
    const [named, unnamed] = matchPhotos(
      [
        { name: "Aloe Pure Shampoo", hoverPhoto: "hover_shot.jpg" },
        { name: "Aloe Pure Shampoo" },
      ],
      files,
    );
    expect(named).toMatchObject({ main: 0, hover: 4 });
    expect(unnamed.hover).toBeNull();
  });

  it("uses the first file when two have the same name, and copes with nothing at all", () => {
    expect(matchPhotos([{ name: "Gel" }], ["gel.jpg", "GEL.png"])[0].main).toBe(0);
    expect(matchPhotos([{ name: "Gel" }], [])[0].main).toBeNull();
    expect(matchPhotos([{}], files)[0].main).toBeNull();
  });
});

describe("searching the photos", () => {
  const files = ["coconut-oil.jpg", "aloe-gel-front.jpg", "aloe-pure-shampoo-2.jpg", "IMG_0042.jpg"];

  it("puts the photos with the most words of the product's name first", () => {
    expect(rankPhotos("Aloe Pure Shampoo", files)[0]).toBe(2);
    expect(rankPhotos("Aloe Pure Shampoo", files).slice(0, 2)).toEqual([2, 1]);
    expect(rankPhotos("Aloe Pure Shampoo", files)).toHaveLength(4);
  });

  it("keeps only the photos that have everything typed in their name", () => {
    expect(rankPhotos("Aloe Pure Shampoo", files, "aloe")).toEqual([2, 1]);
    expect(rankPhotos("Aloe Pure Shampoo", files, "ALOE front")).toEqual([1]);
    expect(rankPhotos("Aloe Pure Shampoo", files, "zzz")).toEqual([]);
    expect(rankPhotos("", files, "0042")).toEqual([3]);
  });
});

describe("photo addresses and cells", () => {
  it("says the same as the backend about which addresses the shop can show", () => {
    for (const url of ["https://res.cloudinary.com/demo/image/upload/a.jpg", "/Hair-Oil.jpg", "//evil.example/a.jpg", "https://example.com/a.jpg", "a.jpg", "/has space.jpg", `/${"a".repeat(700)}`, ""]) {
      expect(usablePhoto(url), url.slice(0, 40)).toBe(okPhoto(url));
    }
  });

  it("reads a WooCommerce Images cell: the first address is the main photo, the second the hover photo", () => {
    expect(photoCells({ image: "https://a.example/x.jpg, https://a.example/y.jpg, https://a.example/z.jpg" })).toEqual({ main: "https://a.example/x.jpg", hover: "https://a.example/y.jpg" });
    expect(photoCells({ image: "/x.jpg,/y.jpg" })).toEqual({ main: "/x.jpg", hover: "/y.jpg" });
    expect(photoCells({ image: "x.jpg\ny.jpg" })).toEqual({ main: "x.jpg", hover: "y.jpg" });
  });

  it("lets a Hover photo cell win, and does not cut a Cloudinary address at a comma in its transformation", () => {
    expect(photoCells({ image: "/x.jpg, /y.jpg", hoverImage: "/h.jpg" })).toEqual({ main: "/x.jpg", hover: "/h.jpg" });
    expect(photoCells({ image: "https://res.cloudinary.com/demo/image/upload/c_fill,w_300/v1/a.jpg" })).toEqual({ main: "https://res.cloudinary.com/demo/image/upload/c_fill,w_300/v1/a.jpg", hover: "" });
    expect(photoCells({})).toEqual({ main: "", hover: "" });
  });
});
