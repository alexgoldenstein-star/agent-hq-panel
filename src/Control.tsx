import { ApprovalCard } from "./ApprovalCard.tsx";
import { check, db } from "./db.ts";
import { dateTime, startOf } from "./format.ts";
import { useLive } from "./hooks.ts";
import type { Approval, Run, Workspace } from "./types.ts";

const COLUMNS =
  "id, action_type, title, summary, payload, evidence, risk_level, qa_status, qa_report, status, expires_at, decided_at, execution_status, execution_result, created_at, agents(name)";
const EXECUTION = { not_started: "Por ejecutar", queued: "En cola", executing: "Ejecutando", executed: "Ejecutada", failed: "Falló" } as const;

async function load(workspace: Workspace) {
  const base = () => db.from("approvals").select(COLUMNS).eq("workspace_id", workspace.id);
  const [pending, decided, runs, today, month] = await Promise.all([
    base().eq("status", "pending").eq("qa_status", "passed").or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .order("created_at").limit(100).returns<Approval[]>(),
    base().eq("status", "approved").gte("decided_at", startOf("day", workspace.timezone).toISOString())
      .order("decided_at", { ascending: false }).limit(100).returns<Approval[]>(),
    db.from("agent_runs").select("id, status, current_step, started_at, agents!agent_runs_agent_id_workspace_id_fkey(name)")
      .eq("workspace_id", workspace.id).in("status", ["queued", "running"]).order("created_at").limit(50).returns<Run[]>(),
    db.rpc("ai_cost_since", { p_workspace: workspace.id, p_since: startOf("day", workspace.timezone).toISOString() }),
    db.rpc("ai_cost_since", { p_workspace: workspace.id, p_since: startOf("month", workspace.timezone).toISOString() }),
  ]);
  for (const result of [pending, decided, runs, today, month]) check(result.error);
  return {
    pending: pending.data ?? [], decided: decided.data ?? [], runs: runs.data ?? [],
    costToday: Number(today.data ?? 0), costMonth: Number(month.data ?? 0),
  };
}

const usd = (value: number) => `USD ${value.toFixed(2)}`;

export function Control({ workspace, canDecide }: { workspace: Workspace; canDecide: boolean }) {
  const { data, error, reload } = useLive(workspace.id, ["approvals", "agent_runs"], () => load(workspace));
  if (!data) return error ? <p className="error">{error}</p> : <p>Cargando...</p>;
  return (
    <>
      <h1>Control</h1>
      {error && <p className="error">{error}</p>}
      <div className="figures">
        <div className="figure main"><b>{data.pending.length}</b><span>Te toca decidir</span></div>
        <div className="figure"><b>{data.runs.length}</b><span>En marcha</span></div>
        <div className="figure"><b>{data.decided.length}</b><span>Aprobados hoy</span></div>
        <div className="figure"><b>{usd(data.costMonth)}</b><span>Costo de IA este mes. Hoy: {usd(data.costToday)}</span></div>
      </div>
      <section>
        <h2>Te toca</h2>
        {data.pending.length === 0 && <p className="soft">No hay nada esperando tu decisión.</p>}
        <div className="cards">
          {data.pending.map((a) => <ApprovalCard key={a.id} approval={a} workspace={workspace} canDecide={canDecide} onDone={reload} />)}
        </div>
      </section>
      <div className="two">
        <section>
          <h2>En marcha</h2>
          {data.runs.length === 0 && <p className="soft">Ningún agente está trabajando ahora.</p>}
          <ul className="rows">
            {data.runs.map((r) => <li key={r.id}><strong>{r.agents?.name ?? "Agente"}</strong><span>{r.current_step ?? "En espera"}</span></li>)}
          </ul>
        </section>
        <section>
          <h2>Aprobados hoy</h2>
          {data.decided.length === 0 && <p className="soft">Todavía no aprobaste nada hoy.</p>}
          <ul className="rows">
            {data.decided.map((a) => (
              <li key={a.id}>
                <strong>{a.title}</strong>
                <span className={a.execution_status === "failed" ? "loss" : ""}>
                  {EXECUTION[a.execution_status]}{a.execution_result?.simulated ? " (simulada)" : ""}
                  {a.decided_at ? `, ${dateTime(a.decided_at, workspace)}` : ""}
                  {a.execution_result?.error ? `. ${a.execution_result.error}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
