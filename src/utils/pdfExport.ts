import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import type { ReceiptSlipData } from '../components/ReceiptSlip';
import { buildReceiptPdfFilename } from './weighingMath';

export async function exportReceiptElementToPdf(
  element: HTMLElement,
  slip: ReceiptSlipData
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
