/**
 * The printable contract (browser only): parties, the space, the money, the
 * wording saved with it, and signature lines for signing at the mall office.
 */
import type { ContractRow } from "@/app/actions/contracts";
import { periodText } from "@/lib/contracts";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";

export async function downloadContractPdf(c: ContractRow) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF();
  const left = 16;
  const right = 194;
  const width = right - left;
  const bottom = 278;
  let y = 20;

  /** Starts a new page when `height` more millimetres won't fit. */
  const room = (height: number) => {
    if (y + height <= bottom) return;
    doc.addPage();
    y = 20;
  };
  const write = (text: string, { size = 10, bold = false, gap = 2 } = {}) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(30, 30, 30);
    const lineHeight = size * 0.45;
    for (const line of doc.splitTextToSize(text, width) as string[]) {
      room(lineHeight);
      doc.text(line, left, y);
      y += lineHeight;
    }
    y += gap;
  };

  write("SR Mall", { size: 18, bold: true, gap: 0 });
  write("Contract of Lease", { size: 14, bold: true, gap: 1 });
  write(`${c.contractNumber}, made ${formatPHDate(c.createdAt)}${c.status === "CANCELLED" ? ". CANCELLED" : ""}`, { size: 9, gap: 5 });

  const d = c.details;
  write(
    `This contract is between SR Mall (the "Mall") and ${d.companyName || d.shopName} (the "Tenant")${
      d.ownerName ? `, represented by ${d.ownerName}` : ""
    }.`,
    { gap: 4 },
  );

  const rows: [string, string | null | undefined][] = [
    ["Store name", d.shopName],
    ["Business address", d.address],
    ["Contact", [d.phone, d.email].filter(Boolean).join(", ")],
    ["Space", `Unit ${c.unitId}${d.floor ? `, ${d.floor}` : ""}${d.sqm ? `, ${d.sqm} sqm` : ""}`],
    ["Term", `${periodText(c.startDate, c.endDate)} (${c.months} month${c.months === 1 ? "" : "s"})`],
    ["Monthly rent", peso(c.monthlyRent)],
    ["Security deposit", c.deposit ? peso(c.deposit) : "None"],
  ];
  autoTable(doc, {
    startY: y,
    body: rows.filter(([, value]) => value).map(([name, value]) => [name, String(value)]),
    theme: "grid",
    margin: { left, right: 210 - right },
    styles: { fontSize: 9, cellPadding: 2.5, textColor: [30, 30, 30], lineColor: [225, 225, 225] },
    columnStyles: { 0: { cellWidth: 42, fontStyle: "bold" } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  d.terms.forEach((term, i) => {
    // Keeps a heading with at least the first lines of its text.
    room(16);
    write(`${i + 1}. ${term.title}`, { size: 9.5, bold: true, gap: 0.5 });
    write(term.text, { size: 9.5, gap: 2 });
  });

  // Both signature blocks stay on one page.
  room(36);
  y += 2;
  write("Signed by both parties:", { bold: true, gap: 12 });
  doc.setDrawColor(120, 120, 120);
  doc.line(left, y, left + 74, y);
  doc.line(right - 74, y, right, y);
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Tenant: ${d.ownerName || d.shopName}`, left, y, { maxWidth: 74 });
  doc.text("For SR Mall: name and position", right - 74, y);
  y += 10;
  doc.text("Date signed: ______________", left, y);
  doc.text("Date signed: ______________", right - 74, y);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(`${c.contractNumber}, page ${page} of ${pages}`, right, 289, { align: "right" });
  }

  doc.save(`${c.contractNumber}.pdf`);
}
