import type { AgentStatus, OfficeAgent } from "./officeData.ts";

/** "bubble" es lo que está haciendo; "note" es un estado que pide atención. */
export interface Presence { status: AgentStatus; label: string; bubble?: string; note?: string }

/** Cómo se muestra un agente, según su estado en la base y sus propuestas pendientes. */
export function presenceOf(agent: OfficeAgent, decisions: number): Presence {
  if (!agent.is_enabled) return { status: "idle", label: "Apagado" };
  if (agent.status === "running") return { status: "running", label: "Trabajando", bubble: agent.current_step ?? "Trabajando" };
  if (decisions > 0) return { status: "waiting_approval", label: "Necesita tu decisión", note: "Necesita tu decisión" };
  if (agent.status === "waiting_approval") return { status: "idle", label: "Sin decisiones pendientes" };
  if (agent.status === "blocked_by_qa") return { status: "blocked_by_qa", label: "Frenado por QA", note: "Frenado por QA" };
  if (agent.status === "error") return { status: "error", label: "Tuvo un problema", note: "Tuvo un problema" };
  return { status: "idle", label: "Libre" };
}
