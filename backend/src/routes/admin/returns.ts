import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { HttpError } from "../../lib/httpError.js";
import { escapeRegex, paginationSchema, parse } from "../../lib/validation.js";
import { ReturnRequest } from "../../models/ReturnRequest.js";

// The admin's "Returns" screen: what shoppers sent with the "Return" button on a delivered order in My Account.
// An inbox: each request is "new" until the admin marks it as handled, and can be deleted. A receipt the shopper
// attached is opened here ("View file"); it is never at a public address. (Nothing here changes an order.)

const listQuery = paginationSchema.extend({
  status: z.enum(["all", "new", "handled"]).default("all"),
  search: z.string().trim().max(80).optional(),
});
const handledBody = z.object({ isHandled: z.boolean() });
const objectId = z.string().refine((id) => mongoose.isValidObjectId(id), "Not a valid return request id.");
const seenBody = z.object({ ids: z.array(objectId).min(1).max(100) });
const bulkBody = z.object({ ids: z.array(objectId).min(1).max(100), action: z.enum(["handled", "unhandled", "delete"]) });

type ReturnView = {
  _id: unknown;
  order: number;
  name: string;
  email: string;
  orderReference?: string | null;
  message: string;
  attachment?: { filename?: string | null; contentType?: string | null; size?: number | null } | null;
  isHandled: boolean;
  /** Requests saved before "seen" existed have none: they count as unseen, which is how they were. */
  isSeen?: boolean | null;
  createdAt?: Date;
};

const view = (item: ReturnView) => ({
  id: String(item._id),
  order: item.order,
  name: item.name,
  email: item.email,
  orderReference: item.orderReference ?? "",
  message: item.message,
  attachment: item.attachment?.filename ? { filename: item.attachment.filename, contentType: item.attachment.contentType ?? "", size: item.attachment.size ?? 0 } : null,
  isHandled: item.isHandled,
  isSeen: item.isSeen === true,
  createdAt: item.createdAt,
});

const notFound = () => HttpError.notFound("Return request not found.", "RETURN_NOT_FOUND");

export function adminReturnRoutes(): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    const query = parse(listQuery, req.query);

    const match: Record<string, unknown> = {};
    if (query.status !== "all") match.isHandled = query.status === "handled";
    if (query.search) {
      const pattern = { $regex: escapeRegex(query.search), $options: "i" };
      const or: Record<string, unknown>[] = [{ name: pattern }, { email: pattern }, { orderReference: pattern }, { message: pattern }];
      if (/^#?\d+$/.test(query.search)) or.push({ order: Number(query.search.replace("#", "")) });
      match.$or = or;
    }

    const [items, total, waiting, all, unseen] = await Promise.all([
      ReturnRequest.find(match)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      ReturnRequest.countDocuments(match),
      ReturnRequest.countDocuments({ isHandled: false }),
      ReturnRequest.countDocuments(),
      ReturnRequest.countDocuments({ isSeen: { $ne: true } }),
    ]);

    res.json({
      items: items.map(view),
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.max(1, Math.ceil(total / query.limit)),
      // `unseen` is what the red bell in the admin's top bar shows; `new` / `handled` are the tabs.
      counts: { all, new: waiting, handled: all - waiting, unseen },
    });
  });

  // The receipt or invoice the shopper attached.
  router.get("/:id/file", async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw notFound();
    const found = await ReturnRequest.findById(req.params.id).select("+attachment.data").lean();
    const file = found?.attachment;
    if (!found || !file?.data || !file.contentType) throw HttpError.notFound("There is no file on this return request.", "FILE_NOT_FOUND");
    const extension = file.contentType === "application/pdf" ? "pdf" : file.contentType.split("/")[1] === "jpeg" ? "jpg" : (file.contentType.split("/")[1] ?? "bin");
    const bytes = Buffer.from(file.data.buffer, file.data.byteOffset, file.data.length);
    res.set({
      "Content-Type": file.contentType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `inline; filename="return-${found.order}.${extension}"`,
      "Cache-Control": "private, no-store",
    });
    res.end(bytes);
  });

  router.patch("/:id", async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw notFound();
    const { isHandled } = parse(handledBody, req.body);
    // Handling a request means it has been looked at.
    const updated = await ReturnRequest.findByIdAndUpdate(req.params.id, { isHandled, ...(isHandled && { isSeen: true }) }, { returnDocument: "after" }).lean();
    if (!updated) throw notFound();
    res.json({ item: view(updated) });
  });

  router.delete("/:id", async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw notFound();
    const deleted = await ReturnRequest.findByIdAndDelete(req.params.id);
    if (!deleted) throw notFound();
    res.status(204).end();
  });

  // The Returns screen reports the requests it has just shown, so the red bell goes away once they have been looked at.
  router.post("/seen", async (req, res) => {
    const { ids } = parse(seenBody, req.body);
    const result = await ReturnRequest.updateMany({ _id: { $in: ids }, isSeen: { $ne: true } }, { isSeen: true });
    res.json({ updated: result.modifiedCount });
  });

  // Mark several as handled / as new, or delete them.
  router.post("/bulk", async (req, res) => {
    const { ids, action } = parse(bulkBody, req.body);
    const updated =
      action === "delete"
        ? (await ReturnRequest.deleteMany({ _id: { $in: ids } })).deletedCount
        : (await ReturnRequest.updateMany({ _id: { $in: ids } }, { isHandled: action === "handled", ...(action === "handled" && { isSeen: true }) })).matchedCount;
    res.json({ updated });
  });

  return router;
}
