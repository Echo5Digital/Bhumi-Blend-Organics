import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { PAYMENT_METHOD_LABEL } from "../lib/serialize.js";
import type { Settings } from "../models/Setting.js";
import { logoImage } from "./emailLogo.js";
import { GOLD, GOLD_DARK, INK, LINE, MUTED, addressLines, money, type EmailOrder } from "./emailParts.js";

// The invoice a shopper downloads from My Account → Orders once the order is Delivered
// (GET /api/account/orders/:number/invoice). `invoiceModel` works out every word and number
// that goes on the page; `renderInvoice` lays it out as a one-page A4 PDF in the shop's
// white and gold. Kept apart so the wording can be tested without opening the PDF.

/** An invoice is only offered for an order that has been delivered, and not one whose money went back. */
export const canDownloadInvoice = (order: { fulfilmentStatus?: string | null; paymentStatus?: string | null }) =>
  order.fulfilmentStatus === "delivered" && order.paymentStatus !== "refunded";

export type InvoiceModel = {
  shopName: string;
  /** The order number doubles as the invoice number: it is already unique and the shopper knows it. */
  invoiceNumber: string;
  orderDate: string;
  paymentMethod: string;
  paymentStatus: "Paid" | "Pending";
  /** Each is a list of lines; the first line is the name and is printed bold. */
  from: string[];
  billTo: string[];
  /** Only when the order went to a different address than the bill. */
  shipTo: string[] | null;
  items: { no: number; name: string; detail?: string; qty: number; unitPrice: string; total: string }[];
  totals: { label: string; value: string; strong?: boolean }[];
  note?: string;
  footer: string[];
};

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

export function invoiceModel(order: EmailOrder, shop: Settings): InvoiceModel {
  const { address } = shop;
  const shopName = shop.storeName.trim() || "Bhumi Blend Organics";
  const shopLines = [
    address.line1,
    address.line2,
    `${address.city} ${address.pin}`,
    address.state,
    address.country && address.country.trim().toLowerCase() !== "india" ? address.country : "",
    shop.contactPhone,
    shop.contactEmail,
  ]
    .map((line) => line.trim())
    .filter(Boolean);

  const billing = addressLines(order.billing);
  const totals: InvoiceModel["totals"] = [{ label: "Subtotal", value: money(order.subtotal) }];
  if (order.discountTotal > 0) {
    totals.push({ label: order.coupon?.code ? `Discount (${order.coupon.code})` : "Discount", value: `−${money(order.discountTotal)}` });
  }
  totals.push({ label: "Shipping", value: order.shippingTotal > 0 ? money(order.shippingTotal) : "Free" });
  totals.push({ label: "Total", value: money(order.total), strong: true });

  return {
    shopName,
    invoiceNumber: String(order.number),
    orderDate: dateFormat.format(order.createdAt),
    paymentMethod: PAYMENT_METHOD_LABEL,
    paymentStatus: order.paymentStatus === "paid" ? "Paid" : "Pending",
    from: [shopName, ...shopLines],
    billTo: [...billing, order.email, order.billing.phone].map((line) => line.trim()).filter(Boolean),
    shipTo: order.billingSameAsShipping ? null : [...addressLines(order.shipping), order.shipping.phone].map((line) => line.trim()).filter(Boolean),
    items: order.items.map((item, index) => ({
      no: index + 1,
      name: item.name,
      detail: item.size ? item.size : undefined,
      qty: item.qty,
      unitPrice: money(item.unitPrice),
      total: money(item.lineTotal),
    })),
    totals,
    note: order.note?.trim() || undefined,
    footer: [`Thank you for shopping with ${shopName}.`, "This is a computer-generated invoice and needs no signature."],
  };
}

// ---- fonts -----------------------------------------------------------------
// Roboto (backend/assets/fonts, SIL Open Font License) because the standard PDF fonts have no ₹ sign.
// If the files can't be found the invoice still works, with Helvetica and "Rs." instead of ₹.

const fontFolders = [path.resolve(process.cwd(), "assets", "fonts"), fileURLToPath(new URL("../../assets/fonts/", import.meta.url))];

function readFont(file: string): Buffer | null {
  for (const folder of fontFolders) {
    try {
      return readFileSync(path.join(folder, file));
    } catch {
      // try the next place
    }
  }
  return null;
}

let fonts: { regular: Buffer; bold: Buffer } | null | undefined;
function loadFonts() {
  if (fonts !== undefined) return fonts;
  const regular = readFont("Roboto-Regular.ttf");
  const bold = readFont("Roboto-Bold.ttf");
  fonts = regular && bold ? { regular, bold } : null;
  return fonts;
}

// ---- the page --------------------------------------------------------------

const PAGE_WIDTH = 595.28; // A4, in points
const MARGIN = 48;
const WIDTH = PAGE_WIDTH - MARGIN * 2;
const PALE_GOLD = "#fbf3e0";
const PALE_GOLD_EDGE = "#eadcb6";

export function renderInvoice(model: InvoiceModel): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: MARGIN,
      info: { Title: `Invoice ${model.invoiceNumber}`, Author: model.shopName, Subject: `Order #${model.invoiceNumber}` },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      const loaded = loadFonts();
      if (loaded) {
        doc.registerFont("Body", loaded.regular);
        doc.registerFont("Bold", loaded.bold);
      }
      const body = loaded ? "Body" : "Helvetica";
      const bold = loaded ? "Bold" : "Helvetica-Bold";
      // The standard fonts can't draw ₹ or a proper minus sign.
      const t = (text: string) => (loaded ? text : text.replace(/₹/g, "Rs. ").replace(/−/g, "-"));

      /** Writes text at a spot and returns the y just under it. */
      const write = (text: string, x: number, y: number, width: number, options: { font?: string; size?: number; color?: string; align?: "left" | "center" | "right"; spacing?: number } = {}) => {
        doc
          .font(options.font ?? body)
          .fontSize(options.size ?? 10)
          .fillColor(options.color ?? INK)
          .text(t(text), x, y, { width, align: options.align ?? "left", characterSpacing: options.spacing ?? 0, lineGap: 2 });
        return doc.y;
      };
      const heightOf = (text: string, width: number, font: string, size: number) => doc.font(font).fontSize(size).heightOfString(t(text), { width, lineGap: 2 });
      const rule = (y: number, color: string, weight: number) => doc.moveTo(MARGIN, y).lineTo(MARGIN + WIDTH, y).lineWidth(weight).strokeColor(color).stroke();
      const pageBottom = () => doc.page.height - MARGIN;

      // Top: logo on the left, the word INVOICE and its number on the right.
      const logo = logoImage();
      const logoWidth = 84;
      if (logo) doc.image(logo, MARGIN, MARGIN, { width: logoWidth });
      write("INVOICE", MARGIN, MARGIN + 6, WIDTH, { font: bold, size: 26, color: GOLD_DARK, align: "right", spacing: 3 });
      write(`Invoice no. ${model.invoiceNumber}`, MARGIN, MARGIN + 44, WIDTH, { font: bold, size: 12, align: "right" });
      let y = MARGIN + (logo ? 92 : 64);
      rule(y, GOLD, 1.25);
      y += 20;

      // From / Bill to / Ship to side by side.
      const columns = [
        { label: "FROM", lines: model.from },
        { label: "BILL TO", lines: model.billTo },
        ...(model.shipTo ? [{ label: "SHIP TO", lines: model.shipTo }] : []),
      ];
      const gap = 24;
      const columnWidth = (WIDTH - gap * (columns.length - 1)) / columns.length;
      let columnsEnd = y;
      columns.forEach((column, index) => {
        const x = MARGIN + index * (columnWidth + gap);
        let cursor = write(column.label, x, y, columnWidth, { font: bold, size: 8, color: GOLD_DARK, spacing: 1.4 }) + 3;
        cursor = write(column.lines[0] ?? "", x, cursor, columnWidth, { font: bold });
        if (column.lines.length > 1) cursor = write(column.lines.slice(1).join("\n"), x, cursor, columnWidth, { color: MUTED });
        columnsEnd = Math.max(columnsEnd, cursor);
      });
      y = columnsEnd + 20;

      // A pale gold strip: when it was ordered and how it was paid.
      const cells = [
        { label: "ORDER DATE", value: model.orderDate, width: 0.27 },
        { label: "PAYMENT METHOD", value: model.paymentMethod, width: 0.49 },
        { label: "PAYMENT STATUS", value: model.paymentStatus, width: 0.24 },
      ];
      const stripHeight = 44;
      doc.roundedRect(MARGIN, y, WIDTH, stripHeight, 4).lineWidth(0.75).fillAndStroke(PALE_GOLD, PALE_GOLD_EDGE);
      let cellX = MARGIN;
      for (const cell of cells) {
        const cellWidth = WIDTH * cell.width;
        write(cell.label, cellX + 14, y + 9, cellWidth - 18, { font: bold, size: 7.5, color: GOLD_DARK, spacing: 1.2 });
        write(cell.value, cellX + 14, y + 23, cellWidth - 18, { font: bold, size: 10 });
        cellX += cellWidth;
      }
      y += stripHeight + 26;

      // The items.
      const col = { no: 34, qty: 46, unit: 84, total: 84 };
      const nameWidth = WIDTH - col.no - col.qty - col.unit - col.total;
      const x = { no: MARGIN, name: MARGIN + col.no, qty: MARGIN + col.no + nameWidth, unit: MARGIN + col.no + nameWidth + col.qty, total: MARGIN + WIDTH - col.total };
      const tableHead = () => {
        const head = { font: bold, size: 8, color: MUTED, spacing: 1 };
        write("S.NO", x.no, y, col.no, head);
        write("PRODUCT", x.name, y, nameWidth, head);
        write("QTY", x.qty, y, col.qty, { ...head, align: "center" });
        write("UNIT PRICE", x.unit, y, col.unit, { ...head, align: "right" });
        write("TOTAL", x.total, y, col.total, { ...head, align: "right" });
        y += 18;
        rule(y, GOLD, 1);
        y += 1;
      };
      tableHead();
      for (const item of model.items) {
        const nameHeight = heightOf(item.name, nameWidth - 12, body, 10) + (item.detail ? heightOf(item.detail, nameWidth - 12, body, 9) : 0);
        const rowHeight = nameHeight + 18;
        if (y + rowHeight > pageBottom()) {
          doc.addPage();
          y = MARGIN;
          tableHead();
        }
        const top = y + 9;
        write(String(item.no), x.no, top, col.no);
        const afterName = write(item.name, x.name, top, nameWidth - 12);
        if (item.detail) write(item.detail, x.name, afterName, nameWidth - 12, { size: 9, color: MUTED });
        write(String(item.qty), x.qty, top, col.qty, { align: "center" });
        write(item.unitPrice, x.unit, top, col.unit, { align: "right" });
        write(item.total, x.total, top, col.total, { align: "right" });
        y += rowHeight;
        rule(y, LINE, 0.75);
      }
      y += 14;

      // Totals, on the right.
      const totalsWidth = 230;
      const totalsX = MARGIN + WIDTH - totalsWidth;
      const totalsHeight = model.totals.length * 20 + 14;
      if (y + totalsHeight > pageBottom()) {
        doc.addPage();
        y = MARGIN;
      }
      for (const row of model.totals) {
        if (row.strong) {
          doc.moveTo(totalsX, y + 2).lineTo(totalsX + totalsWidth, y + 2).lineWidth(1).strokeColor(GOLD).stroke();
          y += 10;
        }
        write(row.label, totalsX, y, totalsWidth - 100, { font: row.strong ? bold : body, size: row.strong ? 12 : 10 });
        write(row.value, totalsX + totalsWidth - 100, y, 100, { font: row.strong ? bold : body, size: row.strong ? 12 : 10, color: row.strong ? GOLD_DARK : INK, align: "right" });
        y += row.strong ? 24 : 20;
      }

      // What the customer wrote at checkout, if anything.
      if (model.note) {
        y += 12;
        const label = "Customer note: ";
        const noteHeight = heightOf(label + model.note, WIDTH, body, 9.5);
        if (y + noteHeight > pageBottom()) {
          doc.addPage();
          y = MARGIN;
        }
        doc
          .font(bold)
          .fontSize(9.5)
          .fillColor(INK)
          .text(label, MARGIN, y, { width: WIDTH, continued: true, lineGap: 2 })
          .font(body)
          .fillColor(MUTED)
          .text(model.note, { lineGap: 2 });
        y = doc.y;
      }

      // Footer.
      y += 34;
      const footerHeight = 40;
      if (y + footerHeight > pageBottom()) {
        doc.addPage();
        y = MARGIN;
      }
      rule(y, LINE, 0.75);
      y += 12;
      model.footer.forEach((line, index) => {
        y = write(line, MARGIN, y, WIDTH, { size: 9, color: index === 0 ? INK : MUTED, align: "center", font: index === 0 ? bold : body }) + 1;
      });

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
