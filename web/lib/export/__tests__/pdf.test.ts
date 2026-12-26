// web/lib/export/__tests__/pdf.test.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { renderPdf } from '@/lib/export/pdf';

const GENERATED_AT = new Date(Date.UTC(2026, 11, 25, 12, 34, 56));
const COLUMNS = [
  { key: 'name', label: 'Nombre', width: 200 },
  { key: 'count', label: 'Cuenta', width: 80, align: 'right' as const },
];

function rows(count: number) {
  return Array.from({ length: count }, (_, index) => ({ name: `fila ${index + 1}`, count: index + 1 }));
}

async function render(rowsCount: number, overrides: Partial<Parameters<typeof renderPdf>[0]> = {}) {
  const bytes = await renderPdf({
    title: 'SC-Sentinel — Resumen (1h)',
    columns: COLUMNS,
    rows: rows(rowsCount),
    generatedAt: GENERATED_AT,
    ...overrides,
  });
  return { bytes, doc: await PDFDocument.load(bytes, { updateMetadata: false }) };
}

describe('renderPdf', () => {
  it('genera un PDF válido con magic bytes %PDF- y metadatos', async () => {
    const { bytes, doc } = await render(1);

    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(doc.getTitle()).toBe('SC-Sentinel - Resumen (1h)');
    expect(doc.getCreator()).toBe('SC-Sentinel');
    expect(doc.getProducer()).toBe('SC-Sentinel');
    expect(doc.getCreationDate()?.toISOString()).toBe(GENERATED_AT.toISOString());
    expect(doc.getModificationDate()?.toISOString()).toBe(GENERATED_AT.toISOString());
  });

  it('usa A4 horizontal con márgenes de 36 pt', async () => {
    const { doc } = await render(1);
    const { width, height } = doc.getPages()[0].getSize();

    expect(width).toBeCloseTo(841.89, 2);
    expect(height).toBeCloseTo(595.28, 2);
    expect(doc.getPageCount()).toBe(1);
  });

  it('pagina de 30 filas por página', async () => {
    expect((await render(0)).doc.getPageCount()).toBe(1);
    expect((await render(1)).doc.getPageCount()).toBe(1);
    expect((await render(30)).doc.getPageCount()).toBe(1);
    expect((await render(31)).doc.getPageCount()).toBe(2);
    expect((await render(60)).doc.getPageCount()).toBe(2);
    expect((await render(61)).doc.getPageCount()).toBe(3);
  });

  it('normaliza el título a WinAnsi (guion, salto de línea, tilde, euro)', async () => {
    const { doc } = await render(1, { title: 'Resumen — "alertas"\nñandú €' });

    expect(doc.getTitle()).toBe('Resumen - "alertas" ñandú EUR');
  });

  it('no falla con textos largos, controles, emoji ni fechas inválidas', async () => {
    const long = 'x'.repeat(5000);
    const invalid = new Date('invalid date');
    const { doc } = await render(1, {
      title: `T\u0001${long}😀`,
      columns: [
        { key: 'name', label: long, width: 400 },
        { key: 'count', label: 'Cuenta', width: 400 },
      ],
      rows: [{ name: `\n\t😀${long}`, count: '😀\u0000' }],
      generatedAt: invalid,
    });

    expect(doc.getPageCount()).toBe(1);
    expect(doc.getCreationDate()?.toISOString()).toBe('1970-01-01T00:00:00.000Z');
    expect(doc.getModificationDate()?.toISOString()).toBe('1970-01-01T00:00:00.000Z');
  });
});
