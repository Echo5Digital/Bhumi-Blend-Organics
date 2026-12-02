import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  EXPORT_COLUMNS,
  IMPORT_FIELDS,
  buildImportRows,
  detectDelimiter,
  exportTable,
  mappingProblem,
  parseCsv,
  suggestMapping,
  type ExportProduct,
  type FieldKey,
} from "../../frontend/src/admin/lib/productCsv.js";
import { Category } from "../src/models/Category.js";
import { Product } from "../src/models/Product.js";
import { okPhoto, parseInStock, parseNumber, parsePublished, slugify, splitList, toParagraphs } from "../src/services/productImport.js";
import { adminHeader, fakeNotifier, startTestApp } from "./helpers.js";

// Admin → Products → Import and Export: reading and writing the CSV file (the screen's helpers), and the backend that
// checks every row and adds or changes the products.

describe("reading a CSV file", () => {
  it("reads cells, quoted cells with commas, line breaks and doubled quotes", () => {
    const text = 'Name,Description,Price\r\n"Aloe, pure","Line one\nLine two",199\r\nOil,"She said ""hi""",250\r\n';
    expect(parseCsv(text)).toEqual([
      ["Name", "Description", "Price"],
      ["Aloe, pure", "Line one\nLine two", "199"],
      ["Oil", 'She said "hi"', "250"],
    ]);
  });

  it("ignores a leading byte-order mark and blank lines, and copes with no final line break", () => {
    expect(parseCsv("﻿a,b\n\n1,2\n   \n3,4")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
  });

  it("keeps empty cells, and short rows are just shorter", () => {
    expect(parseCsv("a,b,c\n1,,3\n4")).toEqual([["a", "b", "c"], ["1", "", "3"], ["4"]]);
  });

  it("uses the delimiter it is told, or finds it: comma, semicolon or tab", () => {
    expect(parseCsv("a;b\n1;2", ";")).toEqual([["a", "b"], ["1", "2"]]);
    expect(detectDelimiter("Name;Price;SKU\nx;1;2")).toBe(";");
    expect(detectDelimiter("Name\tPrice\nx\t1")).toBe("\t");
    expect(detectDelimiter('"Name, full",Price\nx,1')).toBe(",");
    expect(detectDelimiter("justonecolumn")).toBe(",");
  });
});

describe("matching the columns to product fields", () => {
  it("recognises a WooCommerce export's headings (and ignores the rest)", () => {
    const woo = ["ID", "Type", "SKU", "Name", "Published", "Short description", "Description", "In stock?", "Stock", "Regular price", "Sale price", "Categories", "Images", "Tags"];
    const suggested = suggestMapping(woo);
    // Only the fields of the Add New screen can be imported: ID and Description are not among them, and Images is the Photo.
    expect(Object.fromEntries(woo.map((heading, index) => [heading, suggested[index]]))).toEqual({
      ID: "",
      Type: "",
      SKU: "sku",
      Name: "name",
      Published: "isActive",
      "Short description": "",
      Description: "",
      "In stock?": "inStock",
      Stock: "stockQuantity",
      "Regular price": "regularPrice",
      "Sale price": "price",
      Categories: "categories",
      Images: "image",
      Tags: "",
    });
  });

  it("recognises our own export's headings, whatever the letter case", () => {
    const own = EXPORT_COLUMNS.map((column) => column.label);
    expect(suggestMapping(own.map((heading) => heading.toUpperCase()))).toEqual(EXPORT_COLUMNS.map((column) => column.key));
  });

  it("gives each field to one column only", () => {
    expect(suggestMapping(["Price", "Sale price", "Selling price"])).toEqual(["price", "", ""]);
  });

  it("says what is missing before the importer can run", () => {
    expect(mappingProblem(["name", "price"], false)).toBeNull();
    expect(mappingProblem(["price"], false)).toMatch(/Name/);
    expect(mappingProblem(["sku", "price"], true)).toBeNull();
    expect(mappingProblem(["slug"], true)).toBeNull();
    expect(mappingProblem(["name", "price"], true)).toMatch(/ID, SKU or Slug/);
  });

  it("hands the importer only the chosen columns, skipping rows with nothing in them", () => {
    const table = [["Name", "Colour", "Price"], ["Oil", "gold", "199"], ["", "", ""], ["Gel", "", " 99 "]];
    const mapping: (FieldKey | "")[] = ["name", "", "price"];
    expect(buildImportRows(table, mapping)).toEqual([
      { line: 2, values: { name: "Oil", price: "199" } },
      { line: 4, values: { name: "Gel", price: "99" } },
    ]);
  });
});

describe("writing the export", () => {
  const product: ExportProduct = {
    id: "abc123",
    slug: "aloe-gel",
    name: "Aloe Gel",
    sku: "ALG-100",
    price: 199,
    regularPrice: 249,
    image: { url: "/aloe.jpg" },
    hoverImage: { url: "/aloe-2.jpg" },
    rating: 4.5,
    weight: "100g",
    categories: [{ category: "face", position: 2 }, { category: "body", position: 0 }],
    collections: [{ key: "best-sellers", position: 1 }],
    position: 7,
    inStock: true,
    stockQuantity: 12,
    isActive: true,
    details: { description: ["One.", "Two."], faqs: [] },
  };
  const names = new Map([["face", "Face"], ["body", "Body"]]);

  it("writes the fields of the Add New product screen by default, headings first, categories by name", () => {
    const { header, rows } = exportTable([product], EXPORT_COLUMNS.map((column) => column.key), names);
    expect(header).toEqual(["Name", "Slug", "SKU", "Price", "Regular price", "Pack size", "In stock?", "Stock quantity", "Published", "Categories", "Collections", "Photo", "Hover photo"]);
    expect(rows[0]).toEqual(["Aloe Gel", "aloe-gel", "ALG-100", 199, 249, "100g", 1, 12, 1, "Face, Body", "best-sellers", "/aloe.jpg", "/aloe-2.jpg"]);
  });

  it("leaves out what is not a short field of the Add New screen (ID, rating, position) and the page content (description, usage, FAQ, gallery)", () => {
    const offered = EXPORT_COLUMNS.map((column) => column.key);
    for (const left of ["id", "rating", "position", "images", "description", "details"] as const) expect(offered).not.toContain(left);
    // the import offers the same fields, so a file's ID, rating, position, description and page content columns are left out
    expect(IMPORT_FIELDS).toBe(EXPORT_COLUMNS);
    expect(suggestMapping(["ID", "Rating", "Position", "Description", "Page content (JSON)"])).toEqual(["", "", "", "", ""]);
  });

  it("writes only the columns asked for, in the usual order", () => {
    const { header, rows } = exportTable([product], ["price", "name"], names);
    expect(header).toEqual(["Name", "Price"]);
    expect(rows[0]).toEqual(["Aloe Gel", 199]);
  });

  it("writes the page content as JSON when it is asked for", () => {
    const { header, rows } = exportTable([product], ["name", "details"], names);
    expect(header).toEqual(["Name", "Page content (JSON)"]);
    expect(JSON.parse(String(rows[0][1]))).toEqual(product.details);
  });

  it("writes empty cells for what a product doesn't have, and out of stock as 0", () => {
    const bare: ExportProduct = { id: "x", slug: "bare", name: "Bare", price: 10, image: { url: "/b.jpg" }, categories: [], collections: [], position: 0, inStock: false, isActive: false };
    const { rows } = exportTable([bare], EXPORT_COLUMNS.map((column) => column.key), names);
    expect(rows[0]).toEqual(["Bare", "bare", "", 10, "", "", 0, "", 0, "", "", "/b.jpg", ""]);
    expect(exportTable([{ ...bare, inStock: true, stockQuantity: 0 }], ["inStock"], names).rows[0]).toEqual([0]); // a count of 0 is out of stock
  });

  it("an exported file reads back to the same columns and values", () => {
    const { header, rows } = exportTable([product], EXPORT_COLUMNS.map((column) => column.key), names);
    const quote = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
    const text = [header, ...rows].map((row) => row.map(quote).join(",")).join("\r\n");
    const table = parseCsv(text);
    const mapping = suggestMapping(table[0]);
    expect(mapping).toEqual(EXPORT_COLUMNS.map((column) => column.key));
    expect(buildImportRows(table, mapping)[0].values).toMatchObject({ name: "Aloe Gel", sku: "ALG-100", price: "199", regularPrice: "249", categories: "Face, Body" });
  });
});

describe("reading the cells of a row", () => {
  it("numbers: rupee signs, spaces and thousands commas are fine, words are not", () => {
    expect(parseNumber("Price", "₹1,299.50")).toBe(1299.5);
    expect(parseNumber("Price", "Rs. 799")).toBe(799);
    expect(parseNumber("Price", " 12 ")).toBe(12);
    expect(() => parseNumber("Price", "cheap")).toThrow(/Price “cheap” is not a number/);
    expect(() => parseNumber("Price", "1.2.3")).toThrow();
  });

  it("in stock? and published? take the usual ways of saying it", () => {
    for (const yes of ["1", "yes", "TRUE", "In Stock", "instock"]) expect(parseInStock(yes), yes).toBe(true);
    for (const no of ["0", "no", "false", "Out of stock", "outofstock"]) expect(parseInStock(no), no).toBe(false);
    for (const yes of ["1", "yes", "Published", "publish"]) expect(parsePublished(yes), yes).toBe(true);
    for (const no of ["0", "-1", "draft", "Hidden", "private"]) expect(parsePublished(no), no).toBe(false);
    expect(() => parseInStock("maybe")).toThrow(/In stock\?/);
    expect(() => parsePublished("later")).toThrow(/Published/);
  });

  it("lists: commas, semicolons, new lines; a WooCommerce path counts as its last part; no repeats", () => {
    expect(splitList("Hair Care > Hair Oil, Skin Care; hair oil\nFace")).toEqual(["Hair Oil", "Skin Care", "Face"]);
    expect(splitList("  ")).toEqual([]);
  });

  it("makes a page address from a name", () => {
    expect(slugify("Aloe Vera Gel — 100g!")).toBe("aloe-vera-gel-100g");
    expect(slugify("  Crème Brûlée  ")).toBe("creme-brulee");
    expect(slugify("!!!")).toBe("");
  });

  it("turns a description into paragraphs, HTML or plain", () => {
    expect(toParagraphs("<p>First &amp; best.</p><p>Second<br>line</p>")).toEqual(["First & best.", "Second", "line"]);
    expect(toParagraphs("One.\r\n\r\nTwo.")).toEqual(["One.", "Two."]);
    expect(toParagraphs("   ")).toEqual([]);
  });

  it("accepts a photo on Cloudinary or in the storefront's folder, and no other website's", () => {
    expect(okPhoto("https://res.cloudinary.com/demo/image/upload/a.jpg")).toBe(true);
    expect(okPhoto("/Hair-Oil.jpg")).toBe(true);
    expect(okPhoto("https://www.bhumiblend.com/wp-content/uploads/a.jpg")).toBe(false);
    expect(okPhoto("//evil.example/a.jpg")).toBe(false);
    expect(okPhoto("http://res.cloudinary.com/a.jpg")).toBe(false);
    expect(okPhoto("/has space.jpg")).toBe(false);
  });
});

describe("Products → Export and Import (the backend)", () => {
  const notifier = fakeNotifier();
  let ctx: Awaited<ReturnType<typeof startTestApp>>;
  let admin: { Authorization: string };
  let categories: { slug: string; name: string }[];
  beforeAll(async () => {
    ctx = await startTestApp({ notifier: notifier.notifier });
    admin = await adminHeader(ctx.api);
    categories = (await Category.find().sort({ position: 1 }).lean()).map((category) => ({ slug: category.slug, name: category.name }));
  });
  afterAll(() => ctx.stop());
  afterEach(async () => {
    await Product.deleteMany({ $or: [{ sku: /^TST-/ }, { name: /^ZZ / }] });
    notifier.calls.length = 0;
  });

  const run = (rows: Record<string, string>[], updateExisting = false) =>
    ctx.api
      .post("/api/admin/products/import")
      .set(admin)
      .send({ updateExisting, rows: rows.map((values, index) => ({ line: index + 2, values })) });
  const one = async (values: Record<string, string>, updateExisting = false) => (await run([values], updateExisting).expect(200)).body.results[0];
  const fresh = { name: "ZZ Test Oil", sku: "TST-1", price: "199", image: "/zz.jpg" };

  describe("export", () => {
    it("needs an admin", async () => {
      expect((await ctx.api.get("/api/admin/products/export")).status).toBe(401);
    });

    it("gives every product, in shop order, without the page content unless asked", async () => {
      const response = await ctx.api.get("/api/admin/products/export").set(admin).expect(200);
      expect(response.body.total).toBe(await Product.countDocuments());
      expect(response.body.items[0]).toMatchObject({ id: expect.any(String), slug: expect.any(String), name: expect.any(String) });
      expect(response.body.items.every((item: { details: unknown }) => item.details === null)).toBe(true);
      const withDetails = await ctx.api.get("/api/admin/products/export?details=1").set(admin).expect(200);
      expect(withDetails.body.items.some((item: { details: unknown }) => item.details !== null)).toBe(true);
    });

    it("can be limited to published or hidden products, and to some categories", async () => {
      await Product.create({ slug: "zz-hidden", name: "ZZ Hidden", price: 5, image: { url: "/zz.jpg" }, isActive: false });
      const hidden = await ctx.api.get("/api/admin/products/export?status=hidden").set(admin).expect(200);
      expect(hidden.body.items.map((item: { name: string }) => item.name)).toContain("ZZ Hidden");
      expect(hidden.body.items.every((item: { isActive: boolean }) => item.isActive === false)).toBe(true);
      const published = await ctx.api.get("/api/admin/products/export?status=active").set(admin).expect(200);
      expect(published.body.items.every((item: { isActive: boolean }) => item.isActive)).toBe(true);

      const slug = categories[0].slug;
      const inCategory = await ctx.api.get(`/api/admin/products/export?category=${slug}`).set(admin).expect(200);
      expect(inCategory.body.total).toBeGreaterThan(0);
      expect(inCategory.body.items.every((item: { categories: { category: string }[] }) => item.categories.some((entry) => entry.category === slug))).toBe(true);
      expect((await ctx.api.get("/api/admin/products/export?category=no-such-category").set(admin)).body.total).toBe(0);
    });

    it("is not mistaken for a product called export", async () => {
      expect((await ctx.api.get("/api/admin/products/export").set(admin)).body).toHaveProperty("items");
    });
  });

  describe("import: adding products", () => {
    it("needs an admin, and between 1 and 100 rows", async () => {
      expect((await ctx.api.post("/api/admin/products/import").send({ rows: [{ line: 2, values: fresh }] })).status).toBe(401);
      expect((await run([])).status).toBe(400);
      expect((await run(Array.from({ length: 101 }, () => ({ name: "x" })))).status).toBe(400);
    });

    it("adds a product from a name, price and photo, making its page address and placing it last", async () => {
      const before = await Product.findOne().sort({ position: -1 }).lean();
      const result = await one(fresh);
      expect(result).toMatchObject({ line: 2, status: "created", name: "ZZ Test Oil", slug: "zz-test-oil" });
      const saved = await Product.findOne({ sku: "TST-1" }).lean();
      expect(saved).toMatchObject({ slug: "zz-test-oil", name: "ZZ Test Oil", price: 199, image: { url: "/zz.jpg" }, isActive: true, inStock: true });
      expect(saved?.position).toBeGreaterThan(before?.position ?? 0);
      expect(notifier.calls.length).toBe(1); // the storefront was told to refresh
    });

    it("gives a second product with the same name its own address", async () => {
      await one({ ...fresh, sku: "TST-1" });
      const second = await one({ ...fresh, sku: "TST-2" });
      expect(second).toMatchObject({ status: "created", slug: "zz-test-oil-2" });
    });

    it("fills in everything the file has: sizes, stock, offer price, rating, categories, home-page rows", async () => {
      const result = await one({
        ...fresh,
        name: "ZZ Full",
        price: "₹1,299.00",
        regularPrice: "1,499",
        weight: "100g",
        stockQuantity: "7",
        isActive: "1",
        rating: "4.5",
        categories: `${categories[0].name}, ${categories[1].slug}`,
        collections: "Best Sellers, new-arrivals",
        hoverImage: "https://res.cloudinary.com/demo/image/upload/hover.jpg",
      });
      expect(result.status).toBe("created");
      const saved = await Product.findOne({ sku: "TST-1" }).lean();
      expect(saved).toMatchObject({ price: 1299, regularPrice: 1499, weight: "100g", stockQuantity: 7, inStock: true, rating: 4.5, hoverImage: { url: "https://res.cloudinary.com/demo/image/upload/hover.jpg" } });
      expect(saved?.categories.map((entry) => entry.category)).toEqual([categories[0].slug, categories[1].slug]);
      expect(saved?.collections.map((entry) => entry.key)).toEqual(["best-sellers", "new-arrivals"]);
    });

    it("puts a new product last on a category page, not first", async () => {
      const slug = categories[0].slug;
      const count = await Product.countDocuments({ "categories.category": slug });
      await one({ ...fresh, categories: slug });
      const saved = await Product.findOne({ sku: "TST-1" }).lean();
      expect(saved?.categories[0].position).toBe(count);
    });

    it("a stock count of 0 means out of stock; a count above 0 means in stock", async () => {
      await one({ ...fresh, stockQuantity: "0" });
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.inStock).toBe(false);
      await Product.deleteMany({ sku: "TST-1" });
      await one({ ...fresh, stockQuantity: "3", inStock: "0" }); // an explicit choice still wins
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.inStock).toBe(false);
    });

    it("reads a description (HTML or plain) as the page's paragraphs, and page content JSON as it is", async () => {
      await one({ ...fresh, description: "<p>First &amp; best.</p><p>Second.</p>" });
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.details).toEqual({ description: ["First & best.", "Second."] });
      await Product.deleteMany({ sku: "TST-1" });
      await one({ ...fresh, details: JSON.stringify({ description: ["A"], faqs: [{ question: "Q?", answer: "A." }] }), description: "Replaced." });
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.details).toEqual({ description: ["Replaced."], faqs: [{ question: "Q?", answer: "A." }] });
    });

    it("an offer price is the Regular price; an empty Price with a Regular price means no offer", async () => {
      await one({ ...fresh, price: "", regularPrice: "250" });
      expect(await Product.findOne({ sku: "TST-1" }).lean()).toMatchObject({ price: 250 });
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.regularPrice).toBeUndefined();
      await Product.deleteMany({ sku: "TST-1" });
      await one({ ...fresh, price: "250", regularPrice: "250" }); // the same: not an offer
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.regularPrice).toBeUndefined();
    });

    it("splits an Images column into the photo and the hover photo", async () => {
      const { image: _photo, ...noPhoto } = fresh;
      await one({ ...noPhoto, images: "/one.jpg, /two.jpg, /three.jpg" });
      expect(await Product.findOne({ sku: "TST-1" }).lean()).toMatchObject({ image: { url: "/one.jpg" }, hoverImage: { url: "/two.jpg" } });
    });
  });

  describe("import: rows that can't be used", () => {
    it("says what a new product is missing", async () => {
      expect((await one({ ...fresh, name: "" })).message).toMatch(/name is needed/);
      expect((await one({ ...fresh, price: "" })).message).toMatch(/price is needed/);
      const { image: _photo, ...noPhoto } = fresh;
      expect((await one(noPhoto)).message).toMatch(/photo is needed/);
      expect(await Product.countDocuments({ sku: /^TST-/ })).toBe(0);
    });

    it("turns away a photo from another website, which would break the shop's pages, and says how to fix it", async () => {
      const result = await one({ ...fresh, image: "https://www.bhumiblend.com/wp-content/uploads/a.jpg" });
      expect(result.status).toBe("failed");
      expect(result.message).toMatch(/can’t be used.*res\.cloudinary\.com/);
      expect(await Product.countDocuments({ sku: "TST-1" })).toBe(0);
    });

    it("explains a bad number, a bad yes/no, bad JSON and a price below the offer", async () => {
      expect((await one({ ...fresh, price: "cheap" })).message).toMatch(/Price “cheap” is not a number/);
      expect((await one({ ...fresh, isActive: "later" })).message).toMatch(/Published/);
      expect((await one({ ...fresh, stockQuantity: "2.5" })).message).toMatch(/whole number/);
      expect((await one({ ...fresh, details: "{nope" })).message).toMatch(/isn’t valid JSON/);
      expect((await one({ ...fresh, details: "[1,2]" })).message).toMatch(/must be an object/);
      expect((await one({ ...fresh, price: "300", regularPrice: "200" })).message).toMatch(/original price can't be lower/);
      expect((await one({ ...fresh, rating: "9" })).message).toMatch(/rating/i);
      expect(await Product.countDocuments({ sku: /^TST-/ })).toBe(0);
    });

    it("leaves out a category that doesn't exist, with a note, and still adds the product", async () => {
      const result = await one({ ...fresh, categories: `${categories[0].name}, Moon Dust` });
      expect(result.status).toBe("created");
      expect(result.warnings).toEqual(["Category “Moon Dust” doesn’t exist in the shop, so it was left out."]);
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.categories.map((entry) => entry.category)).toEqual([categories[0].slug]);
    });

    it("one bad row does not stop the others, and each answer carries its row number", async () => {
      const response = await run([fresh, { ...fresh, sku: "TST-2", name: "ZZ Bad", price: "x" }, { ...fresh, sku: "TST-3", name: "ZZ Third" }]).expect(200);
      expect(response.body.results.map((result: { line: number; status: string }) => [result.line, result.status])).toEqual([[2, "created"], [3, "failed"], [4, "created"]]);
      expect(response.body.summary).toEqual({ created: 2, updated: 0, skipped: 0, failed: 1 });
    });

    it("doesn't tell the storefront to refresh when nothing changed", async () => {
      await one({ ...fresh, price: "x" });
      expect(notifier.calls.length).toBe(0);
    });
  });

  describe("import: products already in the shop", () => {
    it("skips a row that matches an existing product by SKU, slug or ID unless asked to update", async () => {
      await one(fresh);
      const saved = await Product.findOne({ sku: "TST-1" }).lean();
      const bySku = await one({ ...fresh, price: "999" });
      expect(bySku).toMatchObject({ status: "skipped", slug: "zz-test-oil" });
      expect(bySku.message).toMatch(/matched by SKU/);
      expect((await one({ name: "ZZ Other", slug: "zz-test-oil", price: "5", image: "/zz.jpg" })).message).toMatch(/matched by slug/);
      expect((await one({ name: "ZZ Other", id: String(saved?._id), price: "5", image: "/zz.jpg" })).message).toMatch(/matched by ID/);
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.price).toBe(199); // untouched
    });

    it("updates the fields in the file, and only those, when asked to", async () => {
      await one({ ...fresh, weight: "100g", categories: categories[0].name, regularPrice: "250" });
      const result = await one({ sku: "TST-1", price: "179", stockQuantity: "4" }, true);
      expect(result).toMatchObject({ status: "updated", slug: "zz-test-oil" });
      expect(await Product.findOne({ sku: "TST-1" }).lean()).toMatchObject({ price: 179, regularPrice: 250, stockQuantity: 4, inStock: true, weight: "100g", name: "ZZ Test Oil" });
    });

    it("leaves a field alone when its cell is empty", async () => {
      await one({ ...fresh, weight: "100g" });
      await one({ sku: "TST-1", price: "150", weight: "", name: "" }, true);
      expect(await Product.findOne({ sku: "TST-1" }).lean()).toMatchObject({ price: 150, weight: "100g", name: "ZZ Test Oil" });
    });

    it("finds the product by ID or slug too, and can rename it", async () => {
      await one(fresh);
      const saved = await Product.findOne({ sku: "TST-1" }).lean();
      expect((await one({ id: String(saved?._id), name: "ZZ Renamed" }, true)).status).toBe("updated");
      expect((await one({ slug: "zz-test-oil", price: "120" }, true)).status).toBe("updated");
      expect(await Product.findOne({ sku: "TST-1" }).lean()).toMatchObject({ name: "ZZ Renamed", price: 120 });
    });

    it("skips a row with no matching product, since it only updates", async () => {
      const result = await one({ sku: "TST-NOPE", price: "10" }, true);
      expect(result).toMatchObject({ status: "skipped" });
      expect(result.message).toMatch(/nothing to update/);
      expect(await Product.countDocuments({ sku: "TST-NOPE" })).toBe(0);
    });

    it("skips a row with nothing to change", async () => {
      await one(fresh);
      const result = await one({ sku: "TST-1", price: "" }, true);
      expect(result).toMatchObject({ status: "skipped", message: "Nothing to change in this row." });
    });

    it("a WooCommerce-style row with no sale price sets the price to the regular price and ends an offer", async () => {
      await one({ ...fresh, price: "150", regularPrice: "200" });
      await one({ sku: "TST-1", price: "", regularPrice: "220" }, true);
      const saved = await Product.findOne({ sku: "TST-1" }).lean();
      expect(saved?.price).toBe(220);
      expect(saved?.regularPrice).toBeUndefined();
    });

    it("only a Regular price column (no Price column) changes just the original price", async () => {
      await one({ ...fresh, price: "150" });
      await one({ sku: "TST-1", regularPrice: "200" }, true);
      expect(await Product.findOne({ sku: "TST-1" }).lean()).toMatchObject({ price: 150, regularPrice: 200 });
      expect((await one({ sku: "TST-1", regularPrice: "100" }, true)).message).toMatch(/original price can't be lower/);
    });

    it("keeps a product's place on a category page when the category is listed again, and adds new ones", async () => {
      await one({ ...fresh, categories: categories[0].name });
      const placed = (await Product.findOne({ sku: "TST-1" }).lean())?.categories[0].position;
      await Product.updateOne({ sku: "TST-1" }, { "categories.0.position": 99 });
      await one({ sku: "TST-1", categories: `${categories[0].name}, ${categories[1].name}` }, true);
      const categoriesNow = (await Product.findOne({ sku: "TST-1" }).lean())?.categories ?? [];
      expect(categoriesNow.map((entry) => entry.category)).toEqual([categories[0].slug, categories[1].slug]);
      expect(categoriesNow[0].position).toBe(99);
      expect(placed).not.toBe(99);
    });

    it("never wipes the categories when every one named in the file is unknown", async () => {
      await one({ ...fresh, categories: categories[0].name });
      const result = await one({ sku: "TST-1", categories: "Moon Dust", price: "180" }, true);
      expect(result.status).toBe("updated");
      expect(result.warnings?.[0]).toMatch(/Moon Dust/);
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.categories.map((entry) => entry.category)).toEqual([categories[0].slug]);
    });

    it("a description changes only the description, keeping the rest of the page content", async () => {
      await one({ ...fresh, details: JSON.stringify({ description: ["Old."], faqs: [{ question: "Q?", answer: "A." }], tagline: "Keep me" }) });
      await one({ sku: "TST-1", description: "New text." }, true);
      expect((await Product.findOne({ sku: "TST-1" }).lean())?.details).toEqual({ description: ["New text."], faqs: [{ question: "Q?", answer: "A." }], tagline: "Keep me" });
    });

    it("won't give a product the address of another one", async () => {
      await one(fresh);
      await one({ ...fresh, sku: "TST-2", name: "ZZ Second" });
      const result = await one({ sku: "TST-2", slug: "zz-test-oil" }, true); // found by SKU, then it would take TST-1's address
      expect(result).toMatchObject({ status: "failed" });
      expect(result.message).toMatch(/already used by another product/);
      expect((await Product.findOne({ sku: "TST-2" }).lean())?.slug).toBe("zz-second");
    });
  });
});
