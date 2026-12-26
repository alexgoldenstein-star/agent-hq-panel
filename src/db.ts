/** Conexión del panel. Usa la clave pública y la sesión de quien entra. */
import { createClient } from "@supabase/supabase-js";

declare const __SUPABASE_URL__: string;
declare const __SUPABASE_KEY__: string;

export const db = createClient(__SUPABASE_URL__, __SUPABASE_KEY__);

const PAGE = 1000;

/** Convierte un error de la base en un mensaje que se entienda. */
export function explain(error: { message: string; code?: string }): string {
  if (error.message.startsWith("HITL: ")) return error.message.slice(6);
  if (error.code === "42501") return "Tu usuario no tiene permiso para hacer esto.";
  if (error.code === "P0001") return error.message;
  if (/fetch|network/i.test(error.message)) return "No hay conexión. Revisá tu internet y probá de nuevo.";
  return `No se pudo completar: ${error.message}`;
}

export function check(error: { message: string; code?: string } | null): void {
  if (error) throw new Error(explain(error));
}

/** Lee una tabla completa de una empresa, de a páginas. "order" tiene que ser único. */
export async function readAll<T>(table: string, columns: string, order: string, workspaceId: string): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    let query = db.from(table).select(columns).eq("workspace_id", workspaceId);
    for (const column of order.split(",")) query = query.order(column);
    const { data, error } = await query
      .range(rows.length, rows.length + PAGE - 1)
      .returns<T[]>();
    check(error);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}
