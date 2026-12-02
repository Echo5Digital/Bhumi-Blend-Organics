import { z } from "zod";
import { HttpError } from "./httpError.js";
import { slugSchema } from "./validation.js";

// What a product may contain, shared by the admin's Add New / Edit screens (routes/admin/products.ts) and the CSV
// importer (services/productImport.ts), so a product from a file is held to the same rules as one typed in.

export const image = z.object({
  url: z.string().trim().min(1).max(600),
  publicId: z.string().trim().max(300).optional(),
});

export const position = z.number().int().min(0).default(0);
export const categoryPlacement = z.object({ category: slugSchema, position });
export const collectionPlacement = z.object({ key: slugSchema, position });

export const productBase = z.object({
  slug: slugSchema,
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().max(60),
  price: z.number().min(0).max(1_000_000),
  regularPrice: z.number().min(0).max(1_000_000),
  image,
  hoverImage: image,
  rating: z.number().min(0).max(5),
  weight: z.string().trim().max(40),
  categories: z.array(categoryPlacement).max(20),
  collections: z.array(collectionPlacement).max(20),
  position: z.number().int().min(0),
  inStock: z.boolean(),
  /** How many are left. Leave it out (or send null) to not count stock. */
  stockQuantity: z.number().int().min(0).max(1_000_000),
  isActive: z.boolean(),
  // The product page content; its shape is owned by the storefront (productDetails.ts).
  details: z.record(z.string(), z.unknown()),
});

/** Creating: name, slug, price and main photo are needed; the rest is optional. */
export const createSchema = productBase.partial().required({ slug: true, name: true, price: true, image: true });

/** Updating: any field; `null` clears an optional one. */
export const nullable = <T extends z.ZodType>(schema: T) => schema.nullable();
export const updateSchema = z
  .object({
    ...productBase.partial().shape,
    sku: nullable(productBase.shape.sku).optional(),
    regularPrice: nullable(productBase.shape.regularPrice).optional(),
    hoverImage: nullable(productBase.shape.hoverImage).optional(),
    rating: nullable(productBase.shape.rating).optional(),
    weight: nullable(productBase.shape.weight).optional(),
    stockQuantity: nullable(productBase.shape.stockQuantity).optional(),
    details: nullable(productBase.shape.details).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, "Send at least one field to change.");

/** A product with a stock count is in stock while the count is above zero; the count wins over the on/off switch. */
export function withStockRules<T extends { stockQuantity?: number | null; inStock?: boolean }>(data: T): T {
  if (typeof data.stockQuantity === "number" && data.inStock === undefined) {
    return { ...data, inStock: data.stockQuantity > 0 };
  }
  return data;
}

export function checkPrices(price: number | undefined, regularPrice: number | null | undefined) {
  if (price !== undefined && regularPrice != null && regularPrice < price) {
    throw HttpError.badRequest("The original price can't be lower than the selling price.", [{ path: "regularPrice", message: "Must be at least the price." }], "VALIDATION_ERROR");
  }
}

