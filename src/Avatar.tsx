/** La figura de un agente. Es un dibujo propio, distinto y siempre igual para cada uno. */
import type { AgentStatus, OfficeAgent } from "./officeData.ts";

export const SKIN = ["#f3d0b4", "#e0ac86", "#c68a62", "#9a6544", "#6f4630"];
export const HAIR = ["#2b211d", "#51352a", "#8a5a34", "#b98a4e", "#6d6f75"];
const HAIRCUTS = [
  "M20 23c0-9 5-14 12-14s12 5 12 14c-2-4-5-6-9-6-6 0-11 1-15 6z",
  "M19 36c-2-15 2-27 13-27s15 12 13 27c-2-3-2-8-3-13-6 0-13-1-17-5-2 6-3 14-6 18z",
  "M20 24c-1-3 0-6 2-8 0-4 4-7 8-6 4-2 9 0 11 4 3 2 4 6 3 10-2-3-3-5-5-6-5 2-13 2-16 0-1 1-2 3-3 6z",
  "M20 22c1-9 6-13 12-13s11 4 12 13c-4-4-8-5-12-5s-8 1-12 5zM29 9a4 4 0 1 1 6 0z",
];

export function seed(text: string): number {
  let value = 7;
  for (const letter of text) value = (value * 31 + letter.codePointAt(0)!) >>> 0;
  return value;
}

const MOUTH: Record<AgentStatus, string> = {
  idle: "M28 33q4 3 8 0",
  running: "M29 33.5h6",
  waiting_approval: "M30 34a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  blocked_by_qa: "M28 35q4-3 8 0",
  error: "M28 35q4-3 8 0",
};

export function Avatar({ agent, status }: { agent: OfficeAgent; status: AgentStatus }) {
  const n = seed(agent.id);
  const boss = agent.agent_type !== "sub_agent";
  return (
    <svg className="figure-svg" viewBox="0 0 64 64" aria-hidden="true">
      <g className="person">
        <path d="M12 58c0-12 8-17 20-17s20 5 20 17z" className={boss ? "shirt boss" : "shirt"} />
        <path d="M28 36h8v7q-4 4-8 0z" fill={SKIN[n % SKIN.length]} />
        <ellipse cx="32" cy="26" rx="10.5" ry="12" fill={SKIN[n % SKIN.length]} />
        <path d={HAIRCUTS[(n >>> 6) % HAIRCUTS.length]} fill={HAIR[(n >>> 3) % HAIR.length]} />
        <circle cx="28" cy="27" r="1.4" fill="#1b1c1e" />
        <circle cx="36" cy="27" r="1.4" fill="#1b1c1e" />
        {(n >>> 9) % 3 === 0 && <path d="M24.5 27a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0zm8 0a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0z" fill="none" stroke="#1b1c1e" strokeWidth="1" />}
        <path d={MOUTH[status]} fill="none" stroke="#1b1c1e" strokeWidth="1.3" strokeLinecap="round" />
        {status === "waiting_approval" && <path d="M50 56V36" stroke={SKIN[n % SKIN.length]} strokeWidth="6" strokeLinecap="round" />}
      </g>
      <g className="desk">
        <rect x="20" y="45" width="24" height="14" rx="1.5" className="laptop" />
        <path d="M24 50h12M24 54h8" className="typing" />
        <path d="M4 60h56" className="table" />
      </g>
    </svg>
  );
}
