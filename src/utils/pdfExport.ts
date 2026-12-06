import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import type { ReceiptSlipData } from '../components/ReceiptSlip';
import type { PaperSizeOption } from '../types/kanta';
import { buildReceiptPdfFilename } from './weighingMath';

export async function exportReceiptElementToPdf(
  element: HTMLElement,
  slip: ReceiptSlipData,
  paperSize: PaperSizeOption = 'A4'
): Promise<string> {
  const filename = buildReceiptPdfFilename(slip.serialNo, slip.vehicleNumber);

  if (typeof document !== 'undefined' && 'fonts' in document) {
    await document.fonts.ready;
  }

  const dataUrl = await toPng(element, {
    pixelRatio: 3,
    backgroundColor: '#ffffff',
    cacheBust: false,
  });

  if (paperSize === 'Half-A4') {
    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: [210, 95],
      compress: true,
    });
    pdf.addImage(dataUrl, 'PNG', 0, 0, 210, 95, undefined, 'FAST');
    pdf.save(filename);
    return filename;
  }

  if (paperSize === 'A5') {
    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a5',
      compress: true,
    });
    const width = 200;
    const height = (width * 95) / 210;
    pdf.addImage(dataUrl, 'PNG', 5, 10, width, height, undefined, 'FAST');
    pdf.save(filename);
    return filename;
  }

  if (paperSize === 'Letter') {
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'letter',
      compress: true,
    });
    const width = 196;
    const height = (width * 95) / 210;
    pdf.addImage(dataUrl, 'PNG', 10, 10, width, height, undefined, 'FAST');
    pdf.save(filename);
    return filename;
  }

  // Default: A4 (210 x 297 mm)
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  const width = 194;
  const height = (width * 95) / 210;
  pdf.addImage(dataUrl, 'PNG', 8, 8, width, height, undefined, 'FAST');
  pdf.save(filename);
  return filename;
}
