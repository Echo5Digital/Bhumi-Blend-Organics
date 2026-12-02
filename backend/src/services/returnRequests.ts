import { z } from "zod";
import { emailSchema } from "../lib/validation.js";

// The pieces of "Return" (My Account → Orders) that don't belong to a route: who can ask, what the form may
// contain and which attached files are accepted.

export const MAX_RETURN_FILE = 8 * 1024 * 1024; // a phone photo of a receipt is often 3 to 6 MB

/** A return can be asked for once the order has been delivered, and not when its money already went back. */
export const canRequestReturn = (order: { fulfilmentStatus?: string | null; paymentStatus?: string | null }) =>
  order.fulfilmentStatus === "delivered" && order.paymentStatus !== "refunded";

/** The text fields of the form (the file arrives separately). */
export const returnBody = z.object({
  name: z.string().trim().min(1, "Please enter your name.").max(80, "That name is too long."),
  email: emailSchema,
  // Optional: the order is already known from the address the form was sent to.
  orderReference: z
    .string()
    .trim()
    .max(120, "That reference is too long.")
    .optional()
    .transform((value) => value ?? ""),
  message: z.string().trim().min(5, "Please tell us why you'd like to return this order.").max(2000, "Please keep the message under 2000 characters."),
});

/**
 * What an attached file really is, from its first bytes (the name and type the browser sends can say anything).
 * Only a PDF or a JPG, PNG or WebP photo is accepted; null for anything else.
 */
export function sniffFile(bytes: Buffer): { contentType: string; extension: string } | null {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") return { contentType: "application/pdf", extension: "pdf" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { contentType: "image/png", extension: "png" };
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return { contentType: "image/webp", extension: "webp" };
  return null;
}

/** The file's name as the shopper had it, made safe to show: no folders, no odd characters, not too long. */
export function cleanFilename(name: string | undefined, extension: string): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const safe = base.replace(/[\u0000-\u001f\u007f<>"|?*]/g, "").trim().slice(0, 100);
  return safe || `receipt.${extension}`;
}
