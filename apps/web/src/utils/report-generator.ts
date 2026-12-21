import { systemNow } from "@/lib/clock";
import { formatPHDate } from "@/lib/ph-date";
import type { ReportStatus } from "@/lib/leasing";
import { NO_METHOD, sumAmounts, totalsByMethod, type CollectionReport } from "@/lib/collections";
import { phDayStart } from "@/lib/ph-date";
import { reportMonths, reportNames, reportTotals, type TenantReport } from "@/lib/tenant-report";
import { periodLabel, periodStatus, periodTotals, sortPeriodRows, type PeriodReport } from "@/lib/period-report";

/**
 * Helper to convert an image URL to a Base64 string.
 * This ensures the image is correctly embedded in the PDF even on cross-origin or complex environments.
 */
const getBase64ImageFromURL = (url: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.setAttribute("crossOrigin", "anonymous");
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(img, 0, 0);
      const dataURL = canvas.toDataURL("image/jpeg");
      resolve(dataURL);
    };
    img.onerror = (error) => reject(error);
    img.src = url;
  });
};

const LOGO_URL = "/images/srmall-logo/sr_logo2.jpg";

/**
 * The official receipt of one paid bill. Takes an invoice row (Tenant
 * Monitoring, Payment History or the tenant's Payments page) and its shop.
 */
export const generateTenantReceiptPDF = async (receiptData: any, tenantData: any) => {
  if (typeof window === "undefined") return;

  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");
  const doc = new jsPDF();

  try {
    const logoBase64 = await getBase64ImageFromURL(LOGO_URL);
    doc.addImage(logoBase64, "JPEG", 14, 10, 15, 15);
  } catch {
    doc.setFillColor(190, 30, 45);
    doc.rect(14, 10, 15, 15, "F");
  }

  const text = (v: unknown) => (v == null ? "" : String(v).trim());
  const date = (v: unknown) => (v && !Number.isNaN(new Date(v as string).getTime()) ? formatPHDate(v as string) : "");
  const money = (v: unknown) => `PHP ${(Number(v) || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // The same number on every download: from the bill's number, else its record.
  const billNo = text(receiptData.invoiceNumber).replace(/^#?(INV-)?/i, "");
  const recordNo = text(receiptData.id).replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase();
  const orNumber = `OR-${billNo || recordNo || "MANUAL"}`;
  // The bill's own unit and shop first: a tenant with several spaces has several.
  const shopName = text(receiptData.lease?.shop?.shopName) || text(receiptData.shopName) || text(tenantData?.shopName ?? tenantData?.shop_name);
  const unit = [receiptData.unitId, receiptData.lease?.unitId, tenantData?.unitId, tenantData?.unit_id]
    .map(text)
    .find((u) => u && !["UNASSIGNED", "PENDING", "PENDING_ASSIGNMENT", "N/A"].includes(u));
  // Older paid bills have no payment date, so their last update stands in.
  const paidOn = date(receiptData.paidAt ?? receiptData.paidOn) || date(receiptData.updatedAt);
  const method = text(receiptData.paymentMethod ?? receiptData.method);
  const reference = text(receiptData.referenceNo);
  const description = text(receiptData.description) || (text(receiptData.month) ? `Rent, ${text(receiptData.month)}` : `Bill ${text(receiptData.invoiceNumber)}`);

  doc.setTextColor(190, 30, 45);
  doc.setFontSize(20).setFont("helvetica", "bold");
  doc.text("SR-MANAGE", 32, 22);
  doc.setTextColor(40, 40, 40);
  doc.setFontSize(22);
  doc.text("OFFICIAL RECEIPT", 14, 40);

  // Only what is known: no "N/A" lines.
  const rows = (pairs: [string, string][]) => pairs.filter(([, v]) => v);
  let y = 48;
  doc.setFontSize(10).setFont("helvetica", "normal");
  for (const [label, value] of rows([
    ["Receipt no.", orNumber],
    ["Date paid", paidOn],
    ["Paid by", method],
    ["Reference no.", reference],
  ])) {
    doc.text(`${label}:  ${value}`, 14, y);
    y += 5;
  }

  doc.setLineWidth(0.5).setDrawColor(220, 220, 220);
  doc.line(14, y + 2, 196, y + 2);
  y += 12;
  doc.setFontSize(12).setFont("helvetica", "bold");
  doc.text("Received from", 14, y);
  y += 8;
  doc.setFontSize(10).setFont("helvetica", "normal");
  for (const [label, value] of rows([
    ["Shop", shopName],
    ["Unit", unit ?? ""],
    ["Bill no.", text(receiptData.invoiceNumber)],
    ["Billed month", text(receiptData.month)],
    ["Due date", date(receiptData.dueDate)],
  ])) {
    doc.text(`${label}:  ${value}`, 14, y);
    y += 6;
  }

  autoTable(doc, {
    startY: y + 2,
    head: [["Description", "Amount"]],
    body: [[description, money(receiptData.amount)]],
    foot: [["TOTAL PAID", money(receiptData.amount)]],
    theme: "grid",
    columnStyles: { 1: { halign: "right", cellWidth: 50 } },
    headStyles: { fillColor: [190, 30, 45], textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: [240, 240, 240], textColor: [40, 40, 40], fontStyle: "bold" },
  });

  const finalY = (doc as any).lastAutoTable.finalY + 16;
  doc.setFont("helvetica", "italic").setFontSize(9).setTextColor(90, 90, 90);
  doc.text("This is a system generated receipt. Keep it for your records.", 14, finalY);
  doc.text(`Printed ${formatPHDate(systemNow())}`, 14, finalY + 5);

  doc.save(`SR-Receipt-${orNumber}.pdf`);
};

/**
 * Monthly, yearly, all-time and single tenant reports: totals, the tenants by
 * floor from A to Z, a month by month summary, then every payment and bill.
 */
export const generateTenantPDF = async (report: TenantReport) => {
  if (typeof window === "undefined") return;

  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF("l", "mm", "a4");
  const names = reportNames(report);

  try {
    const logoBase64 = await getBase64ImageFromURL(LOGO_URL);
    doc.addImage(logoBase64, "JPEG", 14, 10, 15, 15);
  } catch (e) {
    doc.setFillColor(190, 30, 45);
    doc.rect(14, 10, 15, 15, "F");
  }

  doc.setTextColor(190, 30, 45);
  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.text("SR-MANAGE", 32, 20);

  doc.setTextColor(40, 40, 40);
  doc.setFontSize(18);
  doc.text(names.title, 14, 37);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Period: ${names.period}`, 14, 45);
  doc.text("Paid bills are counted on the date paid, unpaid bills on their due date. Cancelled bills are left out.", 14, 50);
  doc.text("Unit, monthly rent and paid through date are as of today. Confidential.", 14, 55);
  doc.text(`Generated on: ${formatPHDate(systemNow())}`, 283, 45, { align: "right" });

  const totals = reportTotals(report);
  const boxes: [string, string, string][] = [
    ["TENANTS LISTED", `${totals.tenants}`, `${totals.active} active`],
    ["OCCUPIED AREA", `${totals.sqm.toLocaleString("en-PH", { maximumFractionDigits: 1 })} sqm`, "of the tenants listed"],
    ["MONTHLY RENT", pesos(totals.monthlyRent), "per month, as of today"],
    ["PAID", pesos(totals.paid.amount), `${totals.paid.count} payment${totals.paid.count === 1 ? "" : "s"}`],
    ["NOT YET PAID", pesos(totals.unpaid.amount), `${totals.unpaid.count} bill${totals.unpaid.count === 1 ? "" : "s"}`],
  ];
  doc.setFillColor(245, 245, 245);
  doc.rect(14, 60, 269, 24, "F");
  boxes.forEach(([label, value, hint], i) => {
    const x = 19 + i * 53.5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text(label, x, 67);
    doc.setFontSize(12);
    doc.setTextColor(190, 30, 45);
    doc.text(value, x, 74);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text(hint, x, 80);
  });

  const red: [number, number, number] = [190, 30, 45];
  const green: [number, number, number] = [4, 120, 87];
  const shared = {
    headStyles: { fillColor: red, textColor: [255, 255, 255] as [number, number, number], fontStyle: "bold" as const },
    footStyles: { fillColor: [235, 235, 235] as [number, number, number], textColor: [40, 40, 40] as [number, number, number], fontStyle: "bold" as const },
    styles: { fontSize: 7.5, cellPadding: 2, valign: "middle" as const },
    // A row is never cut across two pages.
    rowPageBreak: "avoid" as const,
    showFoot: "lastPage" as const,
  };
  /** Money columns line up on the right, headings and totals included. */
  const alignRight = (cell: any, columns: number[]) => {
    if (columns.includes(cell.column.index)) cell.cell.styles.halign = "right";
  };

  const after = () => (doc as any).lastAutoTable.finalY as number;
  /** A section heading, moved to a new page when there is no room under it. */
  const section = (title: string, y: number) => {
    if (y > 170) {
      doc.addPage();
      y = 18;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(40, 40, 40);
    doc.text(title, 14, y);
    return y + 4;
  };

  // Tenants, under a heading for each floor.
  const tenantRows: any[] = [];
  report.tenants.forEach((t, i) => {
    if (i === 0 || t.floor !== report.tenants[i - 1].floor) {
      tenantRows.push([{ content: t.floor, colSpan: 11, styles: { fillColor: [253, 236, 238], fontStyle: "bold" } }]);
    }
    tenantRows.push([
      String(i + 1),
      t.accountStatus === "ACTIVE" ? t.shopName : `${t.shopName}\n(${t.accountStatus.toLowerCase()})`,
      t.owner,
      t.category,
      t.unit,
      pesos(t.monthlyRent),
      pesos(t.paid),
      pesos(t.unpaid),
      t.standing,
      t.unpaidSince ? formatPHDate(t.unpaidSince) : "-",
      t.paidThrough ? formatPHDate(t.paidThrough) : "No lease",
    ]);
  });
  autoTable(doc, {
    ...shared,
    startY: section("Tenants, by floor and shop name", 93),
    head: [["No.", "Shop name", "Owner", "Category", "Unit", "Monthly rent", "Paid", "Not yet paid", "Payment status", "Unpaid since", "Paid through"]],
    body: tenantRows.length ? tenantRows : [[{ content: "No tenants in this period.", colSpan: 11 }]],
    foot: [[{ content: "Total", colSpan: 5 }, pesos(totals.monthlyRent), pesos(totals.paid.amount), pesos(totals.unpaid.amount), "", "", ""]],
    columnStyles: { 0: { cellWidth: 9 }, 1: { fontStyle: "bold", cellWidth: 36 }, 2: { cellWidth: 30 } },
    didParseCell: (cell) => {
      alignRight(cell, [5, 6, 7]);
      if (cell.section === "foot" && cell.column.index === 0) cell.cell.styles.halign = "left";
      if (cell.section !== "body") return;
      if (cell.column.index === 8) {
        if (cell.cell.raw === "Paid") cell.cell.styles.textColor = green;
        if (cell.cell.raw === "Overdue" || cell.cell.raw === "Rejected") cell.cell.styles.textColor = red;
      }
    },
  });

  // Month by month, for reports that cover more than one month.
  if (report.filter.month === undefined) {
    const months = reportMonths(report);
    if (months.length) {
      autoTable(doc, {
        ...shared,
        startY: section("By month", after() + 10),
        head: [["Month", "Payments", "Paid", "Unpaid bills", "Not yet paid"]],
        body: months.map((m) => [m.label, String(m.paid.count), pesos(m.paid.amount), String(m.unpaid.count), pesos(m.unpaid.amount)]),
        foot: [["Total", String(totals.paid.count), pesos(totals.paid.amount), String(totals.unpaid.count), pesos(totals.unpaid.amount)]],
        tableWidth: 180,
        didParseCell: (cell) => alignRight(cell, [1, 2, 3, 4]),
      });
    }
  }

  autoTable(doc, {
    ...shared,
    startY: section("Payments and bills", after() + 10),
    head: [["Invoice", "Shop", "Date paid", "Unit", "For", "Due date", "Method and reference", "Status", "Amount"]],
    body: report.payments.length
      ? report.payments.map((p) => [
          p.invoiceNumber,
          p.shopName,
          p.paidAt ? formatPHDate(p.paidAt) : "-",
          p.unitId || "-",
          p.billedFor,
          formatPHDate(p.dueDate),
          [p.method, p.referenceNo && `Ref ${p.referenceNo}`].filter(Boolean).join("\n") || "-",
          PAYMENT_STATUS[p.status],
          pesos(p.amount),
        ])
      : [[{ content: "No payments or bills in this period.", colSpan: 9 }]],
    foot: [
      [{ content: `Paid (${totals.paid.count})`, colSpan: 8 }, pesos(totals.paid.amount)],
      [{ content: `Not yet paid (${totals.unpaid.count})`, colSpan: 8 }, pesos(totals.unpaid.amount)],
    ],
    alternateRowStyles: { fillColor: [248, 248, 248] },
    columnStyles: { 1: { cellWidth: 45 } },
    didParseCell: (cell) => {
      alignRight(cell, [8]);
      if (cell.section !== "body" || cell.column.index !== 7) return;
      if (cell.cell.raw === "Paid") cell.cell.styles.textColor = green;
      if (cell.cell.raw === "Overdue" || cell.cell.raw === "Rejected") cell.cell.styles.textColor = red;
    },
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`Page ${page} of ${pages}`, 14, 202);
    doc.text("SR Mall Property Management", 283, 202, { align: "right" });
  }

  doc.save(names.file);
};

export const generateVoucherPDF = async (data: {
  shopName: string;
  category: string;
  email: string;
  tempPass: string;
  slotId: string;
  rentCost: number;
  startDate: string;
  endDate: string;
}) => {
  if (typeof window === "undefined") return;

  const { jsPDF } = await import("jspdf");

  const doc = new jsPDF();
  const timestamp = systemNow().toLocaleString();

  // Header Background
  doc.setFillColor(190, 30, 45); // #BE1E2D
  doc.rect(0, 0, 210, 50, "F");

  // Brand Logo
  try {
    const logoBase64 = await getBase64ImageFromURL(LOGO_URL);
    doc.addImage(logoBase64, "JPEG", 14, 10, 15, 15);
  } catch (e) {
    // skip add logo if fail
  }

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(28);
  doc.setFont("helvetica", "bold");
  doc.text("SR-MANAGE", 32, 22.5);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("PROVISIONAL TENANT VOUCHER", 14, 32);
  doc.text("Mall Management System v5.0", 14, 37);

  // Badge
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.5);
  doc.rect(150, 15, 45, 20);
  doc.text("OFFICIAL", 155, 24);
  doc.text("DOC #SR-" + Math.floor(1000 + Math.random() * 9000), 155, 29);

  // Content body
  doc.setTextColor(40, 40, 40);
  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text("Business Details", 14, 70);
  doc.setDrawColor(230, 230, 230);
  doc.line(14, 73, 196, 73);

  const leftCol = 14;
  const rightCol = 60;

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("Shop Name:", leftCol, 82);
  doc.setFont("helvetica", "bold");
  doc.text(data.shopName, rightCol, 82);

  doc.setFont("helvetica", "normal");
  doc.text("Category:", leftCol, 90);
  doc.setFont("helvetica", "bold");
  doc.text(data.category, rightCol, 90);

  doc.setFont("helvetica", "normal");
  doc.text("Assigned Unit:", leftCol, 98);
  doc.setFont("helvetica", "bold");
  doc.text(data.slotId, rightCol, 98);

  doc.setFont("helvetica", "normal");
  doc.text("Monthly Rent:", leftCol, 106);
  doc.setFont("helvetica", "bold");
  doc.text(`PHP ${data.rentCost.toLocaleString()}.00`, rightCol, 106);

  // Credentials Section
  doc.setFillColor(252, 252, 252);
  doc.rect(14, 120, 180, 50, "F");
  doc.setDrawColor(190, 30, 45);
  doc.setLineWidth(1);
  doc.rect(14, 120, 180, 50, "S");

  doc.setFillColor(190, 30, 45);
  doc.rect(14, 120, 180, 10, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9);
  doc.text("SECURE LOGIN CREDENTIALS", 20, 126.5);

  doc.setTextColor(40, 40, 40);
  doc.setFontSize(11);
  doc.setFont("helvetica", "normal");
  doc.text("Login ID / Email:", 25, 142);
  doc.setFont("courier", "bold");
  doc.text(data.email, 65, 142);

  doc.setFont("helvetica", "normal");
  doc.text("Temporary Password:", 25, 155);
  doc.setFont("courier", "bold");
  doc.text(data.tempPass, 65, 155);

  // Security Notice
  doc.setFillColor(255, 245, 245);
  doc.rect(14, 180, 180, 20, "F");
  doc.setTextColor(190, 30, 45);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("IMPORTANT SECURITY NOTICE:", 20, 188);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text(
    "This password is for one-time initialization. You must change it immediately upon your first login.",
    20,
    193,
  );

  // Signatures
  doc.setTextColor(40, 40, 40);
  doc.setDrawColor(200, 200, 200);
  doc.line(20, 240, 90, 240);
  doc.line(120, 240, 190, 240);

  doc.setFontSize(8);
  doc.text("Tenant Signature", 45, 245);
  doc.text("Mall Administrator", 145, 245);

  // Footer
  doc.setFontSize(7);
  doc.setTextColor(150, 150, 150);
  const footerY = 285;
  doc.text("Generated: " + timestamp, 14, footerY);
  doc.text(
    "SR-Mall Property Management | Confidential Internal Document",
    120,
    footerY,
  );

  doc.save(`${data.shopName.replace(/\s+/g, "_")}_Credentials.pdf`);
};

export type PaymentReportRow = {
  invoiceNumber: string;
  description: string;
  unitId: string | null;
  dueDate: string | Date;
  paidOn: string | Date | null;
  method: string | null;
  referenceNo: string | null;
  amount: number;
  status: ReportStatus;
};

const PAYMENT_STATUS: Record<PaymentReportRow["status"], string> = {
  PAID: "Paid",
  DUE: "Due",
  OVERDUE: "Overdue",
  VOID: "Voided",
  CHECKING: "Being checked",
  REJECTED: "Rejected",
};

const pesos = (n: number) => `PHP ${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One shop's Payment History Report: totals, then every invoice, newest due date first. */
export const generatePaymentHistoryPDF = async (
  shop: { shopName: string; units: string; ownerName?: string | null },
  rows: PaymentReportRow[],
) => {
  if (typeof window === "undefined") return;

  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF("l", "mm", "a4");

  try {
    const logoBase64 = await getBase64ImageFromURL(LOGO_URL);
    doc.addImage(logoBase64, "JPEG", 14, 10, 15, 15);
  } catch (e) {
    doc.setFillColor(190, 30, 45);
    doc.rect(14, 10, 15, 15, "F");
  }

  doc.setTextColor(190, 30, 45);
  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.text("SR-MANAGE", 32, 20);

  doc.setTextColor(40, 40, 40);
  doc.setFontSize(18);
  doc.text("Payment History Report", 14, 37);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Shop: ${shop.shopName}`, 14, 45);
  doc.text(`Unit: ${shop.units}`, 14, 50);
  if (shop.ownerName) doc.text(`Owner: ${shop.ownerName}`, 14, 55);
  doc.text(`Generated on: ${formatPHDate(systemNow())}`, 283, 45, { align: "right" });

  // Totals. Voided invoices are listed but not counted.
  const sum = (list: PaymentReportRow[]) => list.reduce((total, r) => total + r.amount, 0);
  const counted = rows.filter((r) => r.status !== "VOID");
  const paid = counted.filter((r) => r.status === "PAID");
  const unpaid = counted.filter((r) => r.status !== "PAID");
  const totals: [string, string][] = [
    ["INVOICES", `${rows.length}`],
    ["TOTAL BILLED", pesos(sum(counted))],
    [`TOTAL PAID (${paid.length})`, pesos(sum(paid))],
    [`NOT YET PAID (${unpaid.length})`, pesos(sum(unpaid))],
  ];
  doc.setFillColor(245, 245, 245);
  doc.rect(14, 60, 269, 20, "F");
  totals.forEach(([label, value], i) => {
    const x = 20 + i * 67;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text(label, x, 67);
    doc.setFontSize(13);
    doc.setTextColor(190, 30, 45);
    doc.text(value, x, 75);
  });

  const newest = [...rows].sort((a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime());
  autoTable(doc, {
    startY: 86,
    head: [["Invoice", "Description", "Unit", "Due date", "Date paid", "Method and reference", "Status", "Amount"]],
    body: newest.map((r) => [
      r.invoiceNumber,
      r.description,
      r.unitId || "-",
      formatPHDate(r.dueDate),
      r.paidOn ? formatPHDate(r.paidOn) : "-",
      [r.method, r.referenceNo && `Ref ${r.referenceNo}`].filter(Boolean).join("\n") || "-",
      PAYMENT_STATUS[r.status],
      pesos(r.amount),
    ]),
    headStyles: { fillColor: [190, 30, 45], textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [248, 248, 248] },
    styles: { fontSize: 8, cellPadding: 2.5, valign: "middle" },
    columnStyles: { 1: { cellWidth: 60 }, 7: { halign: "right", fontStyle: "bold" } },
    didParseCell: (cell) => {
      if (cell.column.index === 7 && cell.section === "head") cell.cell.styles.halign = "right";
      if (cell.section !== "body" || cell.column.index !== 6) return;
      if (cell.cell.raw === "Paid") cell.cell.styles.textColor = [4, 120, 87];
      if (cell.cell.raw === "Overdue" || cell.cell.raw === "Rejected") cell.cell.styles.textColor = [190, 30, 45];
    },
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`Page ${page} of ${pages}`, 14, 202);
    doc.text("SR Mall Property Management", 283, 202, { align: "right" });
  }

  const slug = shop.shopName.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "Shop";
  doc.save(`SR-Payment-History-${slug}-${systemNow().toISOString().slice(0, 10)}.pdf`);
};

/** Money received on one day, with totals by method and places to sign. */
/** Who paid and who didn't, for the bills due between two days. */
export const generatePeriodReportPDF = async (report: PeriodReport) => {
  if (typeof window === "undefined") return;

  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF("l", "mm", "a4");

  try {
    const logoBase64 = await getBase64ImageFromURL(LOGO_URL);
    doc.addImage(logoBase64, "JPEG", 14, 10, 15, 15);
  } catch (e) {
    doc.setFillColor(190, 30, 45);
    doc.rect(14, 10, 15, 15, "F");
  }

  doc.setTextColor(190, 30, 45);
  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.text("SR-MANAGE", 32, 20);

  doc.setTextColor(40, 40, 40);
  doc.setFontSize(18);
  doc.text("Collection Report by Due Date", 14, 37);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Rent and bills due ${periodLabel(report)}`, 14, 45);
  doc.text(`Generated on: ${formatPHDate(systemNow())}`, 283, 45, { align: "right" });

  const head = { fillColor: [190, 30, 45] as [number, number, number], textColor: [255, 255, 255] as [number, number, number], fontStyle: "bold" as const };
  const t = periodTotals(report.rows);
  autoTable(doc, {
    startY: 51,
    head: [["", "Bills", "Amount"]],
    body: [
      ["Due", String(t.due.count), pesos(t.due.amount)],
      ["Paid", String(t.paid.count), pesos(t.paid.amount)],
      ["Not paid", String(t.unpaid.count), pesos(t.unpaid.amount)],
      ["Of which past due", String(t.pastDue.count), pesos(t.pastDue.amount)],
    ],
    headStyles: head,
    styles: { fontSize: 9, cellPadding: 2.5 },
    tableWidth: 140,
  });

  const after = () => (doc as any).lastAutoTable.finalY as number;
  autoTable(doc, {
    startY: after() + 8,
    head: [["Shop", "Unit", "For", "Due date", "Status", "Amount"]],
    body: report.rows.length
      ? sortPeriodRows(report.rows).map((r) => [
          r.shopName,
          r.unitId || "-",
          [r.rent ? "Rent" : "Other charges", r.invoiceNumber].filter(Boolean).join("\n"),
          formatPHDate(r.dueDate),
          [periodStatus(r), r.method].filter(Boolean).join("\n"),
          pesos(r.amount),
        ])
      : [[{ content: "Nothing was due in these dates.", colSpan: 6 }]],
    headStyles: head,
    alternateRowStyles: { fillColor: [248, 248, 248] },
    styles: { fontSize: 8, cellPadding: 2.5, valign: "middle" },
    columnStyles: { 4: { cellWidth: 80 }, 5: { halign: "right", fontStyle: "bold" } },
    // A bill is never cut across two pages.
    rowPageBreak: "avoid",
  });

  if (report.notDue.length) {
    autoTable(doc, {
      startY: after() + 8,
      head: [["No rent due in these dates", "Unit", "Lease paid through"]],
      body: report.notDue.map((n) => [n.shopName, n.unitId, formatPHDate(n.paidThrough)]),
      headStyles: { fillColor: [90, 90, 90], textColor: [255, 255, 255], fontStyle: "bold" },
      styles: { fontSize: 8, cellPadding: 2.5 },
      rowPageBreak: "avoid",
    });
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`Page ${page} of ${pages}`, 14, 202);
    doc.text("SR Mall Property Management", 283, 202, { align: "right" });
  }

  doc.save(`SR-Due-${report.from}-to-${report.to}.pdf`);
};

export const generateCollectionReportPDF = async (report: CollectionReport) => {
  if (typeof window === "undefined") return;

  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF("l", "mm", "a4");

  try {
    const logoBase64 = await getBase64ImageFromURL(LOGO_URL);
    doc.addImage(logoBase64, "JPEG", 14, 10, 15, 15);
  } catch (e) {
    doc.setFillColor(190, 30, 45);
    doc.rect(14, 10, 15, 15, "F");
  }

  doc.setTextColor(190, 30, 45);
  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.text("SR-MANAGE", 32, 20);

  doc.setTextColor(40, 40, 40);
  doc.setFontSize(18);
  doc.text("Daily Collection Report", 14, 37);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Money received on ${formatPHDate(phDayStart(report.date))}`, 14, 45);
  doc.text(`Generated on: ${formatPHDate(systemNow())}`, 283, 45, { align: "right" });

  const head = { fillColor: [190, 30, 45] as [number, number, number], textColor: [255, 255, 255] as [number, number, number], fontStyle: "bold" as const };
  autoTable(doc, {
    startY: 51,
    head: [["Method", "Payments", "Amount"]],
    body: totalsByMethod(report.rows).map((t) => [t.method, String(t.count), pesos(t.amount)]),
    foot: [["Total", String(report.rows.length), pesos(sumAmounts(report.rows))]],
    headStyles: head,
    footStyles: { fillColor: [245, 245, 245], textColor: [40, 40, 40], fontStyle: "bold" },
    styles: { fontSize: 9, cellPadding: 2.5 },
    tableWidth: 140,
  });

  const after = () => (doc as any).lastAutoTable.finalY as number;
  autoTable(doc, {
    startY: after() + 8,
    head: [["Shop", "Unit", "Invoice", "For", "Method and reference", "Accepted by", "Amount"]],
    body: report.rows.length
      ? report.rows.map((r) => [
          r.shopName,
          r.unitId || "-",
          r.invoiceNumber,
          r.month,
          [r.method || NO_METHOD, r.referenceNo && `Ref ${r.referenceNo}`].filter(Boolean).join("\n"),
          r.acceptedBy || "-",
          pesos(r.amount),
        ])
      : [[{ content: "No payments were received on this day.", colSpan: 7 }]],
    headStyles: head,
    alternateRowStyles: { fillColor: [248, 248, 248] },
    styles: { fontSize: 8, cellPadding: 2.5, valign: "middle" },
    columnStyles: { 6: { halign: "right", fontStyle: "bold" } },
    // A payment is never cut across two pages.
    rowPageBreak: "avoid",
  });

  if (report.voided.length) {
    autoTable(doc, {
      startY: after() + 8,
      head: [["Voided on this day (not counted)", "Invoice", "Method and reference", "Voided by", "Reason", "Amount"]],
      body: report.voided.map((v) => [
        v.shopName,
        v.invoiceNumber,
        [v.method, v.referenceNo && `Ref ${v.referenceNo}`].filter(Boolean).join("\n") || "-",
        v.actorName || "-",
        v.reason || "-",
        pesos(v.amount),
      ]),
      headStyles: { fillColor: [90, 90, 90], textColor: [255, 255, 255], fontStyle: "bold" },
      styles: { fontSize: 8, cellPadding: 2.5, valign: "middle" },
      columnStyles: { 4: { cellWidth: 70 }, 5: { halign: "right" } },
      rowPageBreak: "avoid",
    });
  }

  // Room to count the cash and sign, on a new page if this one is full.
  let y = after() + 14;
  if (y > 170) {
    doc.addPage();
    y = 24;
  }
  doc.setFontSize(10);
  doc.setTextColor(40, 40, 40);
  doc.text("Cash counted: ______________________", 14, y);
  doc.text("Difference: ______________________", 110, y);
  doc.text("Prepared by: ______________________", 14, y + 14);
  doc.text("Checked by: ______________________", 110, y + 14);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`Page ${page} of ${pages}`, 14, 202);
    doc.text("SR Mall Property Management", 283, 202, { align: "right" });
  }

  doc.save(`SR-Collections-${report.date}.pdf`);
};
