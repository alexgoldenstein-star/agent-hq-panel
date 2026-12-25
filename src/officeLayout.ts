/** Dónde va cada agente en el mapa. Las posiciones son porcentajes del ancho y del alto. */
import type { OfficeAgent } from "./officeData.ts";

export type View = "sala" | "orbita";
export interface Point { x: number; y: number }
export interface Room { team: string; left: number; top: number; width: number; height: number }
export interface Layout { points: Map<string, Point>; rooms: Room[]; height: number }

const TEAM_ORDER = ["market", "marketing", "design", "sales_b2b", "finance", "comms"];
const ROW_HEIGHT = 136;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Los equipos que existen en la empresa, en un orden fijo y con los desconocidos al final. */
export function teamsOf(agents: OfficeAgent[]): string[] {
  const rank = (team: string) => (TEAM_ORDER.includes(team) ? TEAM_ORDER.indexOf(team) : TEAM_ORDER.length);
  return [...new Set(agents.filter((a) => a.team !== "hq").map((a) => a.team))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Sala: cada agente en la estación que tiene guardada en la base. */
function room(agents: OfficeAgent[]): Layout {
  const points = new Map(agents.map((a) => [a.id, { x: clamp(Number(a.station_x), 4, 96), y: clamp(Number(a.station_y), 8, 92) }]));
  const rooms = ["hq", ...teamsOf(agents)].flatMap((team) => {
    const spots = agents.filter((a) => a.team === team).map((a) => ({ ...points.get(a.id)!, half: a.agent_type === "sub_agent" ? 6 : 9 }));
    if (spots.length === 0) return [];
    const left = clamp(Math.min(...spots.map((p) => p.x - p.half)), 0.5, 99);
    const right = clamp(Math.max(...spots.map((p) => p.x + p.half)), 1, 99.5);
    const top = clamp(Math.min(...spots.map((p) => p.y)) - 7, 0.5, 99);
    const bottom = clamp(Math.max(...spots.map((p) => p.y)) + 7.5, 1, 99.5);
    return [{ team, left, top, width: right - left, height: bottom - top }];
  });
  return { points, rooms, height: 880 };
}

/** Sala en un teléfono: un equipo por fila, para que los nombres se lean. */
function roomRows(agents: OfficeAgent[]): Layout {
  const teams = ["hq", ...teamsOf(agents)];
  const points = new Map<string, Point>();
  const rooms: Room[] = [];
  const share = 100 / teams.length;
  teams.forEach((team, row) => {
    const people = agents.filter((a) => a.team === team).sort((a, b) => Number(a.agent_type === "sub_agent") - Number(b.agent_type === "sub_agent"));
    people.forEach((a, i) => points.set(a.id, { x: (100 / people.length) * (i + 0.5), y: share * (row + 0.5) }));
    rooms.push({ team, left: 0.5, top: share * row + 0.4, width: 99, height: share - 0.8 });
  });
  return { points, rooms, height: teams.length * ROW_HEIGHT };
}

/** Órbita: el CEO y QA en el centro, los directores alrededor y su equipo afuera. */
function orbit(agents: OfficeAgent[], narrow: boolean): Layout {
  const points = new Map<string, Point>();
  const center = agents.filter((a) => a.team === "hq");
  const gap = narrow ? 22 : 16;
  center.forEach((a, i) => points.set(a.id, { x: 50 + (i - (center.length - 1) / 2) * gap, y: 50 }));

  const teams = teamsOf(agents).map((team) => {
    const people = agents.filter((a) => a.team === team);
    const outer = people.filter((a) => a.agent_type === "sub_agent");
    return { inner: people.filter((a) => a.agent_type !== "sub_agent"), outer, slots: Math.max(1, outer.length) };
  });
  const slots = teams.reduce((sum, t) => sum + t.slots, 0) || 1;
  const at = (slot: number, rx: number, ry: number): Point => {
    const angle = (slot / slots) * 2 * Math.PI - Math.PI * 0.9;
    return { x: 50 + Math.cos(angle) * rx, y: 50 + Math.sin(angle) * ry };
  };
  let start = 0;
  for (const team of teams) {
    team.outer.forEach((a, i) => points.set(a.id, at(start + i, narrow ? 41 : 43, 41)));
    const middle = start + (team.slots - 1) / 2;
    team.inner.forEach((a, i) => points.set(a.id, at(middle + (i - (team.inner.length - 1) / 2) * 0.8, narrow ? 24 : 25, 23)));
    start += team.slots;
  }
  return { points, rooms: [], height: narrow ? 560 : 880 };
}

export function layoutFor(view: View, agents: OfficeAgent[], narrow: boolean): Layout {
  if (view === "orbita") return orbit(agents, narrow);
  return narrow ? roomRows(agents) : room(agents);
}
