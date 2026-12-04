// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import { queryOtSummary } from '../ot-summary';

const fixedNow = new Date('2026-11-04T12:00:00.000Z');

function fakeDb(responses: unknown[][]) {
  const execute = async (_sql: unknown) => {
    const next = responses.shift();
    return (next ?? []) as unknown;
  };
  return { execute } as never;
}

describe('queryOtSummary', () => {
  it('devuelve resumen vacío cuando no hay deviceId sin consultar la DB', async () => {
    const db = fakeDb([]);
    const result = await queryOtSummary('24h', null, db, fixedNow);
    expect(result.assets.total).toBe(0);
    expect(result.protocols).toEqual([]);
    expect(result.alerts.total).toBe(0);
    expect(result.topology).toEqual({ nodes: 0, edges: 0, truncated: { nodes: false, edges: false } });
    expect(result.edges).toEqual([]);
  });

  it('mapea filas a los campos del contrato y deriva aristas', async () => {
    const db = fakeDb([
      [{ role: 'server', cnt: '2' }, { role: 'client', cnt: '1' }],
      [{ proto: 'modbus', cnt: '3' }, { proto: 's7', cnt: '1' }],
      [{ severity: 'critical', cnt: '2' }, { severity: 'high', cnt: '1' }],
      [{ host_key: 'h1' }, { host_key: 'h2' }],
      [
        { rule_id: 'ot_new_master', evidence: { client: 'h1', server: 'h2' } },
        { rule_id: 'ot_write_outside_hours', evidence: '{"client":"h1","server":"h2"}' },
      ],
    ]);
    const result = await queryOtSummary('24h', 'dev-1', db, fixedNow);
    expect(result.assets).toEqual({ total: 3, by_role: { server: 2, client: 1 } });
    expect(result.protocols).toEqual([
      { name: 'modbus', count: 3 },
      { name: 's7', count: 1 },
    ]);
    expect(result.alerts).toEqual({ total: 3, by_severity: { critical: 2, high: 1 } });
    expect(result.topology.nodes).toBe(2);
    expect(result.topology.edges).toBe(1);
    expect(result.topology.truncated).toEqual({ nodes: false, edges: false });
    expect(result.edges).toEqual([
      { client: 'h1', server: 'h2', rule_id: 'ot_new_master', count: 2 },
    ]);
  });

  it('marca truncamiento cuando hay más nodos o aristas que el cap', async () => {
    const manyNodes = Array.from({ length: 41 }, (_, i) => ({ host_key: `n${i}` }));
    const db = fakeDb([
      [],
      [],
      [],
      manyNodes,
      [{ rule_id: 'ot_new_master', evidence: { client: 'n0', server: 'n1' } }],
    ]);
    const result = await queryOtSummary('24h', 'dev-1', db, fixedNow);
    expect(result.topology.nodes).toBe(40);
    expect(result.topology.truncated.nodes).toBe(true);
  });

  it('sanea protocolos, roles y host keys clase C', async () => {
    const db = fakeDb([
      [{ role: 'server 203.0.113.7', cnt: '2' }],
      [{ proto: 'modbus plc01.planta.local', cnt: '3' }],
      [],
      [{ host_key: 'a'.repeat(32) }, { host_key: 'b'.repeat(32) }],
      [
        { rule_id: 'ot_new_master', evidence: { client: 'a'.repeat(32), server: 'b'.repeat(32) } },
      ],
    ]);

    const result = await queryOtSummary('24h', 'dev-1', db, fixedNow);

    expect(result.assets.by_role).toEqual({ 'server [dato omitido]': 2 });
    expect(result.protocols[0].name).toBe('modbus [dato omitido]');
    expect(result.edges).toHaveLength(1);
  });

  it('sanea extremos client/server clase C en aristas', async () => {
    const db = fakeDb([
      [],
      [],
      [],
      [{ host_key: 'client 203.0.113.7' }, { host_key: 'server 10.0.0.1' }],
      [
        { rule_id: 'ot_new_master', evidence: { client: 'client 203.0.113.7', server: 'server 10.0.0.1' } },
      ],
    ]);

    const result = await queryOtSummary('24h', 'dev-1', db, fixedNow);

    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]).toMatchObject({
      client: 'client [dato omitido]',
      server: 'server [dato omitido]',
    });
    expect(JSON.stringify(result)).not.toContain('203.0.113.7');
    expect(JSON.stringify(result)).not.toContain('10.0.0.1');
  });
});