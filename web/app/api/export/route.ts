// web/app/api/export/route.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/export?metric=hosts|overview|alerts&range=1h&format=csv|xlsx|pdf
// CSV con ReadableStream (límite 10000), XLSX multi-sheet, PDF con pdf-lib (límite 2000).
// Auth como /api/query.
import { NextRequest, NextResponse } from 'next/server';
import { ExportParamsSchema } from '@/lib/schemas/export';
import { authorize, clientIp } from '@/lib/auth/resolve';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import { resolveDeviceId } from '@/lib/query/device';
import { queryOverview } from '@/lib/query/overview';
import { resolveQueryBounds } from '@/lib/query/range';
import { queryAlertsExport, queryHostsExport, queryWindowsExport, ExportTooLargeError } from '@/lib/query/export';
import { readRetentionConfig } from '@/lib/config/retention';
import { escapeCsvCell, overviewToCsv } from '@/lib/export/csv';
import { csvStreamFromRows } from '@/lib/export/stream';
import { buildXlsxBufferMulti, rowsFromAlerts, rowsFromHosts, rowsFromOverview, rowsFromWindows } from '@/lib/export/xlsx';
import { logExport } from '@/lib/export/log';
import { renderPdf } from '@/lib/export/pdf';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Límite de Hobby con Fluid compute: 300 s como máximo; 60 s es holgado para el tope de 2 000 filas.
export const maxDuration = 60;

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

function utcFilenameStamp(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 16).replace(':', '')}`;
}

export async function GET(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: true });
  if (!check.ok) return check.response;
  const { auth } = check;

  const { searchParams } = new URL(request.url);
  const parsed = ExportParamsSchema.safeParse({
    metric: searchParams.get('metric') ?? undefined,
    range: searchParams.get('range') ?? undefined,
    format: searchParams.get('format') ?? undefined,
    device_id: searchParams.get('device_id') ?? undefined,
    start: searchParams.get('start') ?? undefined,
    end: searchParams.get('end') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: parsed.error.issues[0]?.message ?? 'Invalid export params' },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const { metric, range, format, device_id } = parsed.data;
  const { exportPdfRowLimit, exportTabularRowLimit } = readRetentionConfig();

  if (format === 'pdf') {
    if (!isFeatureEnabled('FEATURE_PDF')) return featureNotFoundResponse('FEATURE_PDF');
    if (metric === 'hosts') {
      return NextResponse.json(
        { error: 'bad_request', message: 'El PDF no exporta nombres de host; usa CSV o XLSX.' },
        { status: 400, headers: noStoreHeaders }
      );
    }
  }

  const window = resolveQueryBounds(range, parsed.data.start, parsed.data.end);
  if (!window.ok) {
    return NextResponse.json(
      { error: 'bad_request', message: window.message },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const bounds = parsed.data.start && parsed.data.end ? window.bounds : undefined;

  let guestDeviceId: string | null = null;
  if (auth.role === 'guest') {
    const limit = checkGuestRequestLimit(clientIp(request));
    if (!limit.allowed) return guestRateLimitResponse(limit.retryAfterSeconds);
    if (device_id && device_id !== auth.guest.deviceId) {
      return NextResponse.json(
        { error: 'forbidden', message: 'El visitante solo puede exportar su device de demostración.' },
        { status: 403, headers: noStoreHeaders }
      );
    }
    guestDeviceId = auth.guest.deviceId;
  }

  try {
    const deviceId = auth.role === 'guest' ? guestDeviceId : await resolveDeviceId(device_id);

    if (format === 'pdf') {
      const generatedAt = new Date();
      let pdfBytes: Uint8Array;
      let rowCount: number;
      if (metric === 'alerts') {
        const result = await queryAlertsExport(range, deviceId, undefined, undefined, bounds, exportPdfRowLimit);
        rowCount = result.rows;
        pdfBytes = await renderPdf({
          title: `SC-Sentinel — Alertas (${range})`,
          columns: [
            { key: 'created_at', label: 'Creado (UTC)', width: 130 },
            { key: 'severity', label: 'Severidad', width: 70 },
            { key: 'rule_id', label: 'Regla', width: 150 },
            { key: 'title', label: 'Título', width: 320 },
            { key: 'status', label: 'Estado', width: 90 },
          ],
          rows: result.alerts.map((alert) => ({
            created_at: alert.created_at ?? '',
            severity: alert.severity,
            rule_id: alert.rule_id,
            title: alert.title,
            status: alert.status,
          })),
          generatedAt,
        });
      } else {
        const overview = await queryOverview(range, deviceId, undefined, undefined, bounds);
        rowCount = 1;
        pdfBytes = await renderPdf({
          title: `SC-Sentinel — Resumen (${range})`,
          columns: [
            { key: 'period', label: 'Periodo (UTC)', width: 300 },
            { key: 'bytes_in', label: 'Bytes in', width: 90, align: 'right' },
            { key: 'bytes_out', label: 'Bytes out', width: 90, align: 'right' },
            { key: 'packets_in', label: 'Paquetes in', width: 90, align: 'right' },
            { key: 'packets_out', label: 'Paquetes out', width: 90, align: 'right' },
            { key: 'hosts_count', label: 'Hosts', width: 70, align: 'right' },
            { key: 'alerts_count', label: 'Alertas', width: 70, align: 'right' },
          ],
          rows: [{
            period: `${overview.period.start} a ${overview.period.end}`,
            bytes_in: overview.totals.bytes_in,
            bytes_out: overview.totals.bytes_out,
            packets_in: overview.totals.packets_in,
            packets_out: overview.totals.packets_out,
            hosts_count: overview.totals.hosts_count,
            alerts_count: overview.totals.alerts_count,
          }],
          generatedAt,
        });
      }
      const filename = `sc-sentinel-${metric}-${utcFilenameStamp(generatedAt)}.pdf`;
      await logExport({ role: auth.role, deviceId, metric, range, format, rowCount, bytes: pdfBytes.byteLength });
      return new NextResponse(Buffer.from(pdfBytes), {
        status: 200,
        headers: {
          ...noStoreHeaders,
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    if (format === 'xlsx') {
      const windows = (await queryWindowsExport(range, deviceId, undefined, undefined, bounds, exportTabularRowLimit)).windows;
      let buffer: Buffer;
      let rowCount = windows.length;
      if (metric === 'hosts') {
        const hosts = (await queryHostsExport(range, deviceId, undefined, undefined, bounds, exportTabularRowLimit)).hosts;
        rowCount += hosts.length;
        buffer = buildXlsxBufferMulti({ Hosts: rowsFromHosts(hosts), Windows: rowsFromWindows(windows) });
      } else if (metric === 'alerts') {
        const alerts = (await queryAlertsExport(range, deviceId, undefined, undefined, bounds, exportTabularRowLimit)).alerts;
        rowCount += alerts.length;
        buffer = buildXlsxBufferMulti({ Alerts: rowsFromAlerts(alerts), Windows: rowsFromWindows(windows) });
      } else {
        const overview = await queryOverview(range, deviceId, undefined, undefined, bounds);
        const hosts = (await queryHostsExport(range, deviceId, undefined, undefined, bounds, exportTabularRowLimit)).hosts;
        rowCount += hosts.length;
        buffer = buildXlsxBufferMulti({
          Overview: rowsFromOverview(overview),
          Hosts: rowsFromHosts(hosts),
          Windows: rowsFromWindows(windows),
        });
      }
      const filename = `sc-sentinel-${metric}-${range}.xlsx`;
      await logExport({ role: auth.role, deviceId, metric, range, format, rowCount, bytes: buffer.byteLength });
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          ...noStoreHeaders,
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    if (metric === 'overview') {
      const csv = overviewToCsv(await queryOverview(range, deviceId, undefined, undefined, bounds));
      const csvRows = csv.length === 0 ? 0 : Math.max(0, csv.split('\n').length - (csv.endsWith('\n') ? 1 : 0) - 1);
      await logExport({ role: auth.role, deviceId, metric, range, format, rowCount: csvRows, bytes: Buffer.byteLength(csv, 'utf8') });
      return new NextResponse(csv, {
        status: 200,
        headers: {
          ...noStoreHeaders,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="sc-sentinel-overview-${range}.csv"`,
        },
      });
    }

    let header: string;
    let rows: string[];
    let rowCount = 0;
    if (metric === 'hosts') {
      const result = await queryHostsExport(range, deviceId, undefined, undefined, bounds, exportTabularRowLimit);
      rowCount = result.rows;
      header = 'host_key,ip,country,bytes_in,bytes_out,packets,risk_score,first_seen,last_seen';
      rows = result.hosts.map((h) => [h.host_key, h.ip, h.country, h.bytes_in, h.bytes_out, h.packets, h.risk_score, h.first_seen, h.last_seen].map(escapeCsvCell).join(','));
    } else {
      const result = await queryAlertsExport(range, deviceId, undefined, undefined, bounds, exportTabularRowLimit);
      rowCount = result.rows;
      header = 'id,window_id,rule_id,severity,title,created_at';
      rows = result.alerts.map((a) => [a.id, a.window_id, a.rule_id, a.severity, a.title, a.created_at].map(escapeCsvCell).join(','));
    }
    const stream = csvStreamFromRows(header, rows);
    const csvBytes = Buffer.byteLength([header, ...rows].join('\n') + '\n', 'utf8');
    await logExport({ role: auth.role, deviceId, metric, range, format, rowCount, bytes: csvBytes });
    return new NextResponse(stream, {
      status: 200,
      headers: {
        ...noStoreHeaders,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="sc-sentinel-${metric}-${range}.csv"`,
      },
    });
  } catch (error) {
    if (error instanceof ExportTooLargeError) {
      const limit = format === 'pdf' ? exportPdfRowLimit : exportTabularRowLimit;
      return NextResponse.json(
        { error: 'dataset_too_large', message: `Dataset demasiado grande, filtra por fecha (limit ${limit} filas).` },
        { status: 413, headers: noStoreHeaders }
      );
    }
    logServerError('export_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
