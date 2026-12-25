import { useCallback, useEffect, useRef, useState } from "react";
import { db } from "./db.ts";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  reload: () => void;
}

/**
 * Carga datos de una empresa y los vuelve a leer cuando la base avisa un
 * cambio en alguna de las tablas (Supabase Realtime).
 */
export function useLive<T>(workspaceId: string, tables: readonly string[], load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const latest = useRef(load);
  latest.current = load;
  const turn = useRef(0);

  const reload = useCallback(() => {
    const current = ++turn.current;
    latest.current().then(
      // Si mientras tanto se pidió otra lectura, esta respuesta ya es vieja.
      (data) => current === turn.current && setState({ data, error: null }),
      (error: unknown) =>
        current === turn.current &&
        setState((previous) => ({ data: previous.data, error: error instanceof Error ? error.message : String(error) })),
    );
  }, []);

  const names = tables.join();
  useEffect(() => {
    setState({ data: null, error: null });
    reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 300); // Varios cambios juntos, una sola lectura.
    };
    const channel = db.channel(`${workspaceId}:${names}`);
    for (const table of names.split(",").filter(Boolean)) {
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `workspace_id=eq.${workspaceId}` }, refresh);
    }
    if (names !== "") channel.subscribe();
    // Respaldo por si se corta el tiempo real, y al volver a la pestaña.
    const poll = setInterval(() => document.visibilityState === "visible" && reload(), 60_000);
    const onVisible = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      turn.current += 1;
      clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void db.removeChannel(channel);
    };
  }, [workspaceId, names, reload]);

  return { ...state, reload };
}

/** Ejecuta una acción mostrando que está en curso y el error, si hay. */
export function useAction(): { busy: boolean; error: string | null; run: (task: () => Promise<void>) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}
