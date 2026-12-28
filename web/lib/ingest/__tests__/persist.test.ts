// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Fija el comportamiento del que dependen el route y el agente: una sola
// transacción, ids deterministas y replay idempotente (ADR-0015).

import { afterEach, describe, expect, it } from 'vitest';
import { buildPersistStatements, stableId, type PersistInput, type SqlTag } from '../persist';

interface Captured {
  text: string;
  values: unknown[];
}

function fakeSql() {
  const captured: Captured[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = { text: strings.join('?').replace(/\s+/g, ' ').trim(), values };
    captured.push(statement);
    return statement;
  }) as unknown as SqlTag;
  return { sql, captured };
}

function baseInput(overrides: Partial<PersistInput> = {}): PersistInput {
  return {
    deviceId: 'dev_1',
    windowId: 'win_1',
    payloadHash: 'a'.repeat(64),
    start: new Date('2026-11-12T20:00:00.000Z'),
    end: new Date('2026-11-12T20:00:30.000Z'),
    sequence: 7,
    snapshot: { top_hosts: [] },
    hostStats: [],
    alerts: [],
    health: {
      captureStatus: 'running',
      packetsSeen: 10,
      packetsDropped: 0,
      parseErrors: 0,
      queueDepth: 1,
      spoolBytes: 0,
      collectorPacketsReceived: 10,
      collectorPacketsDropped: 0,
      collectorParseErrors: 0,
      collectorTemplatesCached: 3,
      collectorFlowsNormalized: 4,
      lastError: null,
      otAssetsCount: null,
      otProtocols: null,
      otEventsCount: null,
      blacklistEntries: null,
    },
    promoteToActive: false,
    ...overrides,
  };
}

describe('buildPersistStatements', () => {
  it('emite batch, ventana, agent_health y devices en una sola lista', () => {
    const { sql, captured } = fakeSql();
    const statements = buildPersistStatements(sql, baseInput());

    expect(statements).toHaveLength(5);
    expect(captured[0].text).toContain('INSERT INTO ingest_batches');
    expect(captured[0].text).toContain('ON CONFLICT DO NOTHING');
    expect(captured[0].text).toContain('RETURNING id');
    expect(captured[1].text).toContain('INSERT INTO flow_windows');
    // El RETURNING de la ventana decide `processed` vs `duplicate` en el route.
    expect(captured[1].text).toContain('RETURNING id');
    // agent_health siempre se escribe: era el insert que fallaba y dejaba la
    // ventana huérfana con un 500 en cada intento.
    const healthInsert = captured.find((s) => s.text.includes('INSERT INTO agent_health'));
    expect(healthInsert?.text).toContain('blacklist_entries');
    const devicesUpdate = captured.find((s) =>
      s.text.includes('UPDATE devices SET last_seen_at = now()')
    );
    expect(devicesUpdate?.text).not.toContain('status');
    // El ledger del batch se cierra con `processed` o `duplicate` (M1).
    const batchUpdate = captured.find((s) => s.text.includes('UPDATE ingest_batches'));
    expect(batchUpdate?.text).toContain("'duplicate'");
    expect(batchUpdate?.text).toContain("'processed'");
  });

  it('promueve el device a active solo en el primer ingest', () => {
    const { sql, captured } = fakeSql();
    buildPersistStatements(sql, baseInput({ promoteToActive: true }));
    const devicesUpdate = captured.find((s) =>
      s.text.includes('UPDATE devices SET last_seen_at = now()')
    );
    expect(devicesUpdate?.text).toContain("status = 'active'");
  });

  it('usa ids deterministas: la misma ventana reenviada es un no-op', () => {
    const first = fakeSql();
    const second = fakeSql();
    buildPersistStatements(first.sql, baseInput());
    buildPersistStatements(second.sql, baseInput());

    expect(first.captured.map((s) => s.text)).toEqual(second.captured.map((s) => s.text));
    expect(first.captured.map((s) => s.values)).toEqual(second.captured.map((s) => s.values));
    expect(first.captured[0].values[0]).toBe(stableId('bat', 'dev_1', 'win_1'));
  });

  it('incluye host_stats y alerts con ids estables y plazos de SLA', () => {
    const { sql, captured } = fakeSql();
    buildPersistStatements(
      sql,
      baseInput({
        hostStats: [
          {
            hostKey: 'api.ejemplo.com',
            ipDisplay: null,
            bytesIn: 100,
            bytesOut: 200,
            packets: 3,
            country: 'ES',
            riskScore: 42,
          },
        ],
        alerts: [
          {
            ruleId: 'cloud_heuristic',
            severity: 'high',
            title: 'Riesgo alto',
            description: 'muchos SYNs',
            evidence: { score: 80 },
          },
        ],
      })
    );

    const hostInsert = captured.find((s) => s.text.includes('INSERT INTO host_stats'));
    expect(hostInsert?.values[0]).toBe(stableId('hst', 'win_1', 'api.ejemplo.com', ''));

    const alertInsert = captured.find((s) => s.text.includes('INSERT INTO alerts'));
    expect(alertInsert?.values[0]).toBe(stableId('alt', 'win_1', 'cloud_heuristic', 'Riesgo alto'));
    expect(alertInsert?.text).toContain('device_id');
    expect(alertInsert?.values[2]).toBe('dev_1');
    // SLA desde el inicio de la ventana: 4 h para severidad high.
    expect(alertInsert?.values).toContain(new Date('2026-11-13T00:00:00.000Z').toISOString());
    expect(alertInsert?.text).toContain('ON CONFLICT DO NOTHING');
  });

  it('incluye asn_stats con id estable por ventana+ASN y replay idempotente', () => {
    const { sql, captured } = fakeSql();
    const asnStats = [
      { asn: 15169, asnOrg: 'Google LLC', bytes: 900, hosts: 2 },
      { asn: 0, asnOrg: null, bytes: 10, hosts: 1 },
    ];
    const input = baseInput({ asnStats });
    buildPersistStatements(sql, input);

    const asnInserts = captured.filter((s) => s.text.includes('INSERT INTO asn_stats'));
    expect(asnInserts).toHaveLength(2);
    expect(asnInserts[0].values[0]).toBe(stableId('asn', 'win_1', 15169));
    // window_id es la subconsulta al window_id canónico de flow_windows (H1).
    expect(asnInserts[0].values[1]).toMatchObject({
      text: expect.stringContaining('SELECT fw.window_id FROM flow_windows'),
    });
    expect(asnInserts[0].values[2]).toBe(15169);
    expect(asnInserts[0].values[3]).toBe('Google LLC');
    expect(asnInserts[0].text).toContain('ON CONFLICT DO NOTHING');
    // ASN 0 (sin base cargada) se persiste igual: distingue tráfico LAN.
    expect(asnInserts[1].values[2]).toBe(0);
    expect(asnInserts[1].values[3]).toBeNull();

    // El replay de la misma ventana emite EXACTAMENTE las mismas sentencias.
    const replay = fakeSql();
    buildPersistStatements(replay.sql, input);
    expect(replay.captured.map((s) => s.text)).toEqual(captured.map((s) => s.text));
    expect(replay.captured.map((s) => s.values)).toEqual(captured.map((s) => s.values));
  });

  it('no emite asn_stats cuando el agente no envía top_asns (opcional)', () => {
    const { sql, captured } = fakeSql();
    buildPersistStatements(sql, baseInput());
    expect(captured.some((s) => s.text.includes('INSERT INTO asn_stats'))).toBe(false);
  });

  describe('productor SIEM alert.created', () => {
    afterEach(() => {
      delete process.env.FEATURE_SIEM;
      delete process.env.SIEM_TRANSPORT;
    });

    it('con FEATURE_SIEM encola en la misma transacción con guarda de tope y payload clase B', () => {
      process.env.FEATURE_SIEM = '1';
      const { sql, captured } = fakeSql();
      buildPersistStatements(
        sql,
        baseInput({
          alerts: [
            {
              ruleId: 'beaconing',
              severity: 'high',
              title: 'Beacon',
              description: 'periodicidad',
              evidence: { device_id: 'dev_leak', ip: '203.0.113.9' },
            },
          ],
        })
      );
      const insert = captured.find((s) => s.text.includes('INSERT INTO siem_outbox'));
      expect(insert).toBeDefined();
      expect(insert?.text).toContain('SELECT');
      expect(insert?.text).toContain('FROM siem_outbox) <');
      expect(insert?.values).toContain('dev_1');
      const payload = JSON.parse(String(insert?.values[0])) as Record<string, unknown>;
      expect(payload).toEqual({
        type: 'alert.created',
        severity: 'high',
        event_type: 'beaconing',
        count: 1,
        window_start: '2026-11-12T20:00:00.000Z',
      });
    });

    it('con FEATURE_SIEM apagada no emite inserts SIEM', () => {
      const { sql, captured } = fakeSql();
      buildPersistStatements(
        sql,
        baseInput({
          alerts: [
            {
              ruleId: 'beaconing',
              severity: 'high',
              title: 'Beacon',
              description: 'periodicidad',
              evidence: null,
            },
          ],
        })
      );
      expect(captured.some((s) => s.text.includes('INSERT INTO siem_outbox'))).toBe(false);
    });
  });
});
