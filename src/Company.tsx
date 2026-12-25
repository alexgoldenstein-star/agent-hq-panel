import { useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { BrandFields, LogoField } from "./BrandFields.tsx";
import { check, db } from "./db.ts";
import { dateTime, validColor } from "./format.ts";
import { useAction, useLive } from "./hooks.ts";
import { Schedule } from "./Schedule.tsx";
import type { Workspace } from "./types.ts";

interface Connection {
  id: string;
  name: string;
  state: string;
  ok: boolean;
}

/** Una sesión sin señal de vida reciente se considera cerrada. */
const ALIVE_MS = 3 * 60_000;

async function load(workspace: Workspace, isAdmin: boolean) {
  const [accounts, sessions, agents] = await Promise.all([
    db.from("channel_accounts").select("id, nickname, status").eq("workspace_id", workspace.id).order("nickname")
      .returns<{ id: string; nickname: string; status: string }[]>(),
    isAdmin
      ? db.from("wa_sessions").select("id, label, phone_number, status, updated_at, last_connected_at").eq("workspace_id", workspace.id).not("last_connected_at", "is", null)
          .returns<{ id: string; label: string; phone_number: string | null; status: string; updated_at: string; last_connected_at: string }[]>()
      : null,
    db.from("agents").select("id, name, description, agent_type, is_enabled").eq("workspace_id", workspace.id).order("team").order("agent_type", { ascending: false }).order("name")
      .returns<{ id: string; name: string; description: string; agent_type: string; is_enabled: boolean }[]>(),
  ]);
  check(accounts.error);
  check(agents.error);
  if (sessions) check(sessions.error);
  const connections: Connection[] = [
    ...(accounts.data ?? []).map((a) => ({ id: a.id, name: `Mercado Libre: ${a.nickname}`, ok: a.status === "connected", state: a.status === "connected" ? "Conectada" : "Hay que autorizarla de nuevo" })),
    ...(sessions?.data ?? []).map((s) => {
      const ok = s.status === "connected" && Date.now() - Date.parse(s.updated_at) < ALIVE_MS;
      return {
        id: s.id, ok, name: `WhatsApp${s.phone_number ? ` terminado en ${s.phone_number.slice(-4)}` : ""}`,
        state: ok ? "Conectado" : `Cerrado. Última conexión: ${dateTime(s.last_connected_at, workspace)}`,
      };
    }),
  ];
  return { connections, agents: agents.data ?? [] };
}

export function Company({ workspace, isAdmin, onSaved, onCreate }: {
  workspace: Workspace; isAdmin: boolean; onSaved: () => void; onCreate: (() => void) | null;
}) {
  const { data, error } = useLive(workspace.id, ["agents"], () => load(workspace, isAdmin));
  return (
    <>
      <div className="title">
        <h1>Empresa</h1>
        {onCreate && <button onClick={onCreate}>Nueva empresa</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {isAdmin && <Schedule workspace={workspace} />}
      {isAdmin && <BrandForm workspace={workspace} onSaved={onSaved} />}
      <section>
        <h2>Conexiones</h2>
        {data?.connections.length === 0 && <p className="soft">Todavía no hay cuentas conectadas.</p>}
        {isAdmin && <WhatsappQr workspace={workspace} />}
        <ul className="rows">
          {data?.connections.map((c) => <li key={c.id}><strong>{c.name}</strong><span className={c.ok ? "good" : "loss"}>{c.state}</span></li>)}
        </ul>
        <p className="soft">Cambios de precio desde el sistema: {workspace.qa_policy["price_changes"] === "allowed" ? "permitidos, con aprobación" : "bloqueados, solo avisos"}.</p>
      </section>
      <section>
        <h2>Equipo de agentes{data ? ` (${data.agents.length})` : ""}</h2>
        <ul className="rows">
          {data?.agents.map((a) => <li key={a.id}><strong>{a.name}{a.is_enabled ? "" : " (apagado)"}</strong><span>{a.description}</span></li>)}
        </ul>
      </section>
    </>
  );
}

/** El QR para vincular WhatsApp. Aparece solo cuando el servidor está esperando que alguien lo escanee. */
function WhatsappQr({ workspace }: { workspace: Workspace }) {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const read = async () => {
      const { data, error } = await db.from("wa_sessions").select("qr_code").eq("workspace_id", workspace.id).eq("status", "qr_pending")
        .gt("qr_expires_at", new Date().toISOString()).limit(1).maybeSingle<{ qr_code: string | null }>();
      if (error) return; // Se vuelve a leer en unos segundos.
      const next = data?.qr_code ? await QRCode.toDataURL(data.qr_code, { width: 300, margin: 2 }) : null;
      if (active) setImage(next);
    };
    const refresh = () => void read().catch(() => undefined);
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [workspace.id]);
  if (!image) return null;
  return (
    <div className="qr">
      <img src={image} width={300} height={300} alt="Código QR para vincular WhatsApp" />
      <p>En el teléfono, abrí WhatsApp, entrá a Dispositivos vinculados, tocá Vincular un dispositivo y escaneá este código. Se renueva solo.</p>
    </div>
  );
}

function BrandForm({ workspace, onSaved }: { workspace: Workspace; onSaved: () => void }) {
  const kit = workspace.brand_kit;
  const [brand, setBrand] = useState({ name: workspace.name, primary: validColor(kit.primary_color, "#1f2937"), accent: validColor(kit.accent_color, "#f59e0b") });
  const [logo, setLogo] = useState(kit.logo_url ?? null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    const ok = await run(async () => {
      const { data, error: failure } = await db.from("workspaces")
        .update({ name: brand.name.trim(), brand_kit: { ...kit, logo_url: logo, primary_color: brand.primary, accent_color: brand.accent } })
        .eq("id", workspace.id).select("id");
      check(failure);
      if (data?.length === 0) throw new Error("No se guardó: tu usuario no administra esta empresa.");
      onSaved();
    });
    setSaved(ok);
  };
  return (
    <section>
      <h2>Marca</h2>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <BrandFields value={brand} onChange={setBrand} />
        <LogoField value={logo} onChange={setLogo} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>{busy ? "Guardando..." : "Guardar marca"}</button>{saved && <span role="status">Guardado.</span>}</div>
      </form>
    </section>
  );
}
