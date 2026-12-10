// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import {
  BLACKLIST_MANAGED_LIMIT,
  blacklistAddFeedback,
  blacklistListUrl,
  blacklistNoteLabel,
} from '../blacklist-managed-view';

describe('blacklistListUrl', () => {
  it('codifica el device id', () => {
    expect(blacklistListUrl('dev_1')).toBe('/api/blacklist?device_id=dev_1');
    expect(blacklistListUrl('dev a&b')).toBe('/api/blacklist?device_id=dev%20a%26b');
  });
});

describe('blacklistAddFeedback', () => {
  it('201 confirma el alta', () => {
    const feedback = blacklistAddFeedback(201, { created: true });
    expect(feedback.ok).toBe(true);
    expect(feedback.message).toContain('próximo sync');
  });

  it('200 con duplicate no es un error', () => {
    const feedback = blacklistAddFeedback(200, { created: false, duplicate: true });
    expect(feedback.ok).toBe(false);
    expect(feedback.duplicate).toBe(true);
    expect(feedback.message).toContain('ya está en la lista');
  });

  it('409 muestra el tope con su número', () => {
    const feedback = blacklistAddFeedback(409, { error: 'blacklist_entry_limit' });
    expect(feedback.ok).toBe(false);
    expect(feedback.message).toContain(BLACKLIST_MANAGED_LIMIT.toLocaleString('es-AR'));
  });

  it('reconoce el código de tope aunque el status no sea 409', () => {
    const feedback = blacklistAddFeedback(500, { error: 'blacklist_entry_limit' });
    expect(feedback.message).toContain('tope');
  });

  it('400 explica el formato de IP/CIDR', () => {
    expect(blacklistAddFeedback(400, { error: 'bad_request' }).message).toContain('CIDR');
  });

  it('401 y 403 explican el permiso', () => {
    expect(blacklistAddFeedback(401, null).message).toContain('sesión');
    expect(blacklistAddFeedback(403, null).message).toContain('administrador');
  });

  it('un status desconocido no promete éxito', () => {
    const feedback = blacklistAddFeedback(502, null);
    expect(feedback.ok).toBe(false);
    expect(feedback.message).toContain('502');
  });
});

describe('blacklistNoteLabel', () => {
  it('usa «—» para una nota vacía', () => {
    expect(blacklistNoteLabel(null)).toBe('—');
    expect(blacklistNoteLabel('   ')).toBe('—');
  });

  it('recorta la nota', () => {
    expect(blacklistNoteLabel('  bloqueada  ')).toBe('bloqueada');
  });
});
