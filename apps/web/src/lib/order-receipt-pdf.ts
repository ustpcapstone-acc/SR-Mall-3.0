/** Builds and downloads an order receipt as a PDF (browser only). */
import { peso } from "@/lib/leasing";
import { formatPHDate, formatPHDateTime } from "@/lib/ph-date";
import { RECEIPT_NOTE, receiptStanding, type OrderReceipt } from "@/lib/order-receipt";
import { amountInWords } from "@/lib/amount-words";
import { drawCheque, loadChequeLogo } from "@/lib/cheque-pdf";

export async function downloadOrderReceiptPdf(r: OrderReceipt) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF();
  const left = 14;
  const right = 196;
  const bottomOf = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  const chequeBottom = drawCheque(doc, {
    top: 14,
    logo: await loadChequeLogo(),
    brand: "SR Mall",
    brandNote: r.shopName,
    title: "ORDER RECEIPT",
    titleLines: [r.number, receiptStanding(r)],
    dateBox: `Last payment: ${formatPHDateTime(r.paidAt)}`,
    stub: [
      ["Receipt no.", r.number],
      ["Customer", r.customerName || "-"],
      ["Ordered", formatPHDate(r.orderedAt)],
      ["Order total", peso(r.total)],
    ],
    stubTotal: ["Paid", peso(r.paid)],
    receivedFrom: r.customerName || "-",
    amount: peso(r.paid),
    words: amountInWords(r.paid),
    forText: `${r.quantity} x ${r.productName}`,
    receivedBy: r.shopName,
    code: `${r.number}   NOT NEGOTIABLE`,
  });

  const plain = { theme: "plain" as const, styles: { fontSize: 9, cellPadding: 3, textColor: [30, 30, 30] as [number, number, number] } };
  const head = { fillColor: [244, 244, 245] as [number, number, number], fontStyle: "bold" as const };
  autoTable(doc, {
    ...plain,
    startY: chequeBottom + 6,
    body: [
      ["Customer", r.customerName || "-"],
      ["Ordered", formatPHDate(r.orderedAt)],
      ["Last payment", formatPHDateTime(r.paidAt)],
    ],
    columnStyles: { 0: { cellWidth: 34, textColor: [110, 110, 110] } },
  });
  autoTable(doc, {
    ...plain,
    startY: bottomOf() + 4,
    head: [["Item", "Qty", "Unit price", "Amount"]],
    body: [[r.productName, String(r.quantity), peso(r.unitPrice), peso(r.total)]],
    headStyles: head,
    columnStyles: { 1: { halign: "right", cellWidth: 14 }, 2: { halign: "right", cellWidth: 36 }, 3: { halign: "right", cellWidth: 36 } },
    didParseCell: (d) => {
      if (d.section === "head" && d.column.index > 0) d.cell.styles.halign = "right";
    },
  });
  autoTable(doc, {
    ...plain,
    startY: bottomOf() + 4,
    head: [["Payment", "Date", "How", "Amount"]],
    body: r.payments.map((p) => [p.label, formatPHDateTime(p.at), p.reference ? `${p.method}, reference ${p.reference}` : p.method, peso(p.amount)]),
    foot: [
      ["", "", "Paid", peso(r.paid)],
      ...(r.balance > 0 ? [["", "", "Balance at pickup", peso(r.balance)]] : []),
      ...(r.refund ? [["", "", r.refund.sent ? `Refunded, reference ${r.refund.reference ?? "-"}` : "Refund due", peso(r.refund.amount)]] : []),
    ],
    headStyles: head,
    footStyles: { fontStyle: "bold" },
    columnStyles: { 3: { halign: "right", cellWidth: 36 } },
    didParseCell: (d) => {
      if (d.section !== "body" && d.column.index === 3) d.cell.styles.halign = "right";
    },
  });

  doc.setFontSize(8).setTextColor(110, 110, 110);
  doc.text(doc.splitTextToSize(RECEIPT_NOTE, right - left) as string[], left, bottomOf() + 12);
  doc.save(`SR-Receipt-${r.number}.pdf`);
}
