// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Normative query endpoint for dashboard: docs/contracts/ & spec §5.2

import { NextRequest, NextResponse } from 'next/server';
import { QueryParamsSchema } from '@/lib/schemas/query';
import { authorize, clientIp } from '@/lib/auth/resolve';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import { isFeatureEnabled } from '@/lib/config/flags';
import {
  DeviceNotFoundError,
  DeviceScopeLimitError,
  resolveDeviceId,
  resolveDeviceScope,
  type DeviceScope,
} from '@/lib/query/device';
import { queryOverview } from '@/lib/query/overview';
import { queryHosts } from '@/lib/query/hosts';
import { queryAlerts } from '@/lib/query/alerts';
import { queryHostDetail } from '@/lib/query/host-detail';
import { queryPortHeatmap } from '@/lib/query/heatmap';
import { resolveQueryBounds } from '@/lib/query/range';
import { queryHealth } from '@/lib/query/health';
import { queryOtTopology } from '@/lib/query/ot-topology';
import { queryOtSummary } from '@/lib/query/ot-summary';
import { fetchLatestInsight } from '@/lib/ai/analyze';
import { queryEvals } from '@/lib/query/evals';
import { attachHostnames } from '@/lib/dns/reverse';
import { logServerError } from '@/lib/logging/error';
import {
  isSyntheticDemoDevice,
  syntheticAlerts,
  syntheticHealth,
  syntheticTopology,
  syntheticOtSummary,
  syntheticHeatmap,
  syntheticHostDetail,
  syntheticHosts,
  syntheticInsight,
  syntheticOverview,
} from '@/lib/demo/synthetic';
import { classifyOperationalError, isUnavailableCode } from '@/lib/errors/classify';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

type SyntheticMetric = 'overview' | 'hosts' | 'alerts' | 'host' | 'heatmap' | 'health' | 'ai' | 'topology' | 'ot_summary';

/** Respuestas de la demo: deterministas y generadas en memoria, sin base. */
function syntheticResponse(
  metric: SyntheticMetric,
  range: Parameters<typeof syntheticOverview>[0],
  hostKey: string | undefined
): NextResponse {
  switch (metric) {
    case 'overview':
      return NextResponse.json(syntheticOverview(range), { status: 200, headers: noStoreHeaders });
    case 'hosts':
      return NextResponse.json(syntheticHosts(range), { status: 200, headers: noStoreHeaders });
    case 'alerts':
      return NextResponse.json(syntheticAlerts(range), { status: 200, headers: noStoreHeaders });
    case 'host':
      return NextResponse.json(syntheticHostDetail(hostKey ?? '', range), {
        status: 200,
        headers: noStoreHeaders,
      });
    case 'heatmap':
      return NextResponse.json(syntheticHeatmap(range), { status: 200, headers: noStoreHeaders });
    case 'health':
      return NextResponse.json(syntheticHealth(), { status: 200, headers: noStoreHeaders });
    case 'topology':
      return NextResponse.json(syntheticTopology(range), { status: 200, headers: noStoreHeaders });
    case 'ot_summary':
      return NextResponse.json(syntheticOtSummary(range), { status: 200, headers: noStoreHeaders });
    case 'ai':
      return NextResponse.json(syntheticInsight(), { status: 200, headers: noStoreHeaders });
  }
}

export async function GET(request: NextRequest) {
  // 1. Admin o visitante (solo lectura). El visitante queda acotado a su device.
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: true });
  if (!check.ok) return check.response;
  const { auth } = check;

  // 2. Validate params
  const { searchParams } = new URL(request.url);
  const parsed = QueryParamsSchema.safeParse({
    metric: searchParams.get('metric') ?? undefined,
    range: searchParams.get('range') ?? undefined,
    device_id: searchParams.get('device_id') ?? undefined,
    lang: searchParams.get('lang') ?? undefined,
    start: searchParams.get('start') ?? undefined,
    end: searchParams.get('end') ?? undefined,
    host_key: searchParams.get('host_key') ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: parsed.error.issues[0]?.message ?? 'Invalid query params' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  const { metric, range, device_id, lang, host_key } = parsed.data;

  // 2b. Drill-down: ventana exacta elegida con el zoom (opcional, acota el período).
  const window = resolveQueryBounds(range, parsed.data.start, parsed.data.end);
  if (!window.ok) {
    return NextResponse.json(
      { error: 'bad_request', message: window.message },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const bounds = parsed.data.start && parsed.data.end ? window.bounds : undefined;

  // 3. Guest: device fijo del token; nunca el query param. Admin: single-device v1.
  let guestDeviceId: string | null = null;
  if (auth.role === 'guest') {
    // La demo es pública: el límite se ata a la IP, no a un token renovable.
    const limit = checkGuestRequestLimit(clientIp(request));
    if (!limit.allowed) {
      return guestRateLimitResponse(limit.retryAfterSeconds);
    }
    if (device_id && device_id !== auth.guest.deviceId) {
      return NextResponse.json(
        { error: 'forbidden', message: 'El visitante solo puede consultar su device de demostración.' },
        { status: 403, headers: noStoreHeaders }
      );
    }
    guestDeviceId = auth.guest.deviceId;
  }

  try {
    // Evals es global y solo admin: no depende del scope de devices.
    if (metric === 'evals') {
      if (auth.role !== 'admin') {
        return NextResponse.json(
          { error: 'forbidden', message: 'Solo administración.' },
          { status: 403, headers: noStoreHeaders }
        );
      }
      return NextResponse.json(await queryEvals(range), { status: 200, headers: noStoreHeaders });
    }

    const multideviceEnabled = isFeatureEnabled('FEATURE_MULTIDEVICE');
    let deviceId: string | null;
    let scope: DeviceScope | null = null;
    if (auth.role === 'guest') {
      deviceId = guestDeviceId;
    } else if (multideviceEnabled) {
      scope = await resolveDeviceScope(auth.principal, device_id);
      deviceId = scope.deviceIds.length === 1 ? scope.deviceIds[0] : null;
    } else {
      deviceId = await resolveDeviceId(device_id);
    }

    // Demo pública: el visitante queda en el dataset sintético; no se consulta
    // la base ni se puede cambiar a otro device. `evals` sigue siendo solo admin.
    if (auth.role === 'guest' && isSyntheticDemoDevice(deviceId)) {
      if (metric === 'host' && !host_key) {
        return NextResponse.json(
          { error: 'bad_request', message: 'host_key es obligatorio para metric=host' },
          { status: 400, headers: noStoreHeaders }
        );
      }
      return syntheticResponse(metric, range, host_key);
    }

    // En modo agregado (>1 device) las métricas de un solo device usan el
    // device por defecto; overview/alerts/trends sí agregan todos los del scope.
    const singleDeviceId =
      scope === null
        ? deviceId
        : scope.deviceIds.length === 1
          ? scope.deviceIds[0]
          : await resolveDeviceId();

    switch (metric) {
      case 'overview':
        // Los hosts muestran nombre (DNS inverso) + IP; si la resolución falla queda la IP.
        {
          const overview = await queryOverview(
            range,
            scope ? scope.deviceIds : singleDeviceId,
            undefined,
            undefined,
            bounds
          );
          return NextResponse.json(
            {
              ...overview,
              ...(scope ? { deviceIds: scope.deviceIds, aggregate: scope.aggregate } : {}),
              top_hosts: await attachHostnames(overview.top_hosts),
            },
            { status: 200, headers: noStoreHeaders }
          );
        }
      case 'hosts':
        return NextResponse.json(await queryHosts(range, singleDeviceId, undefined, undefined, bounds), {
          status: 200,
          headers: noStoreHeaders,
        });
      case 'alerts': {
        const alerts = await queryAlerts(
          range,
          scope ? scope.deviceIds : singleDeviceId,
          undefined,
          undefined,
          undefined,
          bounds
        );
        return NextResponse.json(
          scope ? { ...alerts, deviceIds: scope.deviceIds, aggregate: scope.aggregate } : alerts,
          { status: 200, headers: noStoreHeaders }
        );
      }
      case 'host': {
        // Drill-down por host: la unidad es la ventana agregada, no la conexión.
        if (!host_key) {
          return NextResponse.json(
            { error: 'bad_request', message: 'host_key es obligatorio para metric=host' },
            { status: 400, headers: noStoreHeaders }
          );
        }
        const detail = await queryHostDetail(host_key, range, singleDeviceId, undefined, undefined, bounds);
        return NextResponse.json(detail, { status: 200, headers: noStoreHeaders });
      }
      case 'heatmap':
        return NextResponse.json(
          await queryPortHeatmap(range, singleDeviceId, undefined, undefined, bounds),
          { status: 200, headers: noStoreHeaders }
        );
      case 'topology':
        return NextResponse.json(
          await queryOtTopology(range, singleDeviceId, undefined, undefined, bounds),
          { status: 200, headers: noStoreHeaders }
        );
      case 'ot_summary':
        return NextResponse.json(
          await queryOtSummary(range, singleDeviceId, undefined, undefined, bounds),
          { status: 200, headers: noStoreHeaders }
        );
      case 'health':
        return NextResponse.json(await queryHealth(singleDeviceId), {
          status: 200,
          headers: noStoreHeaders,
        });
      case 'ai': {
        // AI insights (§5.2, D10): último insight del device en el idioma pedido;
        // {} cuando todavía no hay análisis en ese idioma.
        const insight = singleDeviceId ? await fetchLatestInsight(singleDeviceId, lang) : null;
        return NextResponse.json(insight ?? {}, { status: 200, headers: noStoreHeaders });
      }
    }
  } catch (error) {
    if (error instanceof DeviceScopeLimitError) {
      return NextResponse.json(
        { error: 'bad_request', message: 'device_scope_limit' },
        { status: 400, headers: noStoreHeaders }
      );
    }
    if (error instanceof DeviceNotFoundError) {
      return NextResponse.json(
        { error: 'not_found', message: 'device_not_found' },
        { status: 404, headers: noStoreHeaders }
      );
    }
    const code = classifyOperationalError(error);
    logServerError('query_failed', error, { code });
    // Cuerpo público genérico: el código operativo solo va al log.
    return NextResponse.json(
      { error: 'data_unavailable' },
      { status: isUnavailableCode(code) ? 503 : 500, headers: noStoreHeaders }
    );
  }
}
