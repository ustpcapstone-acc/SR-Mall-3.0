/**
 * Draws the cheque-style top of a receipt PDF (browser only): a tear-off stub
 * on the left and the cheque body on the right. It only changes how a receipt
 * looks: every value is passed in by the receipt that uses it.
 */
import type { jsPDF } from "jspdf";

type RGB = [number, number, number];
const BRAND: RGB = [190, 30, 45];
const INK: RGB = [30, 30, 30];
const MUTED: RGB = [110, 110, 110];
const RULE: RGB = [150, 150, 150];

export type ChequeOptions = {
  top: number;
  /** Small square logo (JPEG data URL). A brand-red square is drawn without it. */
  logo?: string | null;
  brand: string;
  /** Line under the brand, e.g. the shop name. */
  brandNote: string;
  title: string;
  /** Lines under the title, e.g. "No. OR-0142". */
  titleLines: string[];
  /** The boxed date, e.g. "Date issued: 12/21/2026". */
  dateBox: string;
  /** Stub rows, label then value. */
  stub: [string, string][];
  stubTotal: [string, string];
  receivedFrom: string;
  amount: string;
  words: string;
  forText: string;
  receivedBy: string;
  /** The code line along the bottom. */
  code: string;
};

/** The SR Mall logo as a JPEG data URL, or null if it can't be loaded. */
export function loadChequeLogo(url = "/images/srmall-logo/sr_logo2.jpg"): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d")?.drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/jpeg"));
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const LEFT = 14;
const RIGHT = 196;
const STUB = 54;
const HEIGHT = 92;

/** Draws the cheque and returns the y just under it. */
export function drawCheque(doc: jsPDF, o: ChequeOptions) {
  const top = o.top;
  const bottom = top + HEIGHT;
  const split = LEFT + STUB;
  const bodyX = split + 7;
  const bodyRight = RIGHT - 6;
  const fit = (text: string, width: number, max = 1) => {
    const lines = doc.splitTextToSize(text || "-", width) as string[];
    if (lines.length <= max) return lines;
    const kept = lines.slice(0, max);
    kept[max - 1] = `${kept[max - 1].replace(/\s*\S*$/, "")}...`;
    return kept;
  };

  // Paper, stub tint, faint watermark.
  doc.setFillColor(252, 251, 248).setDrawColor(...RULE).setLineWidth(0.4);
  doc.roundedRect(LEFT, top, RIGHT - LEFT, HEIGHT, 3, 3, "FD");
  doc.setFillColor(245, 244, 240).rect(LEFT + 0.3, top + 0.3, STUB - 0.3, HEIGHT - 0.6, "F");
  doc.setFont("helvetica", "bold").setFontSize(30).setTextColor(244, 242, 237);
  doc.text(o.title, (bodyX + bodyRight) / 2, top + 62, { align: "center", angle: 10 });

  // Perforation between stub and cheque.
  doc.setLineDashPattern([1.4, 1.4], 0).setDrawColor(...RULE).setLineWidth(0.4);
  doc.line(split, top + 2, split, bottom - 2);
  doc.setLineDashPattern([], 0);

  // Stub.
  let y = top + 9;
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...BRAND);
  doc.text("SR Mall", LEFT + 5, y);
  y += 7;
  for (const [label, value] of o.stub) {
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
    doc.text(label, LEFT + 5, y);
    doc.setFontSize(8.5).setTextColor(...INK);
    const lines = fit(value, STUB - 9, 2);
    doc.text(lines, LEFT + 5, y + 4);
    y += 6 + lines.length * 3.8;
  }
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
  doc.text(o.stubTotal[0], LEFT + 5, bottom - 11);
  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...INK);
  doc.text(fit(o.stubTotal[1], STUB - 9), LEFT + 5, bottom - 6);

  // Cheque head: logo and brand on the left, title, number and date on the right.
  if (o.logo) doc.addImage(o.logo, "JPEG", bodyX, top + 5, 12, 12);
  else doc.setFillColor(...BRAND).rect(bodyX, top + 5, 12, 12, "F");
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(...BRAND);
  doc.text(o.brand, bodyX + 15, top + 10.5);
  doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...MUTED);
  doc.text(fit(o.brandNote, 58), bodyX + 15, top + 15);

  doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK);
  doc.text(o.title, bodyRight, top + 10, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
  o.titleLines.forEach((line, i) => doc.text(line, bodyRight, top + 14.5 + i * 3.8, { align: "right" }));
  const dateY = top + 15.5 + o.titleLines.length * 3.8;
  doc.setFontSize(8).setTextColor(...INK);
  const dateW = doc.getTextWidth(o.dateBox) + 6;
  doc.setDrawColor(...RULE).setLineWidth(0.3).roundedRect(bodyRight - dateW, dateY, dateW, 6, 1, 1, "S");
  doc.text(o.dateBox, bodyRight - 3, dateY + 4.1, { align: "right" });

  // A label over a ruled line, with the value written on the line.
  const field = (label: string, value: string, x: number, at: number, width: number, opts?: { italic?: boolean; center?: boolean; below?: boolean }) => {
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
    if (!opts?.below) doc.text(label, x, at - 5.5);
    // Long values get a smaller font before anything is cut.
    doc.setFont("helvetica", opts?.italic ? "italic" : "normal").setTextColor(...INK);
    let size = 9.5;
    doc.setFontSize(size);
    while (size > 7 && doc.getTextWidth(value || "-") > width - 2) doc.setFontSize((size -= 0.5));
    const text = fit(value, width - 2)[0];
    if (opts?.center) doc.text(text, x + width / 2, at - 1.2, { align: "center" });
    else doc.text(text, x + 1, at - 1.2);
    doc.setDrawColor(...RULE).setLineWidth(0.25).line(x, at, x + width, at);
    if (opts?.below) {
      doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
      doc.text(label, x + width / 2, at + 3.5, { align: "center" });
    }
  };

  // Received from, with the amount box beside it.
  const lineY = top + 42;
  doc.setFont("helvetica", "bold").setFontSize(11);
  const boxW = Math.max(40, doc.getTextWidth(o.amount) + 10);
  field("Received from", o.receivedFrom, bodyX, lineY, bodyRight - bodyX - boxW - 5);
  doc.setDrawColor(...INK).setLineWidth(0.6).roundedRect(bodyRight - boxW, lineY - 8, boxW, 10, 1, 1, "S");
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...INK);
  doc.text(o.amount, bodyRight - boxW / 2, lineY - 1.6, { align: "center" });

  field("The sum of", o.words, bodyX, lineY + 14, bodyRight - bodyX);
  const signW = 46;
  field("For", o.forText, bodyX, lineY + 28, bodyRight - bodyX - signW - 6);
  field("Received by", o.receivedBy, bodyRight - signW, lineY + 28, signW, { italic: true, center: true, below: true });

  // Code line.
  doc.setFont("courier", "normal").setFontSize(8.5).setTextColor(...MUTED);
  doc.text(fit(o.code, bodyRight - bodyX - o.code.length * 0.4), bodyX, bottom - 5, { charSpace: 0.4 });

  doc.setFont("helvetica", "normal").setTextColor(...INK);
  return bottom;
}
