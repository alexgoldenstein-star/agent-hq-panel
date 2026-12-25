/**
 * Los datos de la oficina visual. Todo lo que se mueve en el mapa sale de acá,
 * y acá solo entra lo que está guardado en la base o lo que ella avisa por
 * Supabase Realtime. No hay ningún movimiento inventado.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { loadPending } from "./approvals.ts";
import { check, db } from "./db.ts";
import type { Approval } from "./types.ts";

export type AgentStatus = "idle" | "running" | "waiting_approval" | "blocked_by_qa" | "error";

export interface OfficeAgent {
  id: string;
  name: string;
  description: string;
  team: string;
  agent_type: "ceo" | "qa" | "director" | "sub_agent";
  parent_agent_id: string | null;
  is_enabled: boolean;
  status: AgentStatus;
  current_step: string | null;
  station_x: number;
  station_y: number;
  last_active_at: string | null;
  updated_at: string;
}

interface ReviewedProposal {
  title: string;
  report: { verdict: string; checks: { result: string; detail: string }[] };
}

export interface OfficeRun {
  id: string;
  agent_id: string;
  parent_run_id: string | null;
  status: "queued" | "running" | "waiting_approval" | "blocked_by_qa" | "completed" | "failed" | "cancelled";
  current_step: string | null;
  error_message: string | null;
  qa_report: { proposals?: ReviewedProposal[] } | null;
  created_at: string;
  finished_at: string | null;
  updated_at: string;
}

/** Un mensaje entre dos agentes: nace de una tarea que se abrió o se cerró. */
export interface Pulse {
  id: string;
  from: string;
  to: string;
  kind: "delegation" | "result" | "blocked";
}

export interface OfficeAlert {
  id: string;
  kind: "loss" | "low_margin" | "missing_cost";
  account: string;
  title: string;
  detail: string;
}

export interface QaBlock {
  id: string;
  title: string;
  reasons: string[];
  at: string;
  agentId: string | null;
}

export interface OfficeState {
  agents: OfficeAgent[];
  runs: OfficeRun[];
  pending: Approval[];
  alerts: { top: OfficeAlert[]; loss: number; low_margin: number; missing_cost: number };
}

const AGENT_COLUMNS =
  "id, name, description, team, agent_type, parent_agent_id, is_enabled, status, current_step, station_x, station_y, last_active_at, updated_at";
const RUN_COLUMNS = "id, agent_id, parent_run_id, status, current_step, error_message, qa_report, created_at, finished_at, updated_at";
const RUN_LIMIT = 80;
const QA_WINDOW_MS = 24 * 3_600_000;
export const PULSE_MS = 1400;

async function countAlerts(workspaceId: string, kind: OfficeAlert["kind"]): Promise<number> {
  const { count, error } = await db.from("alerts").select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId).eq("status", "open").eq("kind", kind);
  check(error);
  return count ?? 0;
}

async function loadOffice(workspaceId: string): Promise<OfficeState> {
  const [agents, runs, pending, top, loss, lowMargin, missingCost] = await Promise.all([
    db.from("agents").select(AGENT_COLUMNS).eq("workspace_id", workspaceId).order("key").returns<OfficeAgent[]>(),
    db.from("agent_runs").select(RUN_COLUMNS).eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false }).limit(RUN_LIMIT).returns<OfficeRun[]>(),
    loadPending(workspaceId),
    db.from("alerts").select("id, kind, account, title, detail").eq("workspace_id", workspaceId).eq("status", "open").eq("kind", "loss")
      .order("title").limit(3).returns<OfficeAlert[]>(),
    countAlerts(workspaceId, "loss"),
    countAlerts(workspaceId, "low_margin"),
    countAlerts(workspaceId, "missing_cost"),
  ]);
  check(agents.error);
  check(runs.error);
  check(top.error);
  return {
    agents: agents.data ?? [],
    runs: runs.data ?? [],
    pending,
    alerts: { top: top.data ?? [], loss, low_margin: lowMargin, missing_cost: missingCost },
  };
}

interface Versioned { id: string; updated_at: string }

/** Se queda con la versión más nueva de cada fila: una lectura lenta no pisa un aviso reciente. */
export function keepNewest<T extends Versioned>(loaded: T[], current: T[]): T[] {
  const known = new Map(current.map((row) => [row.id, row]));
  return loaded.map((row) => {
    const other = known.get(row.id);
    return other && Date.parse(other.updated_at) > Date.parse(row.updated_at) ? other : row;
  });
}

const OPEN_RUN = new Set<OfficeRun["status"]>(["queued", "running"]);

/** Qué pulso corresponde a un cambio de tarea, si corresponde alguno. */
export function pulseFor(next: OfficeRun, previous: OfficeRun | undefined, runs: OfficeRun[]): Omit<Pulse, "id"> | null {
  const parent = runs.find((r) => r.id === next.parent_run_id);
  if (!parent || parent.agent_id === next.agent_id) return null;
  if (!previous) return OPEN_RUN.has(next.status) ? { from: parent.agent_id, to: next.agent_id, kind: "delegation" } : null;
  if (!OPEN_RUN.has(previous.status) || OPEN_RUN.has(next.status)) return null;
  const blocked = next.status === "blocked_by_qa" || next.status === "failed" || (next.status === "completed" && blockedProposals(next).length > 0);
  return { from: next.agent_id, to: parent.agent_id, kind: blocked ? "blocked" : "result" };
}

function blockedProposals(run: OfficeRun): ReviewedProposal[] {
  return (run.qa_report?.proposals ?? []).filter((p) => p.report.verdict === "blocked");
}

/** Lo que QA frenó en las últimas 24 horas, con su motivo. */
export function qaBlocks(state: OfficeState, now = Date.now()): QaBlock[] {
  const qa = new Set(state.agents.filter((a) => a.agent_type === "qa").map((a) => a.id));
  return state.runs
    .filter((r) => qa.has(r.agent_id) && now - Date.parse(r.created_at) < QA_WINDOW_MS)
    .flatMap((r) =>
      blockedProposals(r).map((p, i) => ({
        id: `${r.id}:${i}`,
        title: p.title,
        reasons: p.report.checks.filter((c) => c.result === "block").map((c) => c.detail),
        at: r.created_at,
        agentId: state.runs.find((parent) => parent.id === r.parent_run_id)?.agent_id ?? null,
      })),
    );
}

export interface Office {
  state: OfficeState | null;
  pulses: Pulse[];
  live: boolean;
  error: string | null;
  reload: () => void;
}

export function useOffice(workspaceId: string): Office {
  const [state, setState] = useState<OfficeState | null>(null);
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<OfficeState | null>(null);
  const turn = useRef(0);

  const commit = useCallback((next: OfficeState) => {
    current.current = next;
    setState(next);
  }, []);

  const reload = useCallback(() => {
    const mine = ++turn.current;
    loadOffice(workspaceId).then(
      (loaded) => {
        if (mine !== turn.current) return;
        const now = current.current;
        const runs = keepNewest(loaded.runs, now?.runs ?? []);
        // Una tarea que se avisó mientras leíamos todavía no figura en la lectura.
        const newest = Date.parse(loaded.runs[0]?.created_at ?? "") || 0;
        const ids = new Set(runs.map((r) => r.id));
        const missing = (now?.runs ?? []).filter((r) => !ids.has(r.id) && Date.parse(r.created_at) > newest);
        commit({ ...loaded, agents: keepNewest(loaded.agents, now?.agents ?? []), runs: [...missing, ...runs].slice(0, RUN_LIMIT) });
        setError(null);
      },
      (failure: unknown) => mine === turn.current && setError(failure instanceof Error ? failure.message : String(failure)),
    );
  }, [workspaceId, commit]);

  useEffect(() => {
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let counter = 0;

    const addPulse = (pulse: Omit<Pulse, "id">) => {
      const id = `p${++counter}`;
      setPulses((list) => [...list, { ...pulse, id }]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        setPulses((list) => list.filter((p) => p.id !== id));
      }, PULSE_MS);
      timers.add(timer);
    };
    const refreshSoon = () => {
      clearTimeout(refresh);
      refresh = setTimeout(reload, 300);
    };
    const onAgent = (row: OfficeAgent) => {
      const now = current.current;
      if (!now) return;
      if (!now.agents.some((a) => a.id === row.id)) return refreshSoon();
      commit({ ...now, agents: now.agents.map((a) => (a.id === row.id && Date.parse(row.updated_at) >= Date.parse(a.updated_at) ? { ...a, ...row } : a)) });
    };
    const onRun = (row: OfficeRun) => {
      const now = current.current;
      if (!now) return;
      const previous = now.runs.find((r) => r.id === row.id);
      if (previous && Date.parse(row.updated_at) < Date.parse(previous.updated_at)) return;
      const pulse = pulseFor(row, previous, now.runs);
      const runs = previous ? now.runs.map((r) => (r.id === row.id ? { ...r, ...row } : r)) : [row, ...now.runs].slice(0, RUN_LIMIT);
      commit({ ...now, runs });
      if (pulse) addPulse(pulse);
    };

    reload();
    const filter = `workspace_id=eq.${workspaceId}`;
    const channel = db
      .channel(`oficina:${workspaceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "agents", filter }, (event) =>
        event.eventType === "DELETE" ? refreshSoon() : onAgent(event.new as OfficeAgent))
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_runs", filter }, (event) =>
        event.eventType === "DELETE" ? refreshSoon() : onRun(event.new as OfficeRun))
      .on("postgres_changes", { event: "*", schema: "public", table: "approvals", filter }, refreshSoon)
      .on("postgres_changes", { event: "*", schema: "public", table: "alerts", filter }, refreshSoon)
      .subscribe((status) => {
        setLive(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") reload(); // Recupera lo que pasó mientras no había conexión.
      });
    // Respaldo por si se corta el tiempo real, y al volver a la pestaña.
    const poll = setInterval(() => document.visibilityState === "visible" && reload(), 60_000);
    const onVisible = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      turn.current += 1;
      clearTimeout(refresh);
      timers.forEach(clearTimeout);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void db.removeChannel(channel);
    };
  }, [workspaceId, reload, commit]);

  return { state, pulses, live, error, reload };
}
