-- 0020: las tablas derivadas de una ventana (`host_stats`, `asn_stats`) se
-- borran con ella. Antes no había FK y la baja de un device (que borra
-- `flow_windows`) dejaba huérfanos que la retención nunca veía.
--
-- `flow_windows.window_id` no era único por sí solo (lo era el par
-- device+window), así que primero se declara único: la FK lo necesita.
-- Verificado en producción el 2026-12-02: 9 921 ventanas con 9 921 window_id
-- distintos (0 duplicados), lo que hace segura la unicidad global.
CREATE UNIQUE INDEX "flow_windows_window_id_idx" ON "flow_windows" USING btree ("window_id");--> statement-breakpoint
-- Huérfanos previos (14 `host_stats` al 2026-12-02; 0 `asn_stats`): sin ventana
-- no son consultables y bloquearían la FK. Se borran antes de crearla.
DELETE FROM "host_stats" WHERE NOT EXISTS (
  SELECT 1 FROM "flow_windows" fw WHERE fw."window_id" = "host_stats"."window_id"
);--> statement-breakpoint
DELETE FROM "asn_stats" WHERE NOT EXISTS (
  SELECT 1 FROM "flow_windows" fw WHERE fw."window_id" = "asn_stats"."window_id"
);--> statement-breakpoint
ALTER TABLE "host_stats" ADD CONSTRAINT "host_stats_window_id_flow_windows_window_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."flow_windows"("window_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asn_stats" ADD CONSTRAINT "asn_stats_window_id_flow_windows_window_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."flow_windows"("window_id") ON DELETE cascade ON UPDATE no action;
