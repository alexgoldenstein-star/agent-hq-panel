/**
 * La planta en 3D. Una persona solo se mueve si su agente está trabajando o
 * espera una decisión, y un papel solo vuela cuando la base avisa una
 * delegación o una respuesta. Si no pasa nada, la escena queda quieta.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ACESFilmicToneMapping, DirectionalLight, Group, HemisphereLight, Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry,
  PMREMGenerator, Raycaster, RingGeometry, Scene, Sphere, Vector2, Vector3, WebGLRenderer, DoubleSide, type Material, type Texture,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { seed } from "./Avatar.tsx";
import { makeBuilding, makeDesk, makeMaterials, makePerson, makeScreens, type Look, type Person, type Screens } from "./floorModels.ts";
import { planFor, type FloorPlan } from "./floorPlan.ts";
import { validColor } from "./format.ts";
import { PULSE_MS, type AgentStatus, type OfficeAgent, type Pulse } from "./officeData.ts";
import { presenceOf } from "./presence.ts";
import type { Approval, Workspace } from "./types.ts";

const NARROW = 700;
const FRAME_MS = 1000 / 30;
const MOVE_MS = 700;
const AZIMUTH = 0.14; // Giro de la vista inicial, en radianes.
const TILT = 0.84; // Altura de la vista inicial.
const TILT_NARROW = 1.02;
const MAX_LIFT = 90; // Cuánto puede subir un cartel, en píxeles.
const CLOSE = 0.6; // Desde acá se muestran todos los nombres.
const PULSE_COLORS = { delegation: "#1f9d57", result: "#2f7de1", blocked: "#d0342c" } as const;

interface Actor { person: Person; screen: Mesh; status: AgentStatus; place: Group; ring: Mesh }

/** La escena y su cámara, sin nada de React. */
class Stage {
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(26, 1, 1, 200);
  readonly #controls: OrbitControls;
  readonly #actors = new Map<string, Actor>();
  readonly #papers = new Map<string, { mesh: Mesh; from: Vector3; to: Vector3; start: number }>();
  readonly #screens: Screens;
  readonly #plan: FloorPlan;
  readonly #labels: Map<string, HTMLElement>;
  readonly #calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  #home = { position: new Vector3(), target: new Vector3() };
  #travel: { start: number; from: [Vector3, Vector3]; to: [Vector3, Vector3] } | null = null;
  #frame = 0;
  #last = 0;
  #size = { width: 1, height: 1 };
  #moved = false;
  readonly #ray = new Raycaster();
  #hover: string | null = null;
  #onPick: (id: string) => void = () => undefined;

  constructor(canvas: HTMLCanvasElement, plan: FloorPlan, agents: OfficeAgent[], look: Look, labels: Map<string, HTMLElement>, narrow: boolean) {
    this.#plan = plan;
    this.#labels = labels;
    this.#renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    this.#renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.#renderer.toneMapping = ACESFilmicToneMapping;
    this.#renderer.toneMappingExposure = 1.02;
    this.#renderer.shadowMap.enabled = true;
    this.#renderer.shadowMap.type = PCFShadowMap;

    const room = new RoomEnvironment();
    const generator = new PMREMGenerator(this.#renderer);
    this.#scene.environment = generator.fromScene(room, 0.04).texture;
    this.#scene.environmentIntensity = 0.42;
    generator.dispose();
    room.dispose();

    const reach = Math.max(plan.width, plan.depth) / 2 + 2;
    const sun = new DirectionalLight("#fff1dc", 2.7);
    sun.position.set(-reach * 0.75, reach * 1.35, reach * 0.35);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(narrow ? 2048 : 4096);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 3;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 4 });
    this.#scene.add(sun, new HemisphereLight("#eaf2ff", "#b89f83", 0.75));

    const materials = makeMaterials();
    this.#screens = makeScreens();
    this.#scene.add(makeBuilding(plan, materials, look));
    const known = new Set(agents.map((a) => a.id));
    for (const seat of plan.seats) {
      if (!known.has(seat.id)) continue;
      const place = new Group();
      place.position.set(seat.x, 0, seat.z - 0.45);
      place.rotation.y = seat.yaw;
      const desk = makeDesk(materials, this.#screens, seat.boss, seed(seat.id));
      const person = makePerson(seat.id, seat.boss, materials, look.brand);
      const ring = new Mesh(new RingGeometry(1.12, 1.24, 56).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: "#2f7de1", transparent: true, opacity: 0.9 }));
      ring.position.set(0, 0.03, 0.3);
      ring.visible = false;
      place.add(desk.group, person.group, ring);
      this.#scene.add(place);
      this.#actors.set(seat.id, { person, screen: desk.screen, status: "idle", place, ring });
    }

    let press: [number, number] | null = null;
    this.#controls = new OrbitControls(this.#camera, canvas);
    Object.assign(this.#controls, { enableDamping: !this.#calm, dampingFactor: 0.12, minPolarAngle: 0.25, maxPolarAngle: 1.25, enableZoom: false });
    if (narrow) {
      // En el teléfono, un dedo recorre la página y dos mueven la oficina.
      this.#controls.touches.ONE = null;
      canvas.style.touchAction = "pan-y";
      this.#controls.enableZoom = true;
    }
    canvas.addEventListener("pointerdown", (event) => (press = [event.clientX, event.clientY]));
    canvas.addEventListener("pointerup", (event) => {
      // Un toque elige a la persona; si hubo arrastre, solo se movió la vista.
      if (!press || Math.hypot(event.clientX - press[0], event.clientY - press[1]) > 6) return;
      const id = this.#under(event);
      if (id) this.#onPick(id);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (event.buttons !== 0 || event.pointerType !== "mouse") return;
      const id = this.#under(event);
      canvas.style.cursor = id ? "pointer" : "";
      if (id === this.#hover) return;
      this.#hover = id;
      this.#wake();
    });
    this.#controls.addEventListener("start", () => (this.#moved = true));
    this.#controls.addEventListener("change", this.#wake);
    this.#wake();
  }

  set onPick(pick: (id: string) => void) {
    this.#onPick = pick;
  }

  /** Quién está debajo del puntero, si hay alguien. */
  #under(event: PointerEvent): string | null {
    const box = this.#renderer.domElement.getBoundingClientRect();
    const point = new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2);
    this.#ray.setFromCamera(point, this.#camera);
    let nearest: { id: string; distance: number } | null = null;
    for (const [id, actor] of this.#actors) {
      const body = actor.person.group.getWorldPosition(new Vector3()).setY(0.95);
      const desk = actor.place.localToWorld(new Vector3(0, 0.6, 0.6));
      for (const sphere of [new Sphere(body, 0.8), new Sphere(desk, 0.7)]) {
        const distance = this.#ray.ray.intersectSphere(sphere, new Vector3())?.distanceTo(this.#camera.position);
        if (distance !== undefined && (!nearest || distance < nearest.distance)) nearest = { id, distance };
      }
    }
    return nearest?.id ?? null;
  }

  /** La rueda del mouse acerca solo en pantalla completa: si no, trabaría la página. */
  set wheel(on: boolean) {
    if (this.#controls.touches.ONE !== null) this.#controls.enableZoom = on;
  }

  resize(width: number, height: number): void {
    if (width === 0 || height === 0) return;
    this.#size = { width, height };
    this.#renderer.setSize(width, height, false);
    this.#camera.aspect = width / height;
    this.#camera.updateProjectionMatrix();
    this.#fit();
    if (!this.#moved) this.#place(this.#home.position, this.#home.target);
    this.#wake();
  }

  /** Aleja la cámara hasta que entre toda la planta. */
  #fit(): void {
    const { width, depth } = this.#plan;
    const tilt = depth > width ? TILT_NARROW : TILT;
    const target = new Vector3(0, 0, 0);
    const direction = new Vector3(Math.sin(AZIMUTH) * Math.cos(tilt), Math.sin(tilt), Math.cos(AZIMUTH) * Math.cos(tilt));
    const probe = this.#camera.clone();
    let distance = 34;
    const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [0, 2.6].map((y) => new Vector3((x * width) / 2, y, (z * depth) / 2))));
    const slope = Math.tan((this.#camera.fov * Math.PI) / 360);
    for (let i = 0; i < 90; i++) {
      let fits = false;
      // Primero centra lo que se ve, después mira si entra.
      for (let pass = 0; pass < 4; pass++) {
        probe.position.copy(target).addScaledVector(direction, distance);
        probe.lookAt(target);
        probe.updateProjectionMatrix();
        probe.updateMatrixWorld();
        const seen = corners.map((c) => c.clone().project(probe));
        const [left, right] = [Math.min(...seen.map((p) => p.x)), Math.max(...seen.map((p) => p.x))];
        const [low, high] = [Math.min(...seen.map((p) => p.y)), Math.max(...seen.map((p) => p.y))];
        fits = left > -0.98 && right < 0.98 && low > -0.94 && high < 0.9;
        if (fits) break;
        target.x += ((left + right) / 2) * slope * probe.aspect * distance;
        target.z -= (((low + high) / 2 + 0.02) * slope * distance) / Math.sin(tilt);
      }
      if (fits) break;
      target.set(0, 0, 0);
      distance *= 1.03;
    }
    this.#home = { target, position: target.clone().addScaledVector(direction, distance) };
    this.#controls.minDistance = 5;
    this.#controls.maxDistance = distance * 1.25;
  }

  #place(position: Vector3, target: Vector3): void {
    this.#camera.position.copy(position);
    this.#controls.target.copy(target);
    this.#controls.update();
  }

  #go(position: Vector3, target: Vector3): void {
    if (this.#calm) this.#place(position, target);
    else this.#travel = { start: performance.now(), from: [this.#camera.position.clone(), this.#controls.target.clone()], to: [position, target] };
    this.#wake();
  }

  home(): void {
    this.#moved = false;
    this.#go(this.#home.position.clone(), this.#home.target.clone());
  }

  zoom(factor: number): void {
    this.#moved = true;
    const target = this.#controls.target.clone();
    const offset = this.#camera.position.clone().sub(target);
    offset.setLength(Math.min(this.#controls.maxDistance, Math.max(this.#controls.minDistance, offset.length() * factor)));
    this.#go(target.clone().add(offset), target);
  }

  select(id: string | null): void {
    for (const [key, actor] of this.#actors) actor.ring.visible = key === id;
    const actor = id ? this.#actors.get(id) : undefined;
    if (actor) {
      this.#moved = true;
      const target = actor.place.position.clone().setY(0.8);
      const direction = this.#home.position.clone().sub(this.#home.target).setY(0).normalize().multiplyScalar(0.8).setY(0.62).normalize();
      this.#go(target.clone().addScaledVector(direction, 13), target);
    } else if (this.#moved) this.home();
    this.#wake();
  }

  status(id: string, status: AgentStatus): void {
    const actor = this.#actors.get(id);
    if (!actor) return;
    actor.status = status;
    actor.screen.material = status === "running" ? this.#screens.on : status === "blocked_by_qa" || status === "error" ? this.#screens.bad : this.#screens.off;
    actor.person.pose(status, 0);
    this.#wake();
  }

  /** Un papel que viaja de un escritorio al otro. */
  pulses(list: Pulse[]): void {
    const current = new Set(list.map((p) => p.id));
    for (const [id, paper] of this.#papers) {
      if (current.has(id)) continue;
      this.#scene.remove(paper.mesh);
      paper.mesh.geometry.dispose();
      (paper.mesh.material as Material).dispose();
      this.#papers.delete(id);
    }
    for (const pulse of list) {
      const from = this.#actors.get(pulse.from);
      const to = this.#actors.get(pulse.to);
      if (this.#papers.has(pulse.id) || !from || !to) continue;
      const mesh = new Mesh(new PlaneGeometry(0.5, 0.66), new MeshBasicMaterial({ color: PULSE_COLORS[pulse.kind], side: DoubleSide, toneMapped: false }));
      mesh.castShadow = true;
      this.#scene.add(mesh);
      this.#papers.set(pulse.id, { mesh, from: from.place.position.clone().setY(1.5), to: to.place.position.clone().setY(1.5), start: performance.now() });
    }
    this.#wake();
  }

  readonly #wake = () => {
    if (this.#frame === 0) this.#frame = requestAnimationFrame(this.#draw);
  };

  readonly #draw = (now: number) => {
    this.#frame = 0;
    const active = [...this.#actors.values()].some((a) => a.status === "running" || a.status === "waiting_approval");
    if (now - this.#last < FRAME_MS - 2 && !this.#travel && this.#papers.size === 0) return this.#wake();
    this.#last = now;
    if (this.#travel) {
      const { start, from, to } = this.#travel;
      const t = Math.min(1, (now - start) / MOVE_MS);
      const ease = t * t * (3 - 2 * t);
      this.#place(from[0].clone().lerp(to[0], ease), from[1].clone().lerp(to[1], ease));
      if (t >= 1) this.#travel = null;
    }
    this.#controls.update();
    if (!this.#calm) {
      const time = now / 1000;
      let index = 0;
      for (const actor of this.#actors.values()) {
        index += 1;
        if (actor.status === "running" || actor.status === "waiting_approval") actor.person.pose(actor.status, time + index * 0.73);
      }
      this.#screens.scroll.offset.y = -Math.floor(time * 5) / 16;
    }
    for (const { mesh, from, to, start } of this.#papers.values()) {
      const t = this.#calm ? 1 : Math.min(1, Math.max(0, (now - start) / PULSE_MS));
      const ease = t * t * (3 - 2 * t);
      mesh.position.lerpVectors(from, to, ease);
      mesh.position.y += Math.sin(ease * Math.PI) * 2.4 + 0.5;
      mesh.lookAt(this.#camera.position);
      mesh.rotateZ(Math.sin(t * 9) * 0.25);
    }
    this.#renderer.render(this.#scene, this.#camera);
    this.#moveLabels();
    if (this.#travel || this.#papers.size > 0 || (active && !this.#calm)) this.#wake();
  };

  #moveLabels(): void {
    const { width, height } = this.#size;
    const far = this.#camera.position.distanceTo(this.#controls.target) > this.#home.position.distanceTo(this.#home.target) * CLOSE;
    const shown: { label: HTMLElement; x: number; y: number; width: number; height: number }[] = [];
    for (const [id, actor] of this.#actors) {
      const label = this.#labels.get(id);
      if (!label) continue;
      const up = actor.status === "waiting_approval";
      const point = actor.person.group.localToWorld(new Vector3(0, up ? 2.1 : 1.62, 0)).project(this.#camera);
      const visible = point.z < 1 && Math.abs(point.x) < 1.1 && Math.abs(point.y) < 1.1;
      label.style.visibility = visible ? "visible" : "hidden";
      label.classList.toggle("far", far && this.#hover !== id);
      if (visible) shown.push({ label, x: ((point.x + 1) / 2) * width, y: ((1 - point.y) / 2) * height, width: 0, height: 0 });
    }
    for (const item of shown) {
      item.width = item.label.offsetWidth;
      item.height = item.label.offsetHeight;
    }
    // De adelante hacia atrás: si un cartel tapa a otro, el de atrás sube.
    const placed: typeof shown = [];
    for (const item of shown.sort((a, b) => b.y - a.y)) {
      const start = item.y;
      if (getComputedStyle(item.label).opacity !== "0") {
        for (const other of [...placed].sort((a, b) => b.y - a.y)) {
          const beside = Math.abs(other.x - item.x) >= (other.width + item.width) / 2 + 2;
          const apart = item.y - item.height >= other.y + 2 || item.y <= other.y - other.height - 2;
          if (!beside && !apart) item.y = other.y - other.height - 3;
        }
        if (start - item.y > MAX_LIFT) item.y = start;
        placed.push(item);
      }
      item.label.style.transform = `translate(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = -1; // Impide que un aviso tardío vuelva a dibujar.
    this.#controls.dispose();
    this.#scene.environment?.dispose();
    this.#scene.traverse((item) => {
      if (!(item instanceof Mesh)) return;
      item.geometry.dispose();
      for (const material of [item.material].flat() as (Material & { map?: Texture | null })[]) {
        material.map?.dispose();
        material.dispose();
      }
    });
    for (const material of [this.#screens.off, this.#screens.on, this.#screens.bad]) material.dispose();
    this.#renderer.dispose();
  }
}

export default function Floor3D({ agents, pending, pulses, workspace, selected, full, onSelect, onFailure }: {
  agents: OfficeAgent[]; pending: Approval[]; pulses: Pulse[]; workspace: Workspace; selected: string | null; full: boolean;
  onSelect: (id: string | null) => void; onFailure: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const [stage, setStage] = useState<Stage | null>(null);
  const [narrow, setNarrow] = useState(() => innerWidth < NARROW);

  const brand = validColor(workspace.brand_kit.primary_color, "#1f2937");
  const accent = validColor(workspace.brand_kit.accent_color, brand);
  // La escena se arma de nuevo solo si cambia el equipo o la marca, no con cada movimiento.
  const crew = agents.map((a) => `${a.id}:${a.team}:${a.agent_type}`).join();
  const latest = useRef(agents);
  latest.current = agents;
  const plan = useMemo(() => planFor(latest.current, narrow ? 2 : 3), [crew, narrow]);

  useEffect(() => {
    const box = holder.current;
    if (!box) return;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    box.append(canvas);
    let next: Stage;
    try {
      next = new Stage(canvas, plan, latest.current, { brand, accent, name: workspace.name }, labels.current, narrow);
    } catch {
      canvas.remove();
      onFailure();
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setNarrow(entry.contentRect.width < NARROW);
      next.resize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(box);
    const onLost = (event: Event) => {
      event.preventDefault();
      onFailure();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    setStage(next);
    return () => {
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      setStage(null);
      next.dispose();
      canvas.remove();
    };
  }, [plan, brand, accent, workspace.name, narrow, onFailure]);

  const decisions = new Map<string, number>();
  for (const a of pending) if (a.agent_id) decisions.set(a.agent_id, (decisions.get(a.agent_id) ?? 0) + 1);
  const people = agents.map((agent) => ({ agent, count: decisions.get(agent.id) ?? 0, presence: presenceOf(agent, decisions.get(agent.id) ?? 0) }));
  const statuses = people.map((p) => `${p.agent.id}=${p.presence.status}`).join();

  useEffect(() => {
    for (const entry of statuses.split(",").filter(Boolean)) {
      const [id, status] = entry.split("=") as [string, AgentStatus];
      stage?.status(id, status);
    }
  }, [stage, statuses]);
  useEffect(() => stage?.pulses(pulses), [stage, pulses]);
  useEffect(() => {
    if (stage) stage.onPick = (id) => onSelect(id);
  });
  useEffect(() => stage?.select(selected), [stage, selected]);
  useEffect(() => {
    if (stage) stage.wheel = full;
  }, [stage, full]);

  const height = narrow ? 600 : 680;
  return (
    <div ref={frame} className={narrow ? "floor narrow" : "floor"} style={{ "--map-height": `${height}px` } as CSSProperties}>
      <div ref={holder} className="floor-canvas" />
      {people.map(({ agent, count, presence }) => (
        <button
          key={agent.id}
          ref={(element) => void (element ? labels.current.set(agent.id, element) : labels.current.delete(agent.id))}
          className={`tag3d ${agent.agent_type} is-${presence.status}${agent.is_enabled ? "" : " off"}`}
          aria-pressed={selected === agent.id}
          aria-label={`${agent.name}. ${presence.label}${presence.bubble ? `: ${presence.bubble}` : ""}`}
          onClick={() => onSelect(selected === agent.id ? null : agent.id)}
        >
          <span className="who">{agent.name}{count > 0 && <b>{count}</b>}</span>
          {(presence.bubble ?? presence.note) && <span className="what">{presence.bubble ?? presence.note}</span>}
        </button>
      ))}
      <div className="floor-tools" role="group" aria-label="Cámara">
        <button aria-label="Acercar" onClick={() => stage?.zoom(0.75)}>+</button>
        <button aria-label="Alejar" onClick={() => stage?.zoom(1.33)}>−</button>
        <button onClick={() => (selected ? onSelect(null) : stage?.home())}>Ver todo</button>
      </div>
      <p className="floor-help">{narrow ? "Con dos dedos la movés." : "Tocá a una persona para acercarte. Arrastrá para girar."}</p>
    </div>
  );
}
