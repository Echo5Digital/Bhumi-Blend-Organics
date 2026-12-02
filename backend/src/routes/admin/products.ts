import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { HttpError } from "../../lib/httpError.js";
import { adminProduct, type ProductDoc } from "../../lib/serialize.js";
import { toUpdate } from "../../lib/updates.js";
import { checkPrices, createSchema, updateSchema, withStockRules } from "../../lib/productSchemas.js";
import { escapeRegex, paginationSchema, parse, slugSchema } from "../../lib/validation.js";
import { Product } from "../../models/Product.js";
import { getSettings } from "../../models/Setting.js";
import { importProducts } from "../../services/productImport.js";
import type { StorefrontNotifier } from "../../services/storefront.js";

const listQuery = paginationSchema.extend({
  search: z.string().trim().max(80).optional(),
  status: z.enum(["all", "active", "hidden"]).default("all"),
  category: slugSchema.optional(),
  /** Stock filter: counted-and-low uses Settings → low-stock threshold. */
  stock: z.enum(["all", "instock", "outofstock", "low"]).default("all"),
  sort: z.enum(["position", "name", "price", "stock", "date"]).default("position"),
  dir: z.enum(["asc", "desc"]).default("asc"),
});

// Products → Export: every product that fits, whole (the screen picks the columns and writes the CSV file).
const exportQuery = z.object({
  status: z.enum(["all", "active", "hidden"]).default("all"),
  /** Category slugs, comma separated; none = every category. */
  category: z.string().trim().max(1000).optional(),
  /** "1" adds the product page content (the "custom meta"), which is the bulky part. */
  details: z.enum(["0", "1"]).default("0"),
});

// Products → Import: rows already matched to product fields on the screen, sent a few at a time.
const importBody = z.object({
  updateExisting: z.boolean().default(false),
  rows: z
    .array(z.object({ line: z.number().int().min(1), values: z.record(z.string(), z.string().max(200_000)) }))
    .min(1)
    .max(100),
});

/** Accepts either the database id or the slug in the URL. */
const lookup = (idOrSlug: string) => (mongoose.isValidObjectId(idOrSlug) ? { _id: idOrSlug } : { slug: idOrSlug });

export function adminProductRoutes(notifier: StorefrontNotifier): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    const query = parse(listQuery, req.query);
    const filter: Record<string, unknown> = {};
    if (query.status !== "all") filter.isActive = query.status === "active";
    if (query.category) filter["categories.category"] = query.category;
    if (query.stock === "instock") filter.inStock = true;
    if (query.stock === "outofstock") filter.$and = [{ $or: [{ inStock: false }, { stockQuantity: 0 }] }];
    if (query.stock === "low") {
      const { lowStockThreshold } = await getSettings();
      filter.stockQuantity = { $gt: 0, $lte: lowStockThreshold };
    }
    if (query.search) {
      const pattern = { $regex: escapeRegex(query.search), $options: "i" };
      filter.$or = [{ name: pattern }, { slug: pattern }, { sku: pattern }];
    }
    const direction = query.dir === "desc" ? -1 : 1;
    const sort: Record<string, 1 | -1> =
      query.sort === "name"
        ? { name: direction }
        : query.sort === "price"
          ? { price: direction, name: 1 }
          : query.sort === "stock"
            ? { stockQuantity: direction, name: 1 }
            : query.sort === "date"
              ? { createdAt: direction }
              : { position: direction, name: 1 };
    const [items, total, all, published] = await Promise.all([
      Product.find(filter)
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Product.countDocuments(filter),
      Product.estimatedDocumentCount(),
      Product.countDocuments({ isActive: true }),
    ]);
    res.json({
      items: (items as ProductDoc[]).map(adminProduct),
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.max(1, Math.ceil(total / query.limit)),
      // The numbers on the "All (25) | Published (24) | Hidden (1)" links ignore the other filters.
      counts: { all, active: published, hidden: all - published },
    });
  });

  // (before "/:idOrSlug", or "export" would be taken for a product's slug)
  router.get("/export", async (req, res) => {
    const query = parse(exportQuery, req.query);
    const filter: Record<string, unknown> = {};
    if (query.status !== "all") filter.isActive = query.status === "active";
    const categories = (query.category ?? "").split(",").map((slug) => slug.trim()).filter(Boolean);
    if (categories.length > 0) filter["categories.category"] = { $in: categories };
    const items = (await Product.find(filter)
      .select(query.details === "1" ? "" : "-details")
      .sort({ position: 1, name: 1 })
      .lean()) as ProductDoc[];
    res.json({ items: items.map(adminProduct), total: items.length });
  });

  router.post("/import", async (req, res) => {
    const { rows, updateExisting } = parse(importBody, req.body);
    const results = await importProducts(rows, updateExisting);
    const count = (status: string) => results.filter((result) => result.status === status).length;
    if (count("created") + count("updated") > 0) notifier.revalidate(["catalog"]);
    res.json({ results, summary: { created: count("created"), updated: count("updated"), skipped: count("skipped"), failed: count("failed") } });
  });

  router.get("/:idOrSlug", async (req, res) => {
    const product = (await Product.findOne(lookup(req.params.idOrSlug)).lean()) as ProductDoc | null;
    if (!product) throw HttpError.notFound("Product not found.", "PRODUCT_NOT_FOUND");
    res.json({ product: adminProduct(product) });
  });

  router.post("/", async (req, res) => {
    const data = parse(createSchema, req.body);
    checkPrices(data.price, data.regularPrice);
    const product = await Product.create(withStockRules(data));
    notifier.revalidate(["catalog"]);
    res.status(201).json({ product: adminProduct(product.toObject() as ProductDoc) });
  });

  router.patch("/:idOrSlug", async (req, res) => {
    const data = parse(updateSchema, req.body);
    const current = (await Product.findOne(lookup(req.params.idOrSlug)).lean()) as ProductDoc | null;
    if (!current) throw HttpError.notFound("Product not found.", "PRODUCT_NOT_FOUND");
    // Check the offer price against the price that will be in effect after this change.
    checkPrices(data.price ?? current.price, data.regularPrice === undefined ? current.regularPrice : data.regularPrice);

    const updated = (await Product.findByIdAndUpdate(current._id, toUpdate(withStockRules(data)), {
      returnDocument: "after",
      runValidators: true,
    }).lean()) as ProductDoc;
    notifier.revalidate(["catalog"]);
    res.json({ product: adminProduct(updated) });
  });

  router.delete("/:idOrSlug", async (req, res) => {
    const deleted = await Product.findOneAndDelete(lookup(req.params.idOrSlug));
    if (!deleted) throw HttpError.notFound("Product not found.", "PRODUCT_NOT_FOUND");
    notifier.revalidate(["catalog"]);
    res.status(204).end();
  });

  return router;
}
