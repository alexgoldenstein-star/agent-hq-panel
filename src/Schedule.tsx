/** La corrida diaria: nace apagada y la prende quien administra la empresa. */
import { useState, type FormEvent } from "react";
import { check, db } from "./db.ts";
import { useAction, useLive } from "./hooks.ts";
import type { Workspace } from "./types.ts";

interface ScheduleRow { is_enabled: boolean; run_hour: number; objective: string }

const DEFAULT: ScheduleRow = {
  is_enabled: false,
  run_hour: 8,
  objective: "Revisá qué cambió en la rentabilidad y qué productos están por quedarse sin stock. Contame solo lo que necesita mi atención hoy.",
};

async function load(workspaceId: string): Promise<ScheduleRow> {
  const { data, error } = await db.from("agent_schedules").select("is_enabled, run_hour, objective").eq("workspace_id", workspaceId).maybeSingle<ScheduleRow>();
  check(error);
  return data ?? DEFAULT;
}

export function Schedule({ workspace }: { workspace: Workspace }) {
  const { data, error } = useLive(workspace.id, [], () => load(workspace.id));
  if (!data) return error ? <p className="error">{error}</p> : null;
  return <ScheduleForm workspace={workspace} saved={data} />;
}

function ScheduleForm({ workspace, saved }: { workspace: Workspace; saved: ScheduleRow }) {
  const [value, setValue] = useState(saved);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const change = (part: Partial<ScheduleRow>) => {
    setDone(false);
    setValue({ ...value, ...part });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setDone(
      await run(async () => {
        const row = { is_enabled: value.is_enabled, run_hour: value.run_hour, objective: value.objective.trim() };
        const { data, error: failure } = await db.from("agent_schedules").update(row).eq("workspace_id", workspace.id).select("workspace_id");
        check(failure);
        if (data?.length) return;
        const { error: insertFailure } = await db.from("agent_schedules").insert({ ...row, workspace_id: workspace.id });
        check(insertFailure);
      }),
    );
  };
  return (
    <section>
      <h2>Corrida diaria</h2>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="check"><input type="checkbox" checked={value.is_enabled} onChange={(e) => change({ is_enabled: e.target.checked })} /> Que el equipo trabaje solo todos los días</label>
        <label htmlFor="hora">Hora</label>
        <select id="hora" value={value.run_hour} onChange={(e) => change({ run_hour: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
        </select>
        <label htmlFor="diario">Objetivo de todos los días</label>
        <textarea id="diario" rows={3} minLength={5} maxLength={1000} required value={value.objective} onChange={(e) => change({ objective: e.target.value })} />
        <p className="soft">Cada corrida usa IA y tiene costo. Nadie ejecuta nada sin tu aprobación.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>{busy ? "Guardando..." : "Guardar"}</button>{done && <span role="status">Guardado.</span>}</div>
      </form>
    </section>
  );
}
