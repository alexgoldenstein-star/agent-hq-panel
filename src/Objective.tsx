/** Darle un objetivo al CEO y leer su informe. Lo usan Control y la Oficina. */
import { useState, type FormEvent } from "react";
import { check, db } from "./db.ts";
import { dateTime } from "./format.ts";
import { useAction, useLive } from "./hooks.ts";
import type { Workspace } from "./types.ts";

interface Report {
  headline: string;
  highlights: string[];
  decisions_needed: string[];
  missing_data: string[];
  approvals: number;
  blocked: { title: string; reasons: string[] }[];
  failures: { agent: string; message: string }[];
}

interface ObjectiveRow {
  id: string;
  objective: string;
  trigger: "manual" | "schedule";
  status: "queued" | "running" | "completed" | "failed";
  report: Report | null;
  is_mock: boolean;
  cost_usd: number;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
}

const IDEAS = [
  "Revisá qué productos se están por quedar sin stock y qué conviene reponer primero",
  "Buscá los productos que pierden plata o ganan muy poco y explicame por qué",
  "Armá tres guiones de video para productos que dejan buena ganancia y tienen stock",
];
/** Si nadie toma el pedido en este tiempo, el programa que hace trabajar a los agentes está cerrado. */
const WAITING_MS = 30_000;

async function load(workspaceId: string): Promise<ObjectiveRow[]> {
  const { data, error } = await db.from("objectives")
    .select("id, objective, trigger, status, report, is_mock, cost_usd, error_message, created_at, finished_at")
    .eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(6).returns<ObjectiveRow[]>();
  check(error);
  return data ?? [];
}

export function Objective({ workspace, canDecide }: { workspace: Workspace; canDecide: boolean }) {
  const { data, error, reload } = useLive(workspace.id, ["objectives"], () => load(workspace.id));
  const [text, setText] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const action = useAction();
  if (!data) return error ? <p className="error">{error}</p> : null;

  const open = data.find((o) => o.status === "queued" || o.status === "running");
  const done = data.filter((o) => o !== open);
  const current = done.find((o) => o.id === shown) ?? done[0];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const sent = await action.run(async () => {
      const { error: failure } = await db.rpc("request_objective", { p_workspace: workspace.id, p_objective: text });
      check(failure);
    });
    if (sent) {
      setText("");
      setShown(null);
      reload();
    }
  };

  return (
    <section className="objective">
      <h2>Objetivo para el CEO</h2>
      {open ? (
        <Waiting objective={open} />
      ) : canDecide ? (
        <form onSubmit={(e) => void submit(e)}>
          <label htmlFor="objetivo">¿Qué querés que resuelva el equipo?</label>
          <textarea id="objetivo" rows={3} maxLength={1000} required minLength={5} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="ideas">
            {IDEAS.map((idea) => <button type="button" key={idea} onClick={() => setText(idea)}>{idea}</button>)}
          </div>
          {action.error && <p className="error" role="alert">{action.error}</p>}
          <div className="actions">
            <button className="primary" disabled={action.busy || text.trim().length < 5}>{action.busy ? "Enviando..." : "Poner a trabajar"}</button>
            <span className="soft">Usa IA y tiene costo, con un tope por objetivo. Nadie ejecuta nada sin tu aprobación.</span>
          </div>
        </form>
      ) : (
        <p className="soft">Tu usuario puede ver los informes, pero no dar objetivos.</p>
      )}
      {current && <ReportView objective={current} workspace={workspace} />}
      {done.length > 1 && (
        <details>
          <summary>Informes anteriores</summary>
          <ul className="rows">
            {done.filter((o) => o !== current).map((o) => (
              <li key={o.id}><button className="link" onClick={() => setShown(o.id)}>{o.objective}</button><span>{dateTime(o.created_at, workspace)}</span></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Waiting({ objective }: { objective: ObjectiveRow }) {
  const stuck = objective.status === "queued" && Date.now() - Date.parse(objective.created_at) > WAITING_MS;
  return (
    <div className="notice" role="status">
      <strong>{objective.status === "running" ? "El equipo está trabajando" : stuck ? "Nadie tomó el pedido todavía" : "En espera"}</strong>
      <span>{objective.objective}</span>
      {stuck && <span>El programa de los agentes parece estar cerrado. Cuando lo abras, empieza solo.</span>}
    </div>
  );
}

function ReportView({ objective, workspace }: { objective: ObjectiveRow; workspace: Workspace }) {
  const { report } = objective;
  return (
    <article className="report">
      <p className="soft">
        {objective.trigger === "schedule" ? "Corrida diaria. " : ""}{dateTime(objective.finished_at ?? objective.created_at, workspace)}. Costo de IA: USD {Number(objective.cost_usd).toFixed(2)}
        {objective.is_mock ? ". Informe simulado: falta la clave de IA" : ""}
      </p>
      <p className="asked">{objective.objective}</p>
      {objective.status === "failed" && <p className="error">No se pudo completar: {objective.error_message}</p>}
      {report && (
        <>
          <h3>{report.headline}</h3>
          <ul>{report.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
          {report.approvals > 0 && <p><a href="#control">{report.approvals === 1 ? "Hay 1 propuesta esperando tu decisión" : `Hay ${report.approvals} propuestas esperando tu decisión`}</a></p>}
          {report.blocked.length > 0 && (
            <details><summary>QA frenó {report.blocked.length}</summary><ul>{report.blocked.map((b, i) => <li key={i}>{b.title}: {b.reasons.join(" ")}</li>)}</ul></details>
          )}
          {report.missing_data.length > 0 && (
            <details><summary>Datos que faltan ({report.missing_data.length})</summary><ul>{report.missing_data.map((m) => <li key={m}>{m}</li>)}</ul></details>
          )}
          {report.failures.length > 0 && <p className="error">{report.failures.map((f) => `${f.agent}: ${f.message}`).join(" ")}</p>}
        </>
      )}
    </article>
  );
}
