import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Avatar } from "./Avatar.tsx";
import { dateTime } from "./format.ts";
import { Objective } from "./Objective.tsx";
import { PULSE_MS, qaBlocks, useOffice, type OfficeAgent, type OfficeRun, type OfficeState, type Pulse, type QaBlock } from "./officeData.ts";
import { layoutFor, type Point, type View } from "./officeLayout.ts";
import { presenceOf } from "./presence.ts";
import type { Approval, Workspace } from "./types.ts";
import "./office.css";

// La planta en 3D pesa más que el resto: se descarga solo cuando se usa.
const Floor3D = lazy(() => import("./Floor3D.tsx"));

const VIEWS = { planta: "Planta 3D", sala: "Sala", orbita: "Órbita" } as const;
const REMEMBER = "agent-hq:oficina";
const NARROW = 700;

const RUN_STATUS: Record<OfficeRun["status"], string> = {
  queued: "En espera", running: "Trabajando", waiting_approval: "Espera tu decisión", blocked_by_qa: "Frenada por QA",
  completed: "Terminada", failed: "Falló", cancelled: "Cancelada",
};

type OfficeView = View | "planta";

function storedView(): OfficeView {
  try {
    const saved = localStorage.getItem(REMEMBER) ?? "";
    return saved in VIEWS ? (saved as OfficeView) : "planta";
  } catch {
    return "planta";
  }
}

export function Office({ workspace, canDecide }: { workspace: Workspace; canDecide: boolean }) {
  const { state, pulses, live, error, reload } = useOffice(workspace.id);
  const [view, setView] = useState<OfficeView>(storedView);
  const [no3d, setNo3d] = useState(false);
  const on3dFailure = useCallback(() => {
    setNo3d(true);
    setView("sala");
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const { box, full, toggle } = useFullScreen();

  if (!state) return error ? <p className="error">{error}</p> : <p>Cargando la oficina...</p>;

  const agent = state.agents.find((a) => a.id === selected) ?? null;
  const working = state.agents.filter((a) => a.is_enabled && a.status === "running").length;
  const changeView = (next: OfficeView) => {
    setView(next);
    try {
      localStorage.setItem(REMEMBER, next);
    } catch {
      // Sin almacenamiento disponible, la vista simplemente no se recuerda.
    }
  };
  const open = (id: string | null) => {
    setSelected(id);
    const element = panel.current;
    if (!element) return;
    element.scrollTop = 0;
    // En pantallas angostas el panel queda debajo del mapa.
    if (matchMedia("(max-width: 1099px)").matches) element.scrollIntoView({ block: "start" });
  };

  return (
    <div ref={box} className={full ? "office full" : "office"}>
      <div className="office-bar">
        <h1>Oficina</h1>
        <span className={live ? "signal on" : "signal"} role="status">{live ? "En vivo" : "Reconectando..."}</span>
        <span className="soft">{working === 0 ? "Nadie está trabajando ahora" : working === 1 ? "1 agente trabajando" : `${working} agentes trabajando`}</span>
        <div className="office-tools">
          {state.pending.length > 0 && (
            <button className="decide" onClick={() => open(null)}>Necesita tu decisión: {state.pending.length}</button>
          )}
          <div className="tabs" role="group" aria-label="Vista">
            {(Object.keys(VIEWS) as OfficeView[]).map((v) => (
              <button key={v} aria-pressed={view === v} disabled={v === "planta" && no3d} onClick={() => changeView(v)}>{VIEWS[v]}</button>
            ))}
          </div>
          <button onClick={toggle}>{full ? "Salir de pantalla completa" : "Pantalla completa"}</button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {no3d && <p className="soft">Este navegador no puede mostrar la planta en 3D. Te mostramos la sala.</p>}
      <div className="office-body">
        {view === "planta" ? (
          <Suspense fallback={<div className="floor loading">Preparando la oficina...</div>}>
            <Floor3D agents={state.agents} pending={state.pending} pulses={pulses} workspace={workspace} selected={selected} full={full} onSelect={open} onFailure={on3dFailure} />
          </Suspense>
        ) : (
          <OfficeMap state={state} pulses={pulses} view={view} selected={selected} onSelect={open} />
        )}
        <aside ref={panel} className="office-panel" aria-label={agent ? agent.name : "Resumen del equipo"}>
          {agent ? (
            <AgentPanel key={agent.id} agent={agent} state={state} workspace={workspace} canDecide={canDecide} onDone={reload} onBack={() => open(null)} />
          ) : (
            <TeamPanel state={state} workspace={workspace} canDecide={canDecide} onDone={reload} onSelect={open} />
          )}
        </aside>
      </div>
    </div>
  );
}

/** Pantalla completa del navegador. Donde no existe (iPhone), ocupa toda la ventana. */
function useFullScreen() {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => !document.fullscreenElement && setFull(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !document.fullscreenElement && setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    document.body.style.overflow = full ? "hidden" : "";
    return () => void (document.body.style.overflow = "");
  }, [full]);
  const toggle = () => {
    if (full) {
      setFull(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      return;
    }
    setFull(true);
    // Si el navegador no lo permite, alcanza con ocupar la ventana.
    void box.current?.requestFullscreen?.().catch(() => undefined);
  };
  return { box, full, toggle };
}

function OfficeMap({ state, pulses, view, selected, onSelect }: {
  state: OfficeState; pulses: Pulse[]; view: View; selected: string | null; onSelect: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(() => innerWidth < NARROW);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setNarrow(entry.contentRect.width < NARROW));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => layoutFor(view, state.agents, narrow), [view, state.agents, narrow]);
  const decisions = new Map<string, number>();
  for (const a of state.pending) if (a.agent_id) decisions.set(a.agent_id, (decisions.get(a.agent_id) ?? 0) + 1);
  const rows = narrow && view === "sala";

  return (
    <div ref={frame} className={`map ${view}${narrow ? " narrow" : ""}`} style={{ "--map-height": `${layout.height}px` } as CSSProperties}>
      <Links state={state} points={layout.points} show={(a) => !rows && a.agent_type !== "sub_agent"} />
      {layout.rooms.map((r) => (
        <div key={r.team} className={r.team === "hq" ? "room hq" : "room"} style={{ left: `${r.left}%`, top: `${r.top}%`, width: `${r.width}%`, height: `${r.height}%` }} />
      ))}
      <Links state={state} points={layout.points} show={(a) => a.status === "running" || (!rows && a.agent_type === "sub_agent")} />
      {pulses.map((p) => {
        const from = layout.points.get(p.from);
        const to = layout.points.get(p.to);
        return from && to ? <Dot key={p.id} from={from} to={to} kind={p.kind} /> : null;
      })}
      {state.agents.map((a) => {
        const point = layout.points.get(a.id);
        if (!point) return null;
        const count = decisions.get(a.id) ?? 0;
        const presence = presenceOf(a, count);
        const edge = point.x < 12 ? " at-left" : point.x > 88 ? " at-right" : "";
        return (
          <button
            key={a.id}
            className={`agent ${a.agent_type} is-${presence.status}${a.is_enabled ? "" : " off"}${edge}`}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
            aria-pressed={selected === a.id}
            aria-label={`${a.name}. ${presence.label}${presence.status === "running" && a.current_step ? `: ${a.current_step}` : ""}`}
            title={a.name}
            onClick={() => onSelect(a.id)}
          >
            {presence.bubble && <span className="bubble">{presence.bubble}</span>}
            <span className="portrait">
              <Avatar agent={a} status={presence.status} />
              {count > 0 && <b className="count">{count}</b>}
              {(presence.status === "blocked_by_qa" || presence.status === "error") && <b className="count bad">!</b>}
            </span>
            <span className="name">{a.name}</span>
            {presence.note && <span className="note">{presence.note}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Quién responde a quién. La línea se resalta mientras el agente trabaja. */
function Links({ state, points, show }: { state: OfficeState; points: Map<string, Point>; show: (agent: OfficeAgent) => boolean }) {
  return (
    <svg className="links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {state.agents.filter(show).map((a) => {
        const from = a.parent_agent_id ? points.get(a.parent_agent_id) : undefined;
        const to = points.get(a.id);
        return from && to && <line key={a.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={a.status === "running" ? "busy" : undefined} />;
      })}
    </svg>
  );
}

/** El mensaje que viaja entre dos agentes. Aparece solo cuando la base avisa la delegación o la respuesta. */
function Dot({ from, to, kind }: { from: Point; to: Point; kind: Pulse["kind"] }) {
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const place = (p: Point) => ({ left: `${p.x}%`, top: `${p.y}%` });
    const animation = dot.current?.animate(calm ? [place(to), place(to)] : [place(from), place(to)], {
      duration: PULSE_MS, easing: "ease-in-out", fill: "both",
    });
    return () => animation?.cancel();
    // El recorrido queda fijado al salir, aunque después cambie la vista.
  }, []);
  return <span ref={dot} className={`pulse ${kind}`} style={{ left: `${from.x}%`, top: `${from.y}%` }} />;
}

function TeamPanel({ state, workspace, canDecide, onDone, onSelect }: {
  state: OfficeState; workspace: Workspace; canDecide: boolean; onDone: () => void; onSelect: (id: string) => void;
}) {
  const names = new Map(state.agents.map((a) => [a.id, a.name]));
  const blocks = qaBlocks(state);
  const { alerts } = state;
  const total = alerts.loss + alerts.low_margin + alerts.missing_cost;
  return (
    <>
      <Decisions approvals={state.pending} workspace={workspace} canDecide={canDecide} onDone={onDone} empty="No hay nada esperando tu decisión." />
      <Objective workspace={workspace} canDecide={canDecide} />
      <Blocks blocks={blocks} names={names} workspace={workspace} />
      {total > 0 && (
        <section>
          <h2>Avisos de ganancia</h2>
          <p>{alerts.loss} a pérdida, {alerts.low_margin} con margen bajo y {alerts.missing_cost} sin costo.</p>
          <ul className="rows">
            {alerts.top.map((a) => <li key={a.id}><strong>{a.title}</strong><span>{a.account}. {a.detail}</span></li>)}
          </ul>
          <a href="#ganancias">Ver todos los avisos</a>
        </section>
      )}
      <section>
        <h2>Últimos movimientos</h2>
        {state.runs.length === 0 && <p className="soft">Este equipo todavía no hizo ninguna tarea.</p>}
        <ul className="rows">
          {state.runs.slice(0, 12).map((r) => (
            <li key={r.id}>
              <button className="link" onClick={() => onSelect(r.agent_id)}>{names.get(r.agent_id) ?? "Agente"}</button>
              <RunLine run={r} workspace={workspace} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function AgentPanel({ agent, state, workspace, canDecide, onDone, onBack }: {
  agent: OfficeAgent; state: OfficeState; workspace: Workspace; canDecide: boolean; onDone: () => void; onBack: () => void;
}) {
  const names = new Map(state.agents.map((a) => [a.id, a.name]));
  const pending = state.pending.filter((a) => a.agent_id === agent.id);
  const presence = presenceOf(agent, pending.length);
  const runs = state.runs.filter((r) => r.agent_id === agent.id).slice(0, 8);
  const blocks = qaBlocks(state).filter((b) => agent.agent_type === "qa" || b.agentId === agent.id);
  return (
    <>
      <button className="link" onClick={onBack}>Volver al equipo</button>
      <div className="profile">
        <span className={`agent ${agent.agent_type} is-${presence.status}`}><span className="portrait"><Avatar agent={agent} status={presence.status} /></span></span>
        <div>
          <h2>{agent.name}</h2>
          <p className="soft">{presence.label}{agent.last_active_at ? `. Última actividad: ${dateTime(agent.last_active_at, workspace)}` : ""}</p>
        </div>
      </div>
      {presence.status === "running" && agent.current_step && <p><strong>Ahora:</strong> {agent.current_step}</p>}
      <p>{agent.description}</p>
      {agent.parent_agent_id && <p className="soft">Responde a {names.get(agent.parent_agent_id) ?? "su director"}.</p>}
      {pending.length > 0 && <Decisions approvals={pending} workspace={workspace} canDecide={canDecide} onDone={onDone} empty="" />}
      <Blocks blocks={blocks} names={names} workspace={workspace} />
      <section>
        <h2>Últimas tareas</h2>
        {runs.length === 0 && <p className="soft">No tiene tareas recientes.</p>}
        <ul className="rows">{runs.map((r) => <li key={r.id}><RunLine run={r} workspace={workspace} /></li>)}</ul>
      </section>
    </>
  );
}

function Decisions({ approvals, workspace, canDecide, onDone, empty }: {
  approvals: Approval[]; workspace: Workspace; canDecide: boolean; onDone: () => void; empty: string;
}) {
  return (
    <section>
      <h2>Necesita tu decisión{approvals.length > 0 ? ` (${approvals.length})` : ""}</h2>
      {approvals.length === 0 && <p className="soft">{empty}</p>}
      {approvals.map((a) => <ApprovalCard key={a.id} approval={a} workspace={workspace} canDecide={canDecide} onDone={onDone} />)}
    </section>
  );
}

function Blocks({ blocks, names, workspace }: { blocks: QaBlock[]; names: Map<string, string>; workspace: Workspace }) {
  if (blocks.length === 0) return null;
  return (
    <section>
      <h2>Frenado por QA en las últimas 24 horas</h2>
      <ul className="rows">
        {blocks.slice(0, 6).map((b) => (
          <li key={b.id}>
            <strong>{b.title}</strong>
            <span className="loss">{b.reasons.join(" ")}</span>
            <span>{b.agentId ? `Lo propuso ${names.get(b.agentId) ?? "un agente"}, ` : ""}{dateTime(b.at, workspace)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RunLine({ run, workspace }: { run: OfficeRun; workspace: Workspace }) {
  const bad = run.status === "failed" || run.status === "blocked_by_qa";
  const detail = run.status === "failed" ? run.error_message : run.status === "running" ? run.current_step : null;
  return <span className={bad ? "loss" : undefined}>{dateTime(run.created_at, workspace)}. {RUN_STATUS[run.status]}{detail ? `: ${detail}` : ""}</span>;
}
