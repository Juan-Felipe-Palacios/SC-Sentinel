// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Contrato de tendencias diarias (Fase 4, ADR-0032).

import { z } from 'zod';

export const TrendsRangeSchema = z.enum(['30d', '90d']);
export type TrendsRange = z.infer<typeof TrendsRangeSchema>;

export const TrendsQuerySchema = z.object({
  range: TrendsRangeSchema.default('30d'),
  device_id: z.string().min(1).max(64).optional(),
});

export const TrendAlertCountsSchema = z.object({
  critical: z.number().int().min(0),
  high: z.number().int().min(0),
  medium: z.number().int().min(0),
  low: z.number().int().min(0),
});

export const TrendDaySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  device_id: z.string().optional(),
  bytes_in: z.number().int().min(0),
  bytes_out: z.number().int().min(0),
  packets: z.number().int().min(0),
  hosts_observed: z.number().int().min(0),
  alerts: TrendAlertCountsSchema,
  totals_complete: z.boolean(),
});

export const TrendsTotalsSchema = z.object({
  bytes_in: z.number().int().min(0),
  bytes_out: z.number().int().min(0),
  packets: z.number().int().min(0),
  hosts_observed: z.number().int().min(0),
  alerts: TrendAlertCountsSchema,
});

export const TrendsResponseSchema = z.object({
  range: TrendsRangeSchema,
  deviceIds: z.array(z.string()).optional(),
  aggregate: z.boolean().optional(),
  metric_source: z.enum(['totals', 'hosts_observed', 'mixed']),
  totals_complete: z.boolean(),
  days: z.array(TrendDaySchema),
  totals: TrendsTotalsSchema,
});

export type TrendDay = z.infer<typeof TrendDaySchema>;
export type TrendsTotals = z.infer<typeof TrendsTotalsSchema>;
export type TrendsResponse = z.infer<typeof TrendsResponseSchema>;
