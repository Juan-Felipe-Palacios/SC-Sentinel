import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatLlmMessage } from '../types';
import {
  ChatLlmError,
  describeChatFailure,
  estimateTokens,
  resolveChatModelPlan,
  streamChatCompletion,
} from '../llm';
import {
  isCooling,
  isModelCooling,
  markRateLimited,
  resetRateLimits,
} from '@/lib/ai/rate-limit';

const messages: ChatLlmMessage[] = [
  { role: 'system', content: 'Sos un asistente.' },
  { role: 'user', content: '¿Qué host domina?' },
];

function sseStream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

const OK_SSE = [
  'data: {"choices":[{"delta":{"content":"Hola"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":" mundo"}}]}\n\n',
  'data: {"usage":{"total_tokens":42}}\n\n',
  'data: [DONE]\n\n',
].join('');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetRateLimits();
});

describe('streamChatCompletion', () => {
  it('emite deltas y tokens de uso desde un stream OpenAI-compatible', async () => {
    const fetchImpl = vi.fn(async () => new Response(sseStream(OK_SSE), { status: 200 }));

    const chunks = [];
    for await (const chunk of streamChatCompletion(messages, {
      provider: 'groq',
      models: ['test-model'],
      apiKey: 'test-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })) {
      chunks.push(chunk);
    }

    expect(
      chunks
        .filter((chunk) => chunk.type === 'delta')
        .map((chunk) => (chunk.type === 'delta' ? chunk.text : ''))
        .join('')
    ).toBe('Hola mundo');

    expect(chunks.at(-1)).toEqual({
      type: 'usage',
      tokensUsed: 42,
      model: 'test-model',
      provider: 'groq',
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(true);
  });

  it('prueba el siguiente modelo si el primero falla antes de emitir deltas', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('upstream error', { status: 500 }))
      .mockResolvedValueOnce(new Response(sseStream(OK_SSE), { status: 200 }));

    const chunks = [];
    for await (const chunk of streamChatCompletion(messages, {
      provider: 'groq',
      models: ['bad-model', 'good-model'],
      apiKey: 'test-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })) {
      chunks.push(chunk);
    }

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(chunks.at(-1)).toMatchObject({
      type: 'usage',
      model: 'good-model',
      provider: 'groq',
    });
  });

  it('ante 429 prueba el siguiente modelo del mismo proveedor antes de cambiarse', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-test');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');

    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('rate_limit_exceeded', {
          status: 429,
          headers: { 'retry-after': '30' },
        })
      )
      .mockResolvedValueOnce(new Response(sseStream(OK_SSE), { status: 200 }));

    const chunks = [];
    for await (const chunk of streamChatCompletion(messages, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })) {
      chunks.push(chunk);
    }

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('api.groq.com');
    expect(String(fetchImpl.mock.calls[1][0])).toContain('api.groq.com');
    const secondBody = JSON.parse(String((fetchImpl.mock.calls[1][1] as RequestInit).body));
    expect(secondBody.model).toBe('openai/gpt-oss-20b');
    expect(chunks.at(-1)).toMatchObject({
      type: 'usage',
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
    });
    // El modelo agotado queda en cooldown, pero el proveedor sigue disponible.
    expect(isCooling('groq')).toBe(false);
  });

  it('salta al siguiente proveedor cuando todos los modelos del primario responden 429', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-test');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');

    const limit = () =>
      new Response('rate_limit_exceeded', {
        status: 429,
        headers: { 'retry-after': '30' },
      });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(limit())
      .mockResolvedValueOnce(limit())
      .mockResolvedValueOnce(new Response(sseStream(OK_SSE), { status: 200 }));

    const chunks = [];
    for await (const chunk of streamChatCompletion(messages, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })) {
      chunks.push(chunk);
    }

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('api.groq.com');
    expect(String(fetchImpl.mock.calls[1][0])).toContain('api.groq.com');
    expect(String(fetchImpl.mock.calls[2][0])).toContain('openrouter.ai');
    expect(chunks.at(-1)).toMatchObject({
      type: 'usage',
      provider: 'openrouter',
    });
    // El proveedor rate-limiteado queda en cooldown para las siguientes llamadas.
    expect(isCooling('groq')).toBe(true);
  });

  it('abre el circuit breaker del modelo tras dos fallos y lo salta en la llamada siguiente', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');

    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      if (body.model === 'bad-model') {
        return new Response('upstream error', { status: 503 });
      }
      return new Response(sseStream(OK_SSE), { status: 200 });
    });

    async function drain() {
      const chunks = [];
      for await (const chunk of streamChatCompletion(messages, {
        provider: 'groq',
        models: ['bad-model', 'good-model'],
        apiKey: 'test-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })) {
        chunks.push(chunk);
      }
      return chunks.at(-1);
    }

    // Primer fallo del modelo: circuito cerrado, reintenta en la llamada siguiente.
    expect(await drain()).toMatchObject({ model: 'good-model' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // Segundo fallo: se abre el circuito del modelo (no del proveedor).
    expect(await drain()).toMatchObject({ model: 'good-model' });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    // Tercera llamada: `bad-model` se salta y solo se invoca `good-model`.
    expect(await drain()).toMatchObject({ model: 'good-model' });
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    const lastBody = JSON.parse(
      String((fetchImpl.mock.calls[4][1] as RequestInit).body)
    ) as { model: string };
    expect(lastBody.model).toBe('good-model');
  });

  it('registra el status HTTP del proveedor en chat_fallback', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-test');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    // Groq tiene dos modelos por defecto: hay que agotar ambos para que la
    // cadena pase a OpenRouter y emita `chat_fallback`.
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('upstream error', { status: 503 }))
      .mockResolvedValueOnce(new Response('upstream error', { status: 503 }))
      .mockResolvedValueOnce(new Response(sseStream(OK_SSE), { status: 200 }));

    const stream = streamChatCompletion(messages, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    while (!(await stream.next()).done) {
      // Consumir el stream completo.
    }

    const fallback = log.mock.calls
      .map((call) => String(call[0]))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'chat_fallback');

    expect(fallback).toMatchObject({
      from: 'groq',
      to: 'openrouter',
      reason: 'error',
      status: 503,
      error: 'provider_http_error',
    });
  });

  it('un abort del cliente no registra fallos ni prueba otro modelo', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-test');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');

    const controller = new AbortController();
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          controller.abort();
        })
    );

    async function drain() {
      const generator = streamChatCompletion(messages, {
        provider: 'groq',
        models: ['model-a', 'model-b'],
        apiKey: 'test-key',
        signal: controller.signal,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      await generator.next();
    }

    await expect(drain()).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(isModelCooling('groq', 'model-a')).toBe(false);
    expect(isModelCooling('groq', 'model-b')).toBe(false);
  });

  it('usa X-RateLimit-Reset para enfriar el modelo ante un 429 del chat', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-test');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');

    const reset = String(Date.now() + 120_000);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('quota', {
          status: 429,
          headers: { 'x-ratelimit-reset': reset },
        })
      )
      .mockResolvedValueOnce(new Response(sseStream(OK_SSE), { status: 200 }));

    const chunks = [];
    for await (const chunk of streamChatCompletion(messages, {
      models: ['rate-model'],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })) {
      chunks.push(chunk);
    }

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('api.groq.com');
    expect(String(fetchImpl.mock.calls[1][0])).toContain('openrouter.ai');
    expect(chunks.at(-1)).toMatchObject({
      type: 'usage',
      provider: 'openrouter',
    });
    // Respeta el reset (~120 s) en lugar del cooldown por defecto de 60 s.
    expect(isModelCooling('groq', 'rate-model', Date.now() + 90_000)).toBe(true);
  });

  it('un timeout no registra fallos ni abre el circuit breaker de los modelos', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-test');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');

    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        })
    );

    async function drain() {
      const generator = streamChatCompletion(messages, {
        provider: 'groq',
        models: ['model-a', 'model-b'],
        apiKey: 'test-key',
        timeoutMs: 10,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      await generator.next();
    }

    await expect(drain()).rejects.toThrow('chat_llm_timeout');
    // Solo se intentó el primer modelo y ninguno quedó marcado como fallido.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(isModelCooling('groq', 'model-a')).toBe(false);
    expect(isModelCooling('groq', 'model-b')).toBe(false);
  });

  it('devuelve rate_limited cuando todos los proveedores están en cooldown', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_API_KEY', 'gsk_test');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_AI_API_KEY', '');
    markRateLimited('groq', 120);

    async function drain() {
      const generator = streamChatCompletion(messages, {
        fetchImpl: vi.fn() as unknown as typeof fetch,
      });
      await generator.next();
    }

    await expect(drain()).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('falla con un código seguro cuando falta la API key', async () => {
    vi.stubEnv('GROQ_API_KEY', '');

    async function drain() {
      const generator = streamChatCompletion(messages, {
        provider: 'groq',
        models: ['test-model'],
        fetchImpl: vi.fn() as unknown as typeof fetch,
      });
      await generator.next();
    }

    await expect(drain()).rejects.toMatchObject({ code: 'missing_api_key' });
  });
});

describe('resolveChatModelPlan', () => {
  it('respeta modelos explícitos y usa los defaults si la lista está vacía', () => {
    expect(resolveChatModelPlan({ provider: 'groq', models: ['a', 'b'] })).toEqual({
      provider: 'groq',
      models: ['a', 'b'],
    });
    expect(resolveChatModelPlan({ provider: 'groq', models: [] }).models.length).toBeGreaterThan(0);
  });
});

describe('describeChatFailure', () => {
  it('mapea el status HTTP y el código sin exponer el mensaje', () => {
    expect(describeChatFailure(new ChatLlmError('provider_http_error', 'detalle interno', 429))).toEqual({
      status: 429,
      error: 'provider_http_error',
    });
    expect(describeChatFailure(new ChatLlmError('missing_api_key', 'falta la clave'))).toEqual({
      error: 'missing_api_key',
    });
    expect(describeChatFailure(new Error('boom'))).toEqual({ error: 'Error' });
    expect(describeChatFailure('texto')).toEqual({ error: 'unknown_error' });

    // Caso real medido en Preview: el ApiError de Gemini no es ChatLlmError y
    // trae el status en `code`, no en `status`.
    const geminiApiError = Object.assign(new Error('Resource exhausted'), {
      name: 'ApiError',
      code: 429,
    });
    expect(describeChatFailure(geminiApiError)).toEqual({
      status: 429,
      error: 'ApiError',
    });
  });
});

describe('estimateTokens', () => {
  it('estima al menos 1 token', () => {
    expect(estimateTokens('')).toBe(1);
    expect(estimateTokens('hola mundo')).toBe(3);
  });
});
