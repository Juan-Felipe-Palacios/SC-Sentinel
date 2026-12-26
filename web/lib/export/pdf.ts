// web/lib/export/pdf.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Render PDF tabular A4 horizontal con pdf-lib (JS puro, sin binarios nativos).
// Diseño: márgenes 36 pt, Helvetica 9/12 pt, 30 filas por página, encabezado
// con título/fecha UTC y pie "Página N de M".
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';

export interface PdfColumn {
  key: string;
  label: string;
  width: number;
  align?: 'left' | 'right';
}

export interface RenderPdfInput {
  title: string;
  columns: PdfColumn[];
  rows: Array<Record<string, string | number>>;
  generatedAt: Date;
}

const PAGE_WIDTH = 841.89; // A4 landscape (595.28 x 841.89)
const PAGE_HEIGHT = 595.28;
const MARGIN = 36;
const FONT_SIZE = 9;
const ROW_HEIGHT = 12;
const ROWS_PER_PAGE = 30;
const HEADER_HEIGHT = 20;
const CELL_PADDING = 4;

function toPdfText(value: string): string {
  return value
    .replace(/\r?\n/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u20ac/g, 'EUR')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[^\x20-\xff]/g, '?');
}

function fitText(font: PDFFont, raw: string, maxWidth: number): string {
  const text = toPdfText(raw);
  if (maxWidth <= 0) return '';
  if (font.widthOfTextAtSize(text, FONT_SIZE) <= maxWidth) return text;
  const ellipsis = '...';
  if (font.widthOfTextAtSize(ellipsis, FONT_SIZE) > maxWidth) return '';
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (font.widthOfTextAtSize(text.slice(0, mid) + ellipsis, FONT_SIZE) <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return text.slice(0, low) + ellipsis;
}

function formatGeneratedAt(date: Date): string {
  const iso = Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

export async function renderPdf(input: RenderPdfInput): Promise<Uint8Array> {
  const generatedAt = Number.isNaN(input.generatedAt.getTime()) ? new Date(0) : input.generatedAt;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  doc.setTitle(toPdfText(input.title));
  doc.setCreator('SC-Sentinel');
  doc.setProducer('SC-Sentinel');
  doc.setCreationDate(generatedAt);
  doc.setModificationDate(generatedAt);

  const availableWidth = PAGE_WIDTH - MARGIN * 2;
  const requestedWidth = input.columns.reduce((sum, column) => sum + column.width, 0);
  const scale = requestedWidth > availableWidth ? availableWidth / requestedWidth : 1;
  const widths = input.columns.map((column) => column.width * scale);
  const tableWidth = widths.reduce((sum, width) => sum + width, 0);
  const totalPages = Math.max(1, Math.ceil(input.rows.length / ROWS_PER_PAGE));
  const generated = formatGeneratedAt(generatedAt);

  for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
    const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    const top = PAGE_HEIGHT - MARGIN;
    const textColor = rgb(0.1, 0.12, 0.15);
    const mutedColor = rgb(0.35, 0.4, 0.46);
    const borderColor = rgb(0.75, 0.8, 0.86);

    page.drawText(fitText(bold, input.title, tableWidth - 210), {
      x: MARGIN,
      y: top - 10,
      size: 12,
      font: bold,
      color: textColor,
    });
    const generatedLabel = `Generado: ${generated}`;
    page.drawText(generatedLabel, {
      x: MARGIN + tableWidth - font.widthOfTextAtSize(generatedLabel, FONT_SIZE),
      y: top - 10,
      size: FONT_SIZE,
      font,
      color: mutedColor,
    });

    const tableTop = top - 32;
    page.drawRectangle({
      x: MARGIN,
      y: tableTop - HEADER_HEIGHT,
      width: tableWidth,
      height: HEADER_HEIGHT,
      color: rgb(0.93, 0.95, 0.98),
    });

    let colX = MARGIN;
    for (let colIndex = 0; colIndex < input.columns.length; colIndex += 1) {
      const column = input.columns[colIndex];
      const width = widths[colIndex];
      const innerWidth = Math.max(0, width - CELL_PADDING * 2);
      const label = fitText(bold, column.label, innerWidth);
      const textWidth = bold.widthOfTextAtSize(label, FONT_SIZE);
      const x = column.align === 'right'
        ? colX + width - CELL_PADDING - textWidth
        : colX + CELL_PADDING;
      page.drawText(label, {
        x,
        y: tableTop - 14,
        size: FONT_SIZE,
        font: bold,
        color: textColor,
      });
      colX += width;
    }

    const pageRows = input.rows.slice(
      pageIndex * ROWS_PER_PAGE,
      (pageIndex + 1) * ROWS_PER_PAGE
    );
    let rowTop = tableTop - HEADER_HEIGHT;
    for (const row of pageRows) {
      colX = MARGIN;
      for (let colIndex = 0; colIndex < input.columns.length; colIndex += 1) {
        const column = input.columns[colIndex];
        const width = widths[colIndex];
        const innerWidth = Math.max(0, width - CELL_PADDING * 2);
        const raw = row[column.key];
        const cell = fitText(font, raw === undefined || raw === null ? '' : String(raw), innerWidth);
        const textWidth = font.widthOfTextAtSize(cell, FONT_SIZE);
        const x = column.align === 'right'
          ? colX + width - CELL_PADDING - textWidth
          : colX + CELL_PADDING;
        page.drawText(cell, {
          x,
          y: rowTop - 9,
          size: FONT_SIZE,
          font,
          color: textColor,
        });
        colX += width;
      }
      rowTop -= ROW_HEIGHT;
    }

    const tableBottom = tableTop - HEADER_HEIGHT - ROWS_PER_PAGE * ROW_HEIGHT;
    page.drawRectangle({
      x: MARGIN,
      y: tableBottom,
      width: tableWidth,
      height: tableTop - tableBottom,
      borderColor,
      borderWidth: 0.5,
    });
    page.drawLine({
      start: { x: MARGIN, y: tableTop - HEADER_HEIGHT },
      end: { x: MARGIN + tableWidth, y: tableTop - HEADER_HEIGHT },
      thickness: 0.5,
      color: borderColor,
    });
    for (let separator = 1; separator <= ROWS_PER_PAGE; separator += 1) {
      const y = tableTop - HEADER_HEIGHT - separator * ROW_HEIGHT;
      page.drawLine({
        start: { x: MARGIN, y },
        end: { x: MARGIN + tableWidth, y },
        thickness: 0.25,
        color: rgb(0.88, 0.9, 0.93),
      });
    }

    const footer = `Página ${pageIndex + 1} de ${totalPages}`;
    page.drawText(footer, {
      x: MARGIN + tableWidth - font.widthOfTextAtSize(footer, FONT_SIZE),
      y: MARGIN / 2,
      size: FONT_SIZE,
      font,
      color: mutedColor,
    });
  }

  return doc.save();
}
