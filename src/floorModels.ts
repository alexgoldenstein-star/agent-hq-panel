/** Las piezas de la planta en 3D: paredes, muebles y personas. Todo se dibuja con código. */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CapsuleGeometry, Color, CylinderGeometry, Euler, Group, LatheGeometry,
  Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, RepeatWrapping, SphereGeometry, SRGBColorSpace,
  Vector2, Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { HAIR, seed, SKIN } from "./Avatar.tsx";
import type { AgentStatus } from "./officeData.ts";
import type { FloorPlan, Office3D } from "./floorPlan.ts";

type Triple = [number, number, number];

/** Junta muchas piezas quietas en una sola, para que la escena sea liviana. */
export class Batch {
  readonly #parts: BufferGeometry[] = [];
  readonly #base = new Matrix4();

  /** A partir de acá, las piezas se ubican respecto de este punto. */
  at(x: number, y: number, z: number, yaw = 0): this {
    this.#base.compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, yaw, 0)), new Vector3(1, 1, 1));
    return this;
  }

  add(source: BufferGeometry, color: string, position: Triple, rotation: Triple = [0, 0, 0], scale: Triple = [1, 1, 1]): this {
    const part = source.index ? source.toNonIndexed() : source.clone();
    source.dispose();
    part.applyMatrix4(new Matrix4().compose(new Vector3(...position), new Quaternion().setFromEuler(new Euler(...rotation)), new Vector3(...scale)));
    part.applyMatrix4(this.#base);
    const { r, g, b } = new Color(color);
    const count = part.getAttribute("position").count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([r, g, b], i * 3);
    part.setAttribute("color", new BufferAttribute(colors, 3));
    part.deleteAttribute("uv");
    this.#parts.push(part);
    return this;
  }

  box(size: Triple, color: string, position: Triple, rotation?: Triple): this {
    return this.add(new BoxGeometry(...size), color, position, rotation);
  }

  soft(size: Triple, radius: number, color: string, position: Triple, rotation?: Triple): this {
    return this.add(new RoundedBoxGeometry(...size, 3, Math.min(radius, Math.min(...size) / 2 - 0.001)), color, position, rotation);
  }

  tube(top: number, bottom: number, height: number, color: string, position: Triple, rotation?: Triple): this {
    return this.add(new CylinderGeometry(top, bottom, height, 20), color, position, rotation);
  }

  ball(radius: number, color: string, position: Triple, scale?: Triple): this {
    return this.add(new SphereGeometry(radius, 20, 14), color, position, [0, 0, 0], scale);
  }

  mesh(material: MeshStandardMaterial): Mesh {
    const merged = this.#parts.length > 0 ? mergeGeometries(this.#parts) : new BufferGeometry();
    for (const part of this.#parts) part.dispose();
    const mesh = new Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

function canvasTexture(width: number, height: number, draw: (pen: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("El navegador no permite dibujar.");
  draw(pen);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Siempre la misma secuencia: el piso no cambia cada vez que se abre. */
function sequence(start: number): () => number {
  let value = start;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}

export interface Materials { solid: MeshStandardMaterial; skin: MeshStandardMaterial; glass: MeshStandardMaterial; wood: MeshStandardMaterial; carpet: MeshStandardMaterial }

export function makeMaterials(): Materials {
  const next = sequence(4211);
  const wood = canvasTexture(1024, 1024, (pen) => {
    for (let row = 0; row < 16; row++) {
      let x = -next() * 300;
      while (x < 1024) {
        const length = 260 + next() * 240;
        pen.fillStyle = `hsl(${29 + next() * 5} ${32 + next() * 8}% ${59 + next() * 9}%)`;
        pen.fillRect(x, row * 64, length, 64);
        for (let i = 0; i < 7; i++) {
          pen.fillStyle = `rgb(80 50 25 / ${0.03 + next() * 0.06})`;
          pen.fillRect(x, row * 64 + next() * 62, length, 1 + next() * 2);
        }
        pen.fillStyle = "rgb(60 38 20 / .35)";
        pen.fillRect(x, row * 64, 2, 64);
        x += length;
      }
      pen.fillStyle = "rgb(60 38 20 / .35)";
      pen.fillRect(0, row * 64, 1024, 2);
    }
  });
  const carpet = canvasTexture(256, 256, (pen) => {
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      pen.fillStyle = `rgb(0 0 0 / ${next() * 0.13})`;
      pen.fillRect(next() * 256, next() * 256, 1.5, 1.5);
    }
  });
  for (const texture of [wood, carpet]) texture.wrapS = texture.wrapT = RepeatWrapping;
  return {
    solid: new MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }),
    skin: new MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }),
    glass: new MeshStandardMaterial({ color: "#cfe6ee", transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0.1, depthWrite: false }),
    wood: new MeshStandardMaterial({ map: wood, roughness: 0.5 }),
    carpet: new MeshStandardMaterial({ map: carpet, vertexColors: true, roughness: 0.95 }),
  };
}

/** Un rectángulo de piso con la textura repetida a tamaño real. */
function floorPiece(width: number, depth: number, tile: number, color: string): BufferGeometry {
  const plane = new PlaneGeometry(width, depth).rotateX(-Math.PI / 2);
  const uv = plane.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * width) / tile, (uv.getY(i) * depth) / tile);
  const { r, g, b } = new Color(color);
  plane.setAttribute("color", new BufferAttribute(new Float32Array(Array.from({ length: uv.count }, () => [r, g, b]).flat()), 3));
  return plane;
}

const CARPETS = ["#8fa3ad", "#a9a08c", "#93a58f", "#a7919a", "#9a9fb5", "#b09a82"];
const WALL = "#eeebe4";
const FRAME = "#3c4147";

function plant(b: Batch, x: number, z: number, height = 1): void {
  b.at(x, 0, z);
  b.tube(0.2, 0.15, 0.36, "#d8d3c8", [0, 0.18, 0]).tube(0.18, 0.18, 0.02, "#4a3a2c", [0, 0.36, 0]);
  for (let i = 0; i < 11; i++) {
    const turn = i * 2.4;
    const lean = 0.25 + (i % 4) * 0.17;
    const size = (0.5 + (i % 3) * 0.13) * height;
    b.add(new SphereGeometry(0.5, 10, 8), i % 2 ? "#4c7a4b" : "#3b6641",
      [Math.sin(turn) * lean * size * 0.75, 0.38 + size * 0.55, Math.cos(turn) * lean * size * 0.75], [Math.cos(turn) * lean, 0, -Math.sin(turn) * lean], [0.17, size, 0.05]);
  }
}

function bookcase(b: Batch, x: number, z: number, key: number): void {
  const next = sequence(key + 11);
  b.at(x, 0, z);
  b.box([1.5, 1.7, 0.04], "#a98660", [0, 0.85, -0.15]);
  for (const side of [-0.75, 0.75]) b.box([0.04, 1.7, 0.34], "#b8946c", [side, 0.85, 0]);
  for (let shelf = 0; shelf < 5; shelf++) b.box([1.5, 0.035, 0.34], "#b8946c", [0, 0.02 + shelf * 0.42, 0]);
  const books = ["#7b4b43", "#3f5a6b", "#c9b27c", "#5d6b55", "#d9d4c8", "#6b5a78"];
  for (let shelf = 0; shelf < 4; shelf++) {
    let left = -0.7;
    while (left < 0.55) {
      const thick = 0.035 + next() * 0.04;
      const tall = 0.24 + next() * 0.11;
      if (next() > 0.16) b.box([thick, tall, 0.2], books[Math.floor(next() * books.length)]!, [left + thick / 2, 0.04 + shelf * 0.42 + tall / 2, 0.02]);
      left += thick + 0.004;
    }
  }
}

function sofa(b: Batch, x: number, z: number, yaw: number, color: string): void {
  b.at(x, 0, z, yaw);
  b.soft([2.1, 0.26, 0.85], 0.08, color, [0, 0.28, 0]).soft([2.1, 0.55, 0.24], 0.1, color, [0, 0.55, -0.34]);
  for (const side of [-1, 1]) b.soft([0.22, 0.42, 0.85], 0.09, color, [side * 0.98, 0.42, 0]).soft([0.86, 0.16, 0.62], 0.07, color, [side * 0.44, 0.47, 0.06]);
}

/** Vidrio con marco entre dos puntos, dejando el hueco de una puerta. */
function glassWall(b: Batch, glass: BufferGeometry[], x: number, z: number, width: number, height: number): void {
  const door = 1.3;
  const side = (width - door) / 2;
  b.at(x, 0, z);
  for (const s of [-1, 1]) {
    const middle = s * (door / 2 + side / 2);
    b.box([side, 0.1, 0.07], FRAME, [middle, 0.05, 0]).box([side, 0.05, 0.05], FRAME, [middle, height, 0]);
    b.box([0.05, height, 0.05], FRAME, [s * (door / 2), height / 2, 0]).box([0.05, height, 0.05], FRAME, [middle, height / 2, 0]);
    glass.push(new BoxGeometry(side, height - 0.1, 0.02).translate(x + middle, height / 2 + 0.05, z));
  }
}

export interface Look { brand: string; accent: string; name: string }

/** El edificio con sus muebles fijos. */
export function makeBuilding(plan: FloorPlan, materials: Materials, look: Look): Group {
  const group = new Group();
  const b = new Batch();
  const glass: BufferGeometry[] = [];
  const { width, depth, hall } = plan;
  const left = -width / 2;
  const back = -depth / 2;
  const high = 2.6;

  b.at(0, 0, 0).box([width + 0.7, 0.3, depth + 0.7], "#c9c6bd", [0, -0.16, 0]);
  const wood = new Mesh(floorPiece(width, depth, 4, "#ffffff"), materials.wood);
  wood.position.y = 0.002;
  wood.receiveShadow = true;
  group.add(wood);

  // Pared del fondo y pared izquierda, altas y con ventanas. Las otras dos son bajas para poder ver adentro.
  const wall = (length: number, x: number, z: number, yaw: number) => {
    const panes = Math.max(1, Math.round(length / 4.2));
    const step = length / panes;
    b.at(x, 0, z, yaw).box([length, 0.8, 0.16], WALL, [0, 0.4, 0]).box([length, 0.35, 0.16], WALL, [0, high - 0.175, 0]);
    for (let i = 0; i <= panes; i++) b.box([0.9, high, 0.16], WALL, [Math.min(length / 2 - 0.45, Math.max(-length / 2 + 0.45, -length / 2 + i * step)), high / 2, 0]);
    b.box([length, 0.04, 0.3], "#fbfaf6", [0, 0.82, 0.06]);
    for (let i = 0; i < panes; i++) b.box([0.05, high - 1.15, 0.07], FRAME, [-length / 2 + (i + 0.5) * step, 0.8 + (high - 1.15) / 2, 0]);
    glass.push(new BoxGeometry(length, high - 1.15, 0.02).translate(0, 0.8 + (high - 1.15) / 2, 0).rotateY(yaw).translate(x, 0, z));
  };
  wall(width + 0.16, 0, back - 0.08, 0);
  wall(depth, left - 0.08, 0, Math.PI / 2);
  b.at(0, 0, 0).box([0.14, 0.32, depth + 0.16], WALL, [width / 2 + 0.07, 0.16, 0]).box([width + 0.3, 0.32, 0.14], WALL, [0, 0.16, depth / 2 + 0.07]);

  plan.offices.forEach((office, index) => furnishOffice(b, glass, group, materials, office, index, plan));
  furnishHall(b, group, materials, plan, look);

  // Un panel con el nombre de la empresa, detrás del CEO.
  const sign = canvasTexture(1024, 256, (pen) => {
    pen.fillStyle = look.brand;
    pen.fillRect(0, 0, 1024, 256);
    pen.fillStyle = look.accent;
    pen.fillRect(0, 232, 1024, 24);
    pen.fillStyle = new Color(look.brand).getHSL({ h: 0, s: 0, l: 0 }).l > 0.6 ? "#111111" : "#ffffff";
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    let size = 120;
    do pen.font = `700 ${size}px system-ui, "Segoe UI", Roboto, sans-serif`;
    while (pen.measureText(look.name).width > 920 && (size -= 6) > 30);
    pen.fillText(look.name, 512, 120);
  });
  const panel = new Mesh(new PlaneGeometry(4.4, 1.1), new MeshStandardMaterial({ map: sign, roughness: 0.6 }));
  panel.position.set(0, 1.35, hall.z - 1.94);
  group.add(panel);
  b.at(0, 0, hall.z - 2).box([4.6, 1.95, 0.08], "#ded9ce", [0, 0.975, 0]);

  group.add(b.mesh(materials.solid));
  const panes = new Mesh(mergeGeometries(glass), materials.glass);
  for (const piece of glass) piece.dispose();
  group.add(panes);
  return group;
}

function furnishOffice(b: Batch, glass: BufferGeometry[], group: Group, materials: Materials, office: Office3D, index: number, plan: FloorPlan): void {
  const { x, z, width, depth, row } = office;
  const carpet = new Mesh(floorPiece(width - 0.9, depth - 0.9, 1.2, CARPETS[index % CARPETS.length]!), materials.carpet);
  carpet.position.set(x, 0.012, z);
  carpet.receiveShadow = true;
  group.add(carpet);
  glassWall(b, glass, x, row === "back" ? z + depth / 2 : z - depth / 2, width, 2);
  // Tabique con la oficina de al lado.
  if (x + width / 2 < plan.width / 2 - 0.1) {
    b.at(x + width / 2, 0, z).box([0.1, 1.15, depth], WALL, [0, 0.575, 0]).box([0.14, 0.04, depth], "#b8946c", [0, 1.17, 0]);
  }
  bookcase(b, x - width / 2 + 1.15, z - depth / 2 + 0.35, index);
  plant(b, x + width / 2 - 0.65, z - depth / 2 + 0.7, 1.15);
  plant(b, x - width / 2 + 0.6, z + depth / 2 - 0.65, 0.8);
}

function furnishHall(b: Batch, group: Group, materials: Materials, plan: FloorPlan, look: Look): void {
  const { hall, width } = plan;
  const rug = new Mesh(floorPiece(7.6, 3.6, 1.2, "#c8c0b2"), materials.carpet);
  rug.position.set(0, 0.014, hall.z + 0.2);
  rug.receiveShadow = true;
  group.add(rug);
  const side = width / 2 - 2.6;
  if (side < 5) {
    plant(b, -width / 2 + 0.7, hall.z, 1.2);
    plant(b, width / 2 - 0.7, hall.z, 1.2);
    return;
  }
  // Sala de estar.
  sofa(b, -side - 0.9, hall.z, Math.PI / 2, look.brand);
  sofa(b, -side + 0.9, hall.z - 1.75, 0, "#a39c8f");
  b.at(-side + 0.8, 0, hall.z).tube(0.55, 0.55, 0.05, "#c39d72", [0, 0.4, 0]).tube(0.05, 0.05, 0.38, FRAME, [0, 0.19, 0]).tube(0.3, 0.3, 0.02, FRAME, [0, 0.02, 0]);
  b.box([0.3, 0.03, 0.22], "#e9e6df", [0.12, 0.44, 0.05]).tube(0.045, 0.035, 0.09, "#ffffff", [-0.2, 0.47, -0.1]);
  plant(b, -side - 1.8, hall.z - 1.9, 1.2);
  // Mesa de reuniones.
  b.at(side, 0, hall.z).soft([2.7, 0.06, 1.2], 0.03, "#c39d72", [0, 0.73, 0]);
  for (const s of [-1, 1]) b.box([0.08, 0.7, 0.8], FRAME, [s * 0.95, 0.35, 0]);
  for (const dx of [-0.85, 0, 0.85]) for (const s of [-1, 1]) chair(b.at(side + dx, 0, hall.z + s * 0.95, s > 0 ? Math.PI : 0), "#6f7780");
  plant(b, side + 1.9, hall.z - 1.9, 1.2);
}

function chair(b: Batch, color: string): void {
  b.soft([0.5, 0.09, 0.48], 0.04, color, [0, 0.46, 0]).soft([0.46, 0.56, 0.07], 0.035, color, [0, 0.82, -0.25], [-0.1, 0, 0]);
  b.box([0.06, 0.3, 0.04], FRAME, [0, 0.52, -0.25]).tube(0.03, 0.03, 0.36, FRAME, [0, 0.26, 0]);
  for (let i = 0; i < 5; i++) {
    const turn = (i / 5) * Math.PI * 2;
    b.box([0.04, 0.035, 0.27], FRAME, [Math.sin(turn) * 0.135, 0.07, Math.cos(turn) * 0.135], [0, turn, 0]).ball(0.035, "#22252a", [Math.sin(turn) * 0.27, 0.036, Math.cos(turn) * 0.27]);
  }
}

/** Las pantallas: apagada, trabajando y con problema. Se comparten entre todos los escritorios. */
export interface Screens { off: MeshStandardMaterial; on: MeshBasicMaterial; bad: MeshBasicMaterial; scroll: CanvasTexture }

export function makeScreens(): Screens {
  const next = sequence(977);
  const scroll = canvasTexture(256, 256, (pen) => {
    pen.fillStyle = "#12301f";
    pen.fillRect(0, 0, 256, 256);
    const inks = ["#8ff0b5", "#d8ffe6", "#54c488", "#f3d98b"];
    for (let line = 0; line < 16; line++) {
      let x = 14 + Math.floor(next() * 3) * 16;
      while (x < 220) {
        const length = 14 + next() * 50;
        pen.fillStyle = inks[Math.floor(next() * inks.length)]!;
        pen.fillRect(x, line * 16 + 5, Math.min(length, 240 - x), 6);
        x += length + 8;
        if (next() > 0.7) break;
      }
    }
  });
  scroll.wrapS = scroll.wrapT = RepeatWrapping;
  const bad = canvasTexture(256, 160, (pen) => {
    pen.fillStyle = "#8c1d18";
    pen.fillRect(0, 0, 256, 160);
    pen.fillStyle = "#fff";
    pen.fillRect(119, 34, 18, 60);
    pen.fillRect(119, 106, 18, 18);
  });
  return {
    off: new MeshStandardMaterial({ color: "#15181b", roughness: 0.25 }),
    on: new MeshBasicMaterial({ map: scroll }),
    bad: new MeshBasicMaterial({ map: bad }),
    scroll,
  };
}

/** Escritorio con su silla. La persona se sienta en el origen y mira hacia +z. */
export function makeDesk(materials: Materials, screens: Screens, boss: boolean, key: number): { group: Group; screen: Mesh } {
  const group = new Group();
  const b = new Batch().at(0, 0, 0);
  const width = boss ? 1.75 : 1.45;
  const top = boss ? "#8a6242" : "#d2b08a";
  chair(b, boss ? "#33383e" : "#6f7780");
  b.at(0, 0, 0.62).soft([width, 0.045, 0.74], 0.02, top, [0, 0.72, 0]);
  if (boss) {
    b.box([width - 0.1, 0.5, 0.03], "#7a5539", [0, 0.44, 0.28]);
    for (const s of [-1, 1]) b.box([0.04, 0.7, 0.66], "#7a5539", [s * (width / 2 - 0.07), 0.35, 0]);
  } else {
    for (const s of [-1, 1]) b.box([0.05, 0.03, 0.62], FRAME, [s * (width / 2 - 0.1), 0.02, 0]).box([0.05, 0.7, 0.05], FRAME, [s * (width / 2 - 0.1), 0.36, 0]);
  }
  b.soft([0.4, 0.42, 0.5], 0.02, "#e6e3dc", [width / 2 - 0.36, 0.23, -0.02]);
  b.tube(0.04, 0.034, 0.09, ["#ffffff", "#c9694f", "#4f7d8c"][key % 3]!, [width / 2 - 0.2, 0.79, -0.1]);
  b.box([0.2, 0.015, 0.28], "#fbfaf6", [-width / 2 + 0.22, 0.75, -0.05], [0, 0.2, 0]);

  let screen: Mesh;
  if (boss) {
    // Notebook: baja, para que se le vea la cara.
    b.box([0.36, 0.016, 0.25], "#b9bdc2", [0, 0.752, -0.12]).box([0.36, 0.24, 0.012], "#9da2a8", [0, 0.865, 0.045], [0.28, 0, 0]);
    screen = new Mesh(new PlaneGeometry(0.33, 0.21), screens.off);
    screen.position.set(0, 0.866, 0.62 + 0.036);
    screen.rotation.set(-0.28, Math.PI, 0, "YXZ");
  } else {
    b.box([0.4, 0.018, 0.13], "#eceae5", [0, 0.752, -0.2]).soft([0.06, 0.025, 0.1], 0.012, "#eceae5", [0.29, 0.755, -0.2]);
    b.box([0.24, 0.015, 0.17], FRAME, [0, 0.75, 0.16]).box([0.05, 0.24, 0.03], FRAME, [0, 0.86, 0.2]);
    b.soft([0.66, 0.4, 0.03], 0.012, "#24282c", [0, 1.09, 0.17]);
    screen = new Mesh(new PlaneGeometry(0.62, 0.36), screens.off);
    screen.position.set(0, 1.09, 0.62 + 0.153);
    screen.rotation.y = Math.PI;
  }
  group.add(b.mesh(materials.solid), screen);
  return { group, screen };
}

const SHIRTS = ["#5f7f95", "#a45f50", "#6d8468", "#c2a35f", "#7d6b8a", "#d8d4cb", "#4d5a68", "#b77f78"];
const TROUSERS = ["#2f3640", "#4a4038", "#3c4654", "#59564f"];

export interface Person {
  group: Group;
  /** Pone el cuerpo en la postura del estado. "time" en segundos mueve solo a quien está activo. */
  pose: (status: AgentStatus, time: number) => void;
}

export function makePerson(id: string, boss: boolean, materials: Materials, brand: string): Person {
  const n = seed(id);
  const skin = SKIN[n % SKIN.length]!;
  const hair = HAIR[(n >>> 3) % HAIR.length]!;
  const cut = (n >>> 6) % 4;
  const shirt = boss ? `#${new Color(brand).lerp(new Color("#23272d"), 0.42).getHexString()}` : SHIRTS[(n >>> 11) % SHIRTS.length]!;
  const trousers = TROUSERS[(n >>> 14) % TROUSERS.length]!;
  const group = new Group();

  const legs = (standing: boolean) => {
    const b = new Batch().at(0, 0, 0);
    for (const s of [-1, 1]) {
      const x = s * 0.095;
      if (standing) {
        b.add(new CapsuleGeometry(0.078, 0.68, 6, 14), trousers, [x, 0.5, 0], [0, 0, s * 0.02]);
        b.soft([0.1, 0.09, 0.26], 0.04, "#2a2522", [x, 0.045, 0.05]);
      } else {
        b.add(new CapsuleGeometry(0.082, 0.34, 6, 14), trousers, [x, 0.56, 0.2], [Math.PI / 2, 0, 0]);
        b.add(new CapsuleGeometry(0.062, 0.36, 6, 14), trousers, [x, 0.3, 0.41], [0.08, 0, 0]);
        b.soft([0.1, 0.09, 0.26], 0.04, "#2a2522", [x, 0.045, 0.45]);
      }
    }
    return b.mesh(materials.skin);
  };
  const seated = legs(false);
  const standing = legs(true);

  const upper = new Group();
  const torso = new Batch().at(0, 0, 0);
  const outline = [[0, -0.03], [0.13, -0.03], [0.15, 0.04], [0.142, 0.17], [0.165, 0.32], [0.172, 0.41], [0.14, 0.475], [0.06, 0.505], [0, 0.505]].map(([x, y]) => new Vector2(x, y));
  torso.add(new LatheGeometry(outline, 26), shirt, [0, 0, 0], [0, 0, 0], [1.16, 1, 0.74]);
  torso.tube(0.047, 0.054, 0.13, skin, [0, 0.545, 0.005]);
  if (boss) {
    // Saco abierto, con la camisa a la vista.
    torso.add(new SphereGeometry(0.1, 14, 10), "#f4f2ec", [0, 0.36, 0.082], [0, 0, 0], [0.55, 1.35, 0.5]);
    torso.box([0.032, 0.2, 0.012], "#2b2f35", [0, 0.34, 0.136], [-0.06, 0, 0]);
  } else {
    torso.add(new CylinderGeometry(0.062, 0.075, 0.035, 20), shirt, [0, 0.5, 0.004]);
  }
  upper.add(torso.mesh(materials.skin));

  const head = new Group();
  head.position.y = 0.6;
  const face = new Batch().at(0, 0, 0);
  face.ball(0.11, skin, [0, 0.1, 0.008], [0.86, 1.14, 0.96]);
  face.ball(0.02, skin, [0, 0.082, 0.112], [0.75, 1.1, 1]);
  face.add(new SphereGeometry(0.02, 10, 6), "#a2564a", [0, 0.035, 0.098], [0, 0, 0], [1.25, 0.3, 0.4]);
  for (const s of [-1, 1]) {
    face.ball(0.022, skin, [s * 0.094, 0.095, 0], [0.5, 1.1, 0.8]);
    face.ball(0.0155, "#ffffff", [s * 0.036, 0.112, 0.097], [1.1, 0.75, 0.6]).ball(0.0095, "#2a1d16", [s * 0.036, 0.112, 0.105], [1, 1, 0.6]);
    face.box([0.034, 0.006, 0.008], hair, [s * 0.037, 0.142, 0.1], [0, s * 0.25, s * -0.16]);
  }
  const cap = (theta: number, tilt: number, size = 0.118) =>
    face.add(new SphereGeometry(size, 24, 14, 0, Math.PI * 2, 0, theta), hair, [0, 0.112, -0.008], [tilt, 0, 0], [0.89, 1.12, 1]);
  if (cut === 0) cap(1.62, -0.5);
  if (cut === 1) {
    cap(1.6, -0.45, 0.121);
    face.soft([0.2, 0.25, 0.075], 0.035, hair, [0, 0.0, -0.075]);
    for (const s of [-1, 1]) face.soft([0.034, 0.22, 0.09], 0.016, hair, [s * 0.098, 0.03, -0.012]);
  }
  if (cut === 2) {
    for (let i = 0; i < 26; i++) {
      const turn = i * 2.4;
      const fall = Math.sqrt(i / 26) * 1.55;
      const p = new Vector3(Math.sin(fall) * Math.sin(turn), Math.cos(fall), Math.sin(fall) * Math.cos(turn)).applyEuler(new Euler(-0.5, 0, 0));
      face.ball(0.036, hair, [p.x * 0.097, 0.112 + p.y * 0.122, -0.008 + p.z * 0.108]);
    }
  }
  if (cut === 3) {
    cap(1.6, -0.45);
    face.ball(0.05, hair, [0, 0.215, -0.085]);
  }
  if ((n >>> 9) % 3 === 0) {
    for (const s of [-1, 1]) face.add(new CylinderGeometry(0.027, 0.027, 0.004, 18), "#30343a", [s * 0.037, 0.11, 0.1165], [Math.PI / 2, 0, 0]).add(new CylinderGeometry(0.0225, 0.0225, 0.005, 18), "#dfeaf0", [s * 0.037, 0.11, 0.1168], [Math.PI / 2, 0, 0]);
    face.box([0.02, 0.005, 0.005], "#30343a", [0, 0.115, 0.118]);
    for (const s of [-1, 1]) face.ball(0.0095, "#2a1d16", [s * 0.037, 0.111, 0.1185], [1, 1, 0.4]);
  }
  head.add(face.mesh(materials.skin));
  upper.add(head);

  const arms = [-1, 1].map((side) => {
    const shoulder = new Group();
    shoulder.position.set(side * 0.205, 0.43, 0);
    shoulder.add(new Batch().at(0, 0, 0).add(new CapsuleGeometry(0.05, 0.22, 6, 14), shirt, [0, -0.12, 0]).mesh(materials.skin));
    const elbow = new Group();
    elbow.position.y = -0.26;
    const sleeve = boss || (n >>> 17) % 2 === 0;
    elbow.add(new Batch().at(0, 0, 0)
      .add(new CapsuleGeometry(0.041, 0.19, 6, 14), sleeve ? shirt : skin, [0, -0.11, 0])
      .add(new SphereGeometry(0.043, 14, 10), skin, [0, -0.255, 0.004], [0, 0, 0], [0.8, 1.25, 0.6]).mesh(materials.skin));
    shoulder.add(elbow);
    upper.add(shoulder);
    return { shoulder, elbow, side };
  });
  group.add(seated, standing, upper);

  const pose = (status: AgentStatus, time: number) => {
    const up = status === "waiting_approval";
    seated.visible = !up;
    standing.visible = up;
    // Para pedir una decisión se levanta y se para al lado del escritorio.
    group.position.set(up ? -1.12 : 0, 0, up ? 0.35 : 0);
    upper.position.y = up ? 0.9 : 0.55;
    const busy = status === "running";
    const down = status === "blocked_by_qa" || status === "error";
    upper.rotation.x = busy ? 0.1 : down ? 0.14 : up ? 0 : -0.06;
    head.rotation.set(busy ? 0.1 + Math.sin(time * 1.1) * 0.03 : down ? 0.42 : up ? -0.12 : 0, busy ? Math.sin(time * 0.6) * 0.14 : 0, 0);
    for (const { shoulder, elbow, side } of arms) {
      if (busy) {
        const tap = Math.sin(time * 11 + side * 1.4) * 0.05 * (Math.sin(time * 0.9) > -0.6 ? 1 : 0.1);
        shoulder.rotation.set(-0.62, 0, side * 0.12);
        elbow.rotation.set(-1.0 + tap, 0, side * -0.28);
      } else if (up && side === 1) {
        shoulder.rotation.set(0, 0, 2.75 + Math.sin(time * 3.2) * 0.07);
        elbow.rotation.set(-0.12, 0, 0.25 + Math.sin(time * 3.2) * 0.14);
      } else if (up) {
        shoulder.rotation.set(0.04, 0, side * 0.12);
        elbow.rotation.set(-0.16, 0, 0);
      } else {
        shoulder.rotation.set(-0.36, 0, side * 0.1);
        elbow.rotation.set(-0.82, 0, side * -0.42);
      }
    }
  };
  pose("idle", 0);
  return { group, pose };
}
