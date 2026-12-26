-- web/lib/db/migrations/0025_operators_role.sql
-- RBAC admin/operator (ADR-0029, plan v0.1.18 Fase 1).
--
-- Columna aditiva en `operators`: las cuentas existentes quedan como `admin`
-- (PD-02) y las nuevas usan `operator` por defecto. El rol se lee de la fila
-- en cada petición; el claim del token no autoriza por sí solo (PD-03).
ALTER TABLE "operators" ADD COLUMN "role" text;--> statement-breakpoint
UPDATE "operators" SET "role" = 'admin' WHERE "role" IS NULL;--> statement-breakpoint
ALTER TABLE "operators" ALTER COLUMN "role" SET DEFAULT 'operator';--> statement-breakpoint
ALTER TABLE "operators" ALTER COLUMN "role" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "operators"
	ADD CONSTRAINT "operators_role_check" CHECK ("role" IN ('admin', 'operator'));--> statement-breakpoint
