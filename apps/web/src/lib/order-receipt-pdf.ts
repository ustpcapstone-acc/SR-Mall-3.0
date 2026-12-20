/** Builds and downloads an order receipt as a PDF (browser only). */
import { peso } from "@/lib/leasing";
import { formatPHDate, formatPHDateTime } from "@/lib/ph-date";
import { RECEIPT_NOTE, receiptStanding, type OrderReceipt } from "@/lib/order-receipt";

export async function downloadOrderReceiptPdf(r: OrderReceipt) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF();
  const left = 14;
  const right = 196;
  const bottomOf = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  doc.setFont("helvetica", "bold").setFontSize(18).setTextColor(30, 30, 30);
  doc.text("SR Mall", left, 20);
  doc.setFontSize(16).text("ORDER RECEIPT", right, 20, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(80, 80, 80);
  doc.text(doc.splitTextToSize(r.shopName, 95) as string[], left, 26);
  doc.text(r.number, right, 26, { align: "right" });
  doc.text(receiptStanding(r), right, 31, { align: "right" });
  doc.setDrawColor(225, 225, 225).line(left, 37, right, 37);

  const plain = { theme: "plain" as const, styles: { fontSize: 9, cellPadding: 3, textColor: [30, 30, 30] as [number, number, number] } };
  const head = { fillColor: [244, 244, 245] as [number, number, number], fontStyle: "bold" as const };
  autoTable(doc, {
    ...plain,
    startY: 42,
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
