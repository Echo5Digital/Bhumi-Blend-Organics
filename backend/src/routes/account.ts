import bcrypt from "bcryptjs";
import { Router, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { HttpError } from "../lib/httpError.js";
import { publicCustomer, publicOrder, type CustomerDoc, type OrderDoc } from "../lib/serialize.js";
import { addressSchema, emailSchema, paginationSchema, parse } from "../lib/validation.js";
import { requireCustomer, signCustomerToken } from "../middleware/auth.js";
import { createLimiter } from "../middleware/rateLimit.js";
import { Customer } from "../models/Customer.js";
import { Order } from "../models/Order.js";
import { ReturnRequest } from "../models/ReturnRequest.js";
import { getSettings } from "../models/Setting.js";
import { canDownloadInvoice, invoiceModel, renderInvoice } from "../services/invoice.js";
import { MAX_ADDRESSES } from "../services/addressBook.js";
import type { Mailer } from "../services/mailer.js";
import { toEmailOrder } from "../services/orderNotifications.js";
import { checkoutParams, hashToken, newAccessToken } from "../services/orders.js";
import { MAX_RETURN_FILE, canRequestReturn, cleanFilename, returnBody, sniffFile } from "../services/returnRequests.js";
import type { PaymentGateway } from "../services/payments.js";
import { finishPasswordReset, startPasswordReset } from "../services/passwordReset.js";
import { OTP_LENGTH, resendCode, startRegistration, verifyCode } from "../services/registration.js";
import { silentResetPasswordNotifier, type ResetPasswordNotifier } from "../services/resetPasswordEmail.js";
import { silentWelcomeNotifier, type WelcomeNotifier } from "../services/welcomeEmail.js";

// Shopper accounts: register (with an emailed one-time code), log in, edit
// details, keep an address book, see past orders. An account is needed to buy:
// checkout (POST /api/orders) requires a login and the order joins that account.
//
// Orders without an account (only possible for any imported from the old shop) are
// NOT matched to an account by email, even though the email is verified.

const name = (label: string) => z.string().trim().min(1, `Please enter your ${label}.`).max(60);
// 72 is bcrypt's limit: anything longer is silently ignored by the hash.
const password = z.string().min(8, "Use at least 8 characters.").max(72, "Use 72 characters at most.");

const registerSchema = z.object({
  firstName: name("first name"),
  lastName: name("last name"),
  email: emailSchema,
  password,
});

const codeSchema = z.string().trim().regex(new RegExp("^\\d{" + OTP_LENGTH + "}$"), "Enter the " + OTP_LENGTH + "-digit code.");
const verifySchema = z.object({ email: emailSchema, code: codeSchema });
const resendSchema = z.object({ email: emailSchema });

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().min(1).max(200),
});

// (trimmed first: a phone keyboard likes to add a space after an address)
const forgotSchema = z.object({ email: z.string().trim().pipe(emailSchema) });
const resetSchema = z.object({ token: z.string().trim().min(20, "This reset link is incomplete.").max(200), password });

const updateSchema = z
  .object({
    firstName: name("first name"),
    lastName: name("last name"),
    email: emailSchema,
    currentPassword: z.string().max(200),
    newPassword: password,
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, "Send at least one field to change.");

// The receipt on a return request is held in memory (8 MB at most) and saved with the request.
const receiptUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_RETURN_FILE, files: 1 } });
const takeReceipt: RequestHandler = (req, res, next) =>
  receiptUpload.single("file")(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      const message = `That file is too large (${MAX_RETURN_FILE / 1024 / 1024} MB at most).`;
      return next(new HttpError(413, "FILE_TOO_LARGE", message, [{ path: "file", message }]));
    }
    next(error);
  });

/** Where an address (by the id the page was given) sits in the shopper's list; 404 if they have no such address. */
function addressIndex(customer: { addressBook: { _id: unknown }[] }, id: string) {
  const index = customer.addressBook.findIndex((address) => String(address._id) === id);
  if (index === -1) throw HttpError.notFound("That address was not found.", "ADDRESS_NOT_FOUND");
  return index;
}

// A real-looking hash to compare against when the email is unknown, so "no such
// account" and "wrong password" take the same time and can't be told apart.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const emailTaken = () =>
  HttpError.conflict("An account with this email already exists. Please log in instead.", "EMAIL_TAKEN");
const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000;

/** How long a new shopper's login may wait for their welcome email to be handed to the mail server. */
const WELCOME_WAIT_MS = 3000;

/** Waits for `work` but no longer than `ms`; if it is slower it just carries on in the background. */
async function waitUpTo(work: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

export function accountRoutes({
  env,
  mailer,
  gateway,
  onRegistered = silentWelcomeNotifier,
  onPasswordReset = silentResetPasswordNotifier,
}: {
  env: Env;
  mailer: Mailer;
  /** For "Pay now" on an order that is still waiting for its payment. */
  gateway: PaymentGateway;
  onRegistered?: WelcomeNotifier;
  /** Emails a shopper the link for choosing a new password. */
  onPasswordReset?: ResetPasswordNotifier;
}): Router {
  const router = Router();
  const registerLimiter = createLimiter(env, { windowMinutes: 60, max: 10, message: "Too many sign-ups from this connection. Please try again later." });
  const verifyLimiter = createLimiter(env, { windowMinutes: 15, max: 20, message: "Too many attempts. Please wait a few minutes." });
  const resendLimiter = createLimiter(env, { windowMinutes: 60, max: 10, message: "Too many codes requested from this connection. Please try again later." });
  const loginLimiter = createLimiter(env, { windowMinutes: 15, max: 10, message: "Too many login attempts. Please wait a few minutes." });
  const needLogin = requireCustomer(env);

  // Step 1: check the details and email a 6-digit code. No account exists yet.
  router.post("/register", registerLimiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    const sent = await startRegistration(input, { env, mailer });
    res.status(202).json({ status: "verification_sent", ...sent });
  });

  // Step 2: the right code creates the account and logs the shopper in.
  router.post("/register/verify", verifyLimiter, async (req, res) => {
    const { email, code } = parse(verifySchema, req.body);
    const customer = await verifyCode(email, code, { env });
    // The account exists now: send the welcome email. It never throws, and a slow mail server can't hold the login up.
    await waitUpTo(onRegistered({ email: customer.email, firstName: customer.firstName, lastName: customer.lastName }), WELCOME_WAIT_MS);
    res.status(201).json({
      token: signCustomerToken(env, String(customer._id)),
      customer: publicCustomer(customer.toObject() as unknown as CustomerDoc),
    });
  });

  // A fresh code for a sign-up that is waiting (30 seconds apart, five at most).
  router.post("/register/resend", resendLimiter, async (req, res) => {
    const { email } = parse(resendSchema, req.body);
    const sent = await resendCode(email, { env, mailer });
    res.json({ status: "verification_sent", ...sent });
  });

  router.post("/login", loginLimiter, async (req, res) => {
    const { email, password: attempt } = parse(loginSchema, req.body);
    const customer = await Customer.findOne({ email }).select("+passwordHash");
    const ok = await bcrypt.compare(attempt, customer?.passwordHash ?? DUMMY_HASH);
    if (!customer || !customer.isActive || !ok) {
      throw HttpError.unauthorized("Wrong email or password.", "INVALID_CREDENTIALS");
    }
    customer.lastLoginAt = new Date();
    await customer.save();
    res.json({
      token: signCustomerToken(env, String(customer._id)),
      customer: publicCustomer(customer.toObject() as unknown as CustomerDoc),
    });
  });

  // "Forgot your password?": the shopper types their email and, if an account has it, gets a link by email.
  // The answer is the same whether or not it does (and whether or not a link was sent), so this can't be used
  // to find out who has an account. The link's address comes from our own settings, never from the request.
  const forgotLimiter = createLimiter(env, { windowMinutes: 15, max: 10, message: "Too many requests. Please try again in a few minutes." });
  const resetLimiter = createLimiter(env, { windowMinutes: 15, max: 20, message: "Too many attempts. Please wait a few minutes." });
  const shopAddress = (env.STOREFRONT_URL ?? env.CLIENT_ORIGINS[0] ?? "http://localhost:3000").replace(/\/+$/, "");

  router.post("/forgot-password", forgotLimiter, async (req, res) => {
    const { email } = parse(forgotSchema, req.body);
    // Like sign-up: a live site that can't email says so, rather than pretending a link is on its way.
    if (!mailer.configured && env.NODE_ENV === "production") {
      throw HttpError.unavailable("Email is not set up yet, so we can't send reset links.", "EMAIL_NOT_CONFIGURED");
    }
    const started = await startPasswordReset(email);
    if (started) {
      const link = `${shopAddress}/my-account/reset-password?token=${encodeURIComponent(started.token)}`;
      const { customer } = started;
      // Sent after the answer, so how long this takes can't give away whether the address has an account.
      void onPasswordReset({ email: customer.email, firstName: customer.firstName, lastName: customer.lastName }, link).catch((error: unknown) =>
        console.error("Password-reset email failed:", error instanceof Error ? error.message : error),
      );
    }
    res.json({ status: "reset_link_sent_if_account_exists", delivery: mailer.configured ? "email" : "console" });
  });

  // The link's page asks for a new password and sends it here with the token from the link.
  router.post("/reset-password", resetLimiter, async (req, res) => {
    const { token, password: newPassword } = parse(resetSchema, req.body);
    await finishPasswordReset(token, newPassword);
    res.json({ status: "password_changed" });
  });

  // Everything below needs a logged-in shopper.

  const load = async (id: string) => {
    const customer = await Customer.findById(id);
    if (!customer) throw HttpError.unauthorized("Your session has expired. Please log in again.", "TOKEN_INVALID");
    return customer;
  };
  const view = (customer: { toObject(): unknown }) => ({ customer: publicCustomer(customer.toObject() as CustomerDoc) });

  router.get("/me", needLogin, async (_req, res) => {
    res.json(view(await load(res.locals.customerId)));
  });

  // Changing the email or the password needs the current password, so a borrowed
  // phone or an open browser can't be used to take the account over.
  router.patch("/me", needLogin, async (req, res) => {
    const data = parse(updateSchema, req.body);
    const customer = await Customer.findById(res.locals.customerId).select("+passwordHash");
    if (!customer) throw HttpError.unauthorized("Your session has expired. Please log in again.", "TOKEN_INVALID");

    const changingEmail = data.email !== undefined && data.email !== customer.email;
    if (changingEmail || data.newPassword !== undefined) {
      const ok = data.currentPassword ? await bcrypt.compare(data.currentPassword, customer.passwordHash) : false;
      if (!ok) {
        throw HttpError.badRequest(
          "Your current password is incorrect.",
          [{ path: "currentPassword", message: "Your current password is incorrect." }],
          "INVALID_CURRENT_PASSWORD",
        );
      }
    }

    if (data.firstName !== undefined) customer.firstName = data.firstName;
    if (data.lastName !== undefined) customer.lastName = data.lastName;
    if (changingEmail) customer.email = data.email!;
    if (data.newPassword !== undefined) customer.passwordHash = await bcrypt.hash(data.newPassword, 12);
    try {
      await customer.save();
    } catch (error) {
      if (isDuplicateKey(error)) throw emailTaken();
      throw error;
    }
    res.json(view(customer));
  });

  // My Account → Address: the shopper's saved addresses, a plain list (no shipping / billing types). Every call
  // answers with the whole customer, so the page can swap in the new list.
  router.post("/addresses", needLogin, async (req, res) => {
    const address = parse(addressSchema, req.body);
    const customer = await load(res.locals.customerId);
    if (customer.addressBook.length >= MAX_ADDRESSES) {
      throw HttpError.badRequest(`You can save up to ${MAX_ADDRESSES} addresses. Delete one to add another.`, undefined, "TOO_MANY_ADDRESSES");
    }
    customer.addressBook.push(address);
    await customer.save();
    res.status(201).json(view(customer));
  });

  router.put("/addresses/:id", needLogin, async (req, res) => {
    const address = parse(addressSchema, req.body);
    const customer = await load(res.locals.customerId);
    // The whole address is replaced, keeping its id: an "apartment" line that was emptied must really go.
    customer.addressBook[addressIndex(customer, String(req.params.id))].set({ ...address, line2: address.line2 });
    await customer.save();
    res.json(view(customer));
  });

  router.delete("/addresses/:id", needLogin, async (req, res) => {
    const customer = await load(res.locals.customerId);
    customer.addressBook.splice(addressIndex(customer, String(req.params.id)), 1);
    await customer.save();
    res.json(view(customer));
  });

  router.get("/orders", needLogin, async (req, res) => {
    const query = parse(paginationSchema, req.query);
    // An order the shopper cancelled before paying was never really an order: leave it out.
    const filter: Record<string, unknown> = {
      customer: res.locals.customerId,
      $nor: [{ paymentStatus: "pending", fulfilmentStatus: "cancelled" }],
    };
    const [items, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Order.countDocuments(filter),
    ]);
    res.json({
      items: (items as unknown as OrderDoc[]).map(publicOrder),
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.max(1, Math.ceil(total / query.limit)),
    });
  });

  router.get("/orders/:number", needLogin, async (req, res) => {
    const number = Number(req.params.number);
    const order = Number.isInteger(number) ? await Order.findOne({ number, customer: res.locals.customerId }).lean() : null;
    if (!order) throw HttpError.notFound("Order not found.", "ORDER_NOT_FOUND");
    res.json({ order: publicOrder(order as unknown as OrderDoc) });
  });

  // "Download invoice" in My Account: the order's invoice as a PDF. Only the shopper's own orders, and only
  // once the order has been Delivered (and its money not sent back): until then there is nothing to invoice.
  const invoiceLimiter = createLimiter(env, { windowMinutes: 15, max: 30, message: "Too many invoice downloads. Please try again in a few minutes." });
  router.get("/orders/:number/invoice", invoiceLimiter, needLogin, async (req, res) => {
    const number = Number(req.params.number);
    const order = Number.isInteger(number) ? await Order.findOne({ number, customer: res.locals.customerId }).lean() : null;
    if (!order) throw HttpError.notFound("Order not found.", "ORDER_NOT_FOUND");
    if (!canDownloadInvoice(order)) {
      throw HttpError.conflict("The invoice is ready once your order has been delivered.", "INVOICE_NOT_AVAILABLE");
    }
    const pdf = await renderInvoice(invoiceModel(toEmailOrder(order as unknown as OrderDoc), await getSettings()));
    res.set({
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": `attachment; filename="Invoice-${order.number}.pdf"`,
      "Cache-Control": "private, no-store",
    });
    res.end(pdf);
  });

  // "Return" in My Account → Orders: the popup form sends a return request (a multipart form: name, email,
  // orderReference, message and, optionally, a receipt or invoice in the field "file") for one of the shopper's own
  // orders, once it has been Delivered. It lands in the admin's Returns screen; nothing is emailed.
  const returnLimiter = createLimiter(env, { windowMinutes: 60, max: 10, message: "You have sent several return requests just now. Please try again a little later." });
  router.post("/orders/:number/return", returnLimiter, needLogin, takeReceipt, async (req, res) => {
    const number = Number(req.params.number);
    const order = Number.isInteger(number) ? await Order.findOne({ number, customer: res.locals.customerId }).lean() : null;
    if (!order) throw HttpError.notFound("Order not found.", "ORDER_NOT_FOUND");
    if (!canRequestReturn(order)) {
      throw HttpError.conflict("A return can be requested once your order has been delivered.", "RETURN_NOT_AVAILABLE");
    }
    const body = parse(returnBody, req.body);
    let attachment: { filename: string; contentType: string; size: number; data: Buffer } | undefined;
    if (req.file) {
      const kind = sniffFile(req.file.buffer);
      if (!kind) {
        throw HttpError.badRequest("Please choose a PDF, JPG, PNG or WebP file.", [{ path: "file", message: "Please choose a PDF, JPG, PNG or WebP file." }], "UNSUPPORTED_FILE");
      }
      attachment = { filename: cleanFilename(req.file.originalname, kind.extension), contentType: kind.contentType, size: req.file.size, data: req.file.buffer };
    }
    await ReturnRequest.create({ ...body, order: order.number, customer: res.locals.customerId, ...(attachment && { attachment }) });
    res.status(201).json({ status: "return_requested" });
  });

  // "Pay now" on an order in My Account that is still waiting for its payment (the shopper closed the
  // page after Buy It Now, or the popup was dismissed). Returns what the Razorpay popup needs, plus a
  // fresh order token: the one from checkout is only kept in that browser tab, and the pay / verify
  // calls (routes/orders.ts) need it. A new token replaces the old one, so an old checkout tab that is
  // still open can no longer cancel or verify this order, which is what we want once it is paid from here.
  const payLimiter = createLimiter(env, { windowMinutes: 15, max: 30, message: "Too many attempts. Please try again later." });
  router.post("/orders/:number/pay", payLimiter, needLogin, async (req, res) => {
    const number = Number(req.params.number);
    const order = Number.isInteger(number) ? await Order.findOne({ number, customer: res.locals.customerId }) : null;
    if (!order) throw HttpError.notFound("Order not found.", "ORDER_NOT_FOUND");
    if (order.paymentStatus !== "pending" || order.fulfilmentStatus === "cancelled" || !order.payment?.razorpayOrderId) {
      throw HttpError.conflict("This order can't be paid for.", "ORDER_NOT_PAYABLE");
    }
    if (!gateway.configured) {
      throw HttpError.unavailable("Online payments are not set up yet.", "PAYMENTS_NOT_CONFIGURED");
    }
    const accessToken = newAccessToken();
    await Order.updateOne({ _id: order._id }, { $set: { accessTokenHash: hashToken(accessToken) } });
    const plain = order.toObject() as unknown as OrderDoc;
    res.json({ order: publicOrder(plain), accessToken, payment: checkoutParams(plain, gateway) });
  });

  return router;
}
