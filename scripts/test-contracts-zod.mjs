// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Test Zod contracts, auth, and rate-limiting against official contract fixtures

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const validExamplePath = path.join(root, 'docs/contracts/examples/ingest-request.valid.json');
const invalidExamplePath = path.join(root, 'docs/contracts/examples/ingest-request.invalid.json');

const validData = JSON.parse(fs.readFileSync(validExamplePath, 'utf8'));
const invalidData = JSON.parse(fs.readFileSync(invalidExamplePath, 'utf8'));

test('Ingest Pipeline Validation & Auth Tests', async (t) => {
  const { IngestEnvelopeSchema } = await import('../web/lib/schemas/ingest.ts');
  const { hashToken } = await import('../web/lib/auth/token.ts');
  const { checkRateLimit } = await import('../web/lib/rate-limit/ingest.ts');

  await t.test('Valid contract example passes Zod schema', () => {
    const result = IngestEnvelopeSchema.safeParse(validData);
    assert.equal(result.success, true, `Validation failed: ${JSON.stringify(result.error?.issues)}`);
  });

  await t.test('Envelope sin device.hostname valida (clase C no sale del nodo)', () => {
    const withoutHostname = structuredClone(validData);
    delete withoutHostname.device.hostname;
    const result = IngestEnvelopeSchema.safeParse(withoutHostname);
    assert.equal(
      result.success,
      true,
      `Validation failed: ${JSON.stringify(result.error?.issues)}`
    );
    assert.equal(result.data.device.hostname, undefined);

    // El resto de la identidad sigue siendo obligatorio.
    const missingId = structuredClone(withoutHostname);
    delete missingId.device.id;
    assert.equal(IngestEnvelopeSchema.safeParse(missingId).success, false);
  });

  await t.test('Invalid contract example fails Zod schema with proper errors', () => {
    const result = IngestEnvelopeSchema.safeParse(invalidData);
    assert.equal(result.success, false, 'Expected validation to fail for invalid contract');
    assert.ok(result.error.issues.length > 0);

    const issuesPaths = result.error.issues.map((i) => i.path.join('.'));
    // Verify that duration_ms, bytes_in, risk_score, port, protocol, country are caught
    assert.ok(issuesPaths.some((p) => p.includes('duration_ms')));
    assert.ok(issuesPaths.some((p) => p.includes('top_hosts')));
    assert.ok(issuesPaths.some((p) => p.includes('top_ports')));
  });

  await t.test('Gzip compression roundtrip matches contract limits', () => {
    const jsonStr = JSON.stringify(validData);
    const uncompressedBuffer = Buffer.from(jsonStr);
    assert.ok(uncompressedBuffer.length < 512 * 1024, 'Uncompressed exceeds 512 KB limit');

    const compressed = zlib.gzipSync(uncompressedBuffer);
    assert.ok(compressed.length < 128 * 1024, 'Compressed exceeds 128 KB limit');

    const decompressed = zlib.gunzipSync(compressed);
    assert.equal(decompressed.toString('utf8'), jsonStr);
  });

  await t.test('Token SHA-256 hash function is deterministic and matches specs', () => {
    const token = 'sc_device_token_secret_12345';
    const hash1 = hashToken(token);
    const hash2 = hashToken(token);
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64, 'SHA-256 hex string must be 64 characters long');
  });

  await t.test('Rate limiter permits burst and drains correctly', () => {
    const testKey = 'test_device_' + Date.now();
    // Burst capacity 5
    for (let i = 0; i < 5; i++) {
      const res = checkRateLimit(testKey, 60, 5);
      assert.equal(res.allowed, true, `Request ${i} should be allowed`);
    }
    // 6th request should exceed burst capacity
    const exceeded = checkRateLimit(testKey, 60, 5);
    assert.equal(exceeded.allowed, false, 'Should be rate limited after burst');
    assert.ok(exceeded.retryAfterSeconds && exceeded.retryAfterSeconds > 0);
  });
});

// --- Contrato `ot` (M6, E2): los 4 fixtures de docs/contracts/examples/ ---
const examplesDir = path.join(root, 'docs/contracts/examples');
const readExample = (name) =>
  JSON.parse(fs.readFileSync(path.join(examplesDir, name), 'utf8'));
const issuePaths = (result) => result.error.issues.map((i) => i.path.join('.'));

test('Contrato totals (Fase 4, ADR-0031): opcional y compatible', async (t) => {
  const { WindowSnapshotSchema } = await import('../web/lib/schemas/ingest.ts');

  await t.test('snapshot con totals valida', () => {
    const result = WindowSnapshotSchema.safeParse(readExample('snapshot-with-totals.json'));
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
    assert.deepEqual(result.data.totals, { bytes_in: 1500, bytes_out: 700, packets: 42 });
  });

  await t.test('snapshot sin totals sigue validando (agente anterior)', () => {
    const result = WindowSnapshotSchema.safeParse(readExample('snapshot-without-totals.json'));
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
    assert.equal(result.data.totals, undefined);
  });

  await t.test('totals rechaza negativos y campos faltantes', () => {
    const negative = readExample('snapshot-with-totals.json');
    negative.totals.bytes_in = -1;
    assert.equal(WindowSnapshotSchema.safeParse(negative).success, false);

    const missing = readExample('snapshot-with-totals.json');
    delete missing.totals.packets;
    assert.equal(WindowSnapshotSchema.safeParse(missing).success, false);
  });
});

test('Contrato anomaly_candidate (Fase 10, ADR-0038): opcional y acotado', async (t) => {
  const { WindowSnapshotSchema } = await import('../web/lib/schemas/ingest.ts');

  await t.test('snapshot con candidato válido pasa', () => {
    const result = WindowSnapshotSchema.safeParse(readExample('snapshot-with-anomaly.json'));
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
    assert.equal(result.data.anomaly_candidate?.baseline.hours, 168);
    assert.equal(result.data.anomaly_candidate?.signals.length, 1);
  });

  await t.test('snapshot sin candidato sigue validando y rechaza campos extra', () => {
    assert.equal(WindowSnapshotSchema.safeParse(readExample('snapshot-with-totals.json')).success, true);
    const invalid = readExample('snapshot-with-anomaly.json');
    invalid.anomaly_candidate.extra = true;
    assert.equal(WindowSnapshotSchema.safeParse(invalid).success, false);
    const badHours = readExample('snapshot-with-anomaly.json');
    badHours.anomaly_candidate.baseline.hours = 24;
    assert.equal(WindowSnapshotSchema.safeParse(badHours).success, false);
    const badSignal = readExample('snapshot-with-anomaly.json');
    badSignal.anomaly_candidate.signals[0].field = 'hostname';
    assert.equal(WindowSnapshotSchema.safeParse(badSignal).success, false);
  });
});

test('Contrato device-inventory (2.5, ADR-0043): opcional, aditivo y acotado', async (t) => {
  const { WindowSnapshotSchema, DeviceBlockSchema } = await import(
    '../web/lib/schemas/ingest.ts'
  );

  await t.test('snapshot sin devices (agente 0.1.19) sigue validando', () => {
    const result = WindowSnapshotSchema.safeParse(readExample('snapshot-no-inventory.json'));
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
    assert.equal(result.data.devices, undefined);
  });

  await t.test('snapshot con devices válido pasa el core y la segunda pasada', () => {
    const fixture = readExample('snapshot-with-inventory.json');
    const core = WindowSnapshotSchema.safeParse(fixture);
    assert.equal(core.success, true, JSON.stringify(core.error?.issues));
    const block = DeviceBlockSchema.safeParse(fixture.devices);
    assert.equal(block.success, true, JSON.stringify(block.error?.issues));
    assert.equal(block.data.devices.length, 2);
    assert.equal(block.data.truncated, false);
  });

  await t.test('devices malformado NO da 4xx: el core pasa y la segunda pasada falla', () => {
    const fixture = readExample('snapshot-with-inventory.json');
    fixture.devices.devices[0].device_key = 'no-es-hex';
    assert.equal(WindowSnapshotSchema.safeParse(fixture).success, true);
    assert.equal(DeviceBlockSchema.safeParse(fixture.devices).success, false);
  });

  await t.test('reject se filtra en la nube sin 4xx', () => {
    const fixture = readExample('snapshot-with-inventory.json');
    fixture.devices.devices[0].os_confidence = 'reject';
    const result = DeviceBlockSchema.safeParse(fixture.devices);
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
    assert.equal(result.data.devices.length, 1);
  });
});

test('Contrato ot (M6 E2): fixtures contra WindowSnapshotSchema', async (t) => {
  const { WindowSnapshotSchema, OtBlockSchema } = await import('../web/lib/schemas/ingest.ts');

  await t.test('0.1.8 sin ot sigue validando: el campo es opcional', () => {
    const result = WindowSnapshotSchema.safeParse(readExample('snapshot-0.1.8-no-ot.json'));
    assert.equal(
      result.success,
      true,
      `Validation failed: ${JSON.stringify(result.error?.issues)}`
    );
    assert.equal(result.data.ot, undefined);
  });

  await t.test('bloque ot válido pasa el core y la segunda pasada (E7)', () => {
    const fixture = readExample('snapshot-ot-valid.json');
    assert.equal(WindowSnapshotSchema.safeParse(fixture).success, true);
    const ot = OtBlockSchema.safeParse(fixture.ot);
    assert.equal(ot.success, true, `Validation failed: ${JSON.stringify(ot.error?.issues)}`);
    assert.equal(ot.data.events.length, 2);
    assert.equal(ot.data.events[0].rule, 'ot_new_master');
    assert.equal(ot.data.protocols[0].name, 'modbus');
    assert.equal(ot.data.endpoints[0].port, 502);
    assert.equal(ot.data.truncated, false);
  });

  await t.test('bloque ot malformado NO da 4xx: el core pasa y la segunda pasada falla', () => {
    const fixture = readExample('snapshot-ot-malformed.json');
    assert.equal(
      WindowSnapshotSchema.safeParse(fixture).success,
      true,
      'el core debe aceptar el bloque ot aunque sea inválido'
    );
    const result = OtBlockSchema.safeParse(fixture.ot);
    assert.equal(result.success, false);
    const paths = issuePaths(result);
    for (const expected of [
      'engine',
      'capture_mode',
      'truncated',
      'events.0.protocol',
      'events.0.confidence',
      'events.0.evidence',
      'endpoints.0.port',
    ]) {
      assert.ok(
        paths.includes(expected),
        `falta el error en ${expected}: ${JSON.stringify(paths)}`
      );
    }
    assert.ok(
      paths.some((p) => p.startsWith('events.0')),
      `el evento inválido debe señalar su ruta: ${JSON.stringify(paths)}`
    );
  });

  await t.test('bloque ot oversize falla sólo por los topes 8/6/16', () => {
    const fixture = readExample('snapshot-ot-oversize.json');
    assert.equal(fixture.ot.events.length, 9);
    assert.equal(fixture.ot.protocols.length, 7);
    assert.equal(fixture.ot.endpoints.length, 17);

    assert.equal(WindowSnapshotSchema.safeParse(fixture).success, true);
    const result = OtBlockSchema.safeParse(fixture.ot);
    assert.equal(result.success, false);
    const paths = issuePaths(result);
    assert.ok(paths.includes('events'), JSON.stringify(paths));
    assert.ok(paths.includes('protocols'), JSON.stringify(paths));
    assert.ok(paths.includes('endpoints'), JSON.stringify(paths));
    assert.equal(
      result.error.issues.length,
      3,
      `sólo deben fallar los topes: ${JSON.stringify(paths)}`
    );
  });
});
