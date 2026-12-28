// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// DSL de condiciones de reglas de alertas (Fase 8, ADR-0037).
// Solo campos y operadores permitidos; nunca datos clase C ni SQL libre.

import { z } from 'zod';

export const ALERT_RULE_FIELDS = ['severity', 'event_type', 'count'] as const;
export const ALERT_RULE_OPS = ['eq', 'in', 'gte'] as const;
export const ALERT_RULE_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const ALERT_RULES_LIMIT = 50;
export const ALERT_RULE_MIN_WINDOW_SECONDS = 60;
export const ALERT_RULE_MAX_WINDOW_SECONDS = 86_400;

const shortString = z.string().trim().min(1).max(64);

export const alertRuleClauseSchema = z
  .object({
    field: z.enum(ALERT_RULE_FIELDS),
    op: z.enum(ALERT_RULE_OPS),
    value: z.union([shortString, z.array(shortString).min(1).max(20), z.number().int().min(0).max(1_000_000)]),
    window_seconds: z.number().int().min(ALERT_RULE_MIN_WINDOW_SECONDS).max(ALERT_RULE_MAX_WINDOW_SECONDS).optional(),
  })
  .strict()
  .superRefine((clause, ctx) => {
    const { field, op, value, window_seconds: windowSeconds } = clause;
    if (field === 'count') {
      if (op === 'in') {
        ctx.addIssue({ code: 'custom', message: 'count solo admite eq o gte.', path: ['op'] });
      }
      if (typeof value !== 'number') {
        ctx.addIssue({ code: 'custom', message: 'count exige un valor entero.', path: ['value'] });
      }
      if (windowSeconds === undefined) {
        ctx.addIssue({ code: 'custom', message: 'count exige window_seconds entre 60 y 86400.', path: ['window_seconds'] });
      }
      return;
    }
    if (windowSeconds !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'window_seconds solo aplica a count.', path: ['window_seconds'] });
    }
    if (op === 'gte') {
      ctx.addIssue({ code: 'custom', message: `${field} solo admite eq o in.`, path: ['op'] });
    }
    if (op === 'eq' && typeof value !== 'string') {
      ctx.addIssue({ code: 'custom', message: `${field} con eq exige un string.`, path: ['value'] });
    }
    if (op === 'in') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        ctx.addIssue({ code: 'custom', message: `${field} con in exige un array de strings.`, path: ['value'] });
      }
    }
    if (field === 'severity' && typeof value === 'string') {
      if (!(ALERT_RULE_SEVERITIES as readonly string[]).includes(value)) {
        ctx.addIssue({ code: 'custom', message: 'severity debe ser low, medium, high o critical.', path: ['value'] });
      }
    }
    if (field === 'severity' && Array.isArray(value)) {
      for (const item of value) {
        if (!(ALERT_RULE_SEVERITIES as readonly string[]).includes(String(item))) {
          ctx.addIssue({ code: 'custom', message: 'severity debe ser low, medium, high o critical.', path: ['value'] });
        }
      }
    }
  });

export const alertRuleConditionSchema = z
  .object({
    all: z.array(alertRuleClauseSchema).min(1).max(3),
  })
  .strict();

export const AlertRuleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean().optional(),
    severity: z.enum(ALERT_RULE_SEVERITIES),
    condition: alertRuleConditionSchema,
    cooldown_seconds: z.number().int().min(0).max(86_400).optional(),
    device_id: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .strict();

export const AlertRuleUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    severity: z.enum(ALERT_RULE_SEVERITIES).optional(),
    condition: alertRuleConditionSchema.optional(),
    cooldown_seconds: z.number().int().min(0).max(86_400).optional(),
    device_id: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'Nada que actualizar.' });

export type AlertRuleCondition = z.infer<typeof alertRuleConditionSchema>;
export type AlertRuleClause = z.infer<typeof alertRuleClauseSchema>;
export type AlertRuleInput = z.infer<typeof AlertRuleInputSchema>;
export type AlertRuleUpdate = z.infer<typeof AlertRuleUpdateSchema>;
