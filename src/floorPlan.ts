/** El plano de la planta en 3D: qué oficina tiene cada equipo y dónde se sienta cada agente. En metros. */
import type { OfficeAgent } from "./officeData.ts";
import { teamsOf } from "./officeLayout.ts";

export interface Seat { id: string; x: number; z: number; yaw: number; boss: boolean }
export interface Office3D { team: string; x: number; z: number; width: number; depth: number; row: "back" | "front" }
export interface FloorPlan { seats: Seat[]; offices: Office3D[]; hall: { z: number; depth: number }; width: number; depth: number }

const ROOM_WIDTH = 8.4;
const FRONT_ROW = 3.6; // Fondo que ocupa la fila de la dirección.
const DESK_ROW = 2.9; // Fondo que ocupa cada fila de escritorios.
const PER_ROW = 3;
const HALL = 6.2;

export function planFor(agents: OfficeAgent[], columns: number): FloorPlan {
  const teams = teamsOf(agents);
  const cols = Math.max(1, Math.min(columns, teams.length || 1));
  const rows: string[][] = [];
  for (let i = 0; i < teams.length; i += cols) rows.push(teams.slice(i, i + cols));
  const width = cols * ROOM_WIDTH;
  const hallAfter = Math.ceil(rows.length / 2) - (rows.length > 2 ? 1 : 0);

  const seats: Seat[] = [];
  const offices: Office3D[] = [];
  let z = 0;
  let hall = { z: HALL / 2, depth: HALL };
  const addHall = () => {
    hall = { z: z + HALL / 2, depth: HALL };
    const people = agents.filter((a) => a.team === "hq");
    people.forEach((a, i) => seats.push({ id: a.id, x: (i - (people.length - 1) / 2) * 3.6, z: hall.z - 0.3, yaw: 0, boss: true }));
    z += HALL;
  };
  rows.forEach((row, index) => {
    if (index === hallAfter) addHall();
    const crews = row.map((team) => {
      const people = agents.filter((a) => a.team === team);
      return { team, bosses: people.filter((a) => a.agent_type !== "sub_agent"), staff: people.filter((a) => a.agent_type === "sub_agent") };
    });
    const depth = FRONT_ROW + DESK_ROW * Math.max(1, ...crews.map((c) => Math.ceil(c.staff.length / PER_ROW)));
    crews.forEach((crew, column) => {
      const x = (column - (row.length - 1) / 2) * ROOM_WIDTH;
      offices.push({ team: crew.team, x, z: z + depth / 2, width: ROOM_WIDTH, depth, row: index < hallAfter ? "back" : "front" });
      crew.bosses.forEach((a, i) => seats.push({ id: a.id, x: x + (i - (crew.bosses.length - 1) / 2) * 2.6, z: z + 1.75, yaw: 0, boss: true }));
      crew.staff.forEach((a, i) => {
        const line = Math.floor(i / PER_ROW);
        const inLine = Math.min(PER_ROW, crew.staff.length - line * PER_ROW);
        const offset = (i % PER_ROW) - (inLine - 1) / 2;
        seats.push({ id: a.id, x: x + offset * 2.55, z: z + FRONT_ROW + DESK_ROW * line + 1, yaw: offset > 0 ? -0.75 : 0.75, boss: false });
      });
    });
    z += depth;
  });
  if (rows.length <= hallAfter || rows.length === 0) addHall();
  const depth = z;
  for (const seat of seats) seat.z -= depth / 2;
  for (const office of offices) office.z -= depth / 2;
  return { seats, offices, hall: { z: hall.z - depth / 2, depth: HALL }, width, depth };
}
