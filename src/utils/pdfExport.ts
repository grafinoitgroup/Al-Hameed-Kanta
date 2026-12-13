import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import type { ReceiptSlipData } from '../components/ReceiptSlip';
import type { PaperSizeOption } from '../types/kanta';
import { buildReceiptPdfFilename } from './weighingMath';

const URDU_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const FONT_EMBED_URL_REGEX = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
const FONT_FACE_BLOCK_REGEX = /@font-face\s*\{[^}]*\}/gi;

let cachedFontEmbedCss: string | null = null;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode font blob as data URL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function isValidFontResponse(res: Response, url: string): boolean {
  if (!res.ok) return false;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (
    contentType.includes('text/html') ||
    contentType.includes('application/json') ||
    contentType.includes('text/plain') ||
    contentType.includes('xml')
  ) {
    return false;
  }
  if (
    contentType.includes('font') ||
    contentType.includes('octet-stream') ||
    contentType.includes('woff') ||
    contentType.includes('truetype') ||
    contentType.includes('opentype')
  ) {
    return true;
  }
  return /\.(woff2?|ttf|otf|eot)(\?|$)/i.test(url);
}

async function inlineFontFaceBlock(block: string, baseUrl: string): Promise<string | null> {
  const matches = Array.from(block.matchAll(FONT_EMBED_URL_REGEX));
  if (matches.length === 0) return null;

  let result = block;
  let embeddedAny = false;

  for (const match of matches) {
    const fullMatch = match[0];
    const rawUrl = match[2].trim();

    if (rawUrl.startsWith('data:')) {
      if (rawUrl.startsWith('data:text/html')) return null;
      embeddedAny = true;
      continue;
    }

    try {
      const resolvedUrl = new URL(rawUrl, baseUrl).href;
      const res = await fetch(resolvedUrl, { mode: 'cors', credentials: 'omit' });
      if (!isValidFontResponse(res, resolvedUrl)) {
        return null;
      }
      const dataUrl = await blobToDataUrl(await res.blob());
      result = result.replace(fullMatch, `url("${dataUrl}")`);
      embeddedAny = true;
    } catch {
      return null;
    }
  }

  return embeddedAny ? result : null;
}

async function buildVerifiedFontEmbedCss(): Promise<string> {
  if (cachedFontEmbedCss) {
    return cachedFontEmbedCss;
  }

  if (typeof document === 'undefined') {
    return '';
  }

  const fontLinks = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]')
  )
    .map((link) => link.href)
    .filter(Boolean);

  if (fontLinks.length === 0) {
    return '';
  }

  const allBlocks: Array<{ block: string; baseUrl: string }> = [];

  for (const href of fontLinks) {
    try {
      const res = await fetch(href, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) continue;
      const cssText = await res.text();
      const blocks = cssText.match(FONT_FACE_BLOCK_REGEX) ?? [];
      for (const block of blocks) {
        allBlocks.push({ block, baseUrl: href });
      }
    } catch {
      // Ignore unreachable remote stylesheet when offline
    }
  }

  if (allBlocks.length === 0) {
    return '';
  }

  const embeddedBlocks = await Promise.all(
    allBlocks.map(({ block, baseUrl }) => inlineFontFaceBlock(block, baseUrl))
  );

  const validCss = embeddedBlocks.filter((b): b is string => Boolean(b)).join('\n');
  if (validCss) {
    cachedFontEmbedCss = validCss;
  }
  return validCss;
}

function hasDirectUrduText(el: Element): boolean {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE && URDU_CHAR_REGEX.test(child.textContent ?? '')) {
      return true;
    }
  }
  return false;
}

function enforceUrduCaptureStyles(root: HTMLElement): () => void {
  const saved: Array<{
    el: HTMLElement | SVGElement;
    fontFamily: string;
    letterSpacing: string;
  }> = [];

  const nodes = [root, ...Array.from(root.querySelectorAll('*'))];

  for (const node of nodes) {
    if (!(node instanceof HTMLElement || node instanceof SVGElement)) continue;
    if (node.getAttribute('dir') === 'ltr' && node !== root) continue;

    const isUrduElement =
      node.classList.contains('font-urdu') ||
      node.getAttribute('dir') === 'rtl' ||
      node.getAttribute('direction') === 'rtl' ||
      hasDirectUrduText(node);

    if (!isUrduElement) continue;

    saved.push({
      el: node,
      fontFamily: node.style.fontFamily,
      letterSpacing: node.style.letterSpacing,
    });

    node.style.fontFamily = "'Noto Nastaliq Urdu', serif";
    node.style.letterSpacing = '0px';
  }

  return () => {
    for (const item of saved) {
      item.el.style.fontFamily = item.fontFamily;
      item.el.style.letterSpacing = item.letterSpacing;
    }
  };
}

async function ensureReceiptFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return;
  }

  try {
    await Promise.allSettled([
      document.fonts.load('400 16px "Noto Nastaliq Urdu"'),
      document.fonts.load('700 16px "Noto Nastaliq Urdu"'),
      document.fonts.load('400 16px "Inter"'),
      document.fonts.load('700 16px "Inter"'),
    ]);
    await document.fonts.ready;
  } catch {
    // Proceed gracefully if offline
  }
}

export async function exportReceiptElementToPdf(
  element: HTMLElement,
  slip: ReceiptSlipData,
  paperSize: PaperSizeOption = 'A4'
): Promise<string> {
  const filename = buildReceiptPdfFilename(slip.serialNo, slip.vehicleNumber);

  await ensureReceiptFontsLoaded();
  const fontEmbedCSS = await buildVerifiedFontEmbedCss();

  const restoreUrduStyles = enforceUrduCaptureStyles(element);
  let dataUrl: string;

  try {
    dataUrl = await toPng(element, {
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      cacheBust: false,
      fetchRequestInit: { mode: 'cors', credentials: 'omit' },
      ...(fontEmbedCSS ? { fontEmbedCSS } : { skipFonts: true }),
    });
  } finally {
    restoreUrduStyles();
  }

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
