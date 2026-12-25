import { useState, type FormEvent } from "react";
import { check, db } from "./db.ts";
import { useAction, useLive } from "./hooks.ts";
import type { Asset, Workspace } from "./types.ts";

const NETWORKS = { instagram: "Instagram", tiktok: "TikTok" } as const;
const STEPS = ["Guion", "Video", "Publicación"] as const;

interface PendingRequest {
  action_type: string;
  qa_status: "pending" | "passed" | "blocked";
  status: string;
  qa_report: { checks: { result: string; detail: string }[] } | null;
  payload: { content_asset_id?: string };
}

async function load(workspace: Workspace) {
  const [assets, requests] = await Promise.all([
    db.from("content_assets").select("id, title, script, caption, platforms, status, media_url, external_posts, error_message, is_mock")
      .eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(200).returns<Asset[]>(),
    db.from("approvals").select("action_type, qa_status, status, qa_report, payload").eq("workspace_id", workspace.id)
      .in("action_type", ["avatar_render", "social_publish"]).order("created_at", { ascending: false }).limit(300).returns<PendingRequest[]>(),
  ]);
  check(assets.error);
  check(requests.error);
  const latest = new Map<string, PendingRequest>();
  for (const r of requests.data ?? []) {
    const id = r.payload.content_asset_id;
    if (id && !latest.has(id)) latest.set(id, r);
  }
  return { assets: assets.data ?? [], latest };
}

const stepOf = (asset: Asset) => (asset.status === "published" ? 3 : asset.media_url ? 2 : asset.script?.trim() ? 1 : 0);

function describe(asset: Asset, request: PendingRequest | undefined): string {
  if (asset.status === "rendering") return "El video está en producción.";
  if (asset.status === "publishing" || asset.status === "scheduled") return "La publicación está en curso.";
  if (asset.status === "published") return "Publicado.";
  if (request?.status === "pending") {
    if (request.qa_status === "blocked") return `Frenado por QA: ${request.qa_report?.checks.filter((c) => c.result === "block").map((c) => c.detail).join(" ") ?? ""}`;
    return request.qa_status === "passed" ? "Espera una decisión en Control." : "QA lo está revisando.";
  }
  if (request?.status === "rejected") return "El último pedido fue rechazado.";
  if (asset.status === "failed") return `Falló: ${asset.error_message ?? "sin detalle"}`;
  return ["Falta el guion.", "Listo para producir el video.", "Listo para publicar."][stepOf(asset)] ?? "";
}

export function Studio({ workspace, canEdit }: { workspace: Workspace; canEdit: boolean }) {
  const { data, error, reload } = useLive(workspace.id, ["content_assets", "approvals"], () => load(workspace));
  const [title, setTitle] = useState("");
  const create = useAction();
  if (!data) return error ? <p className="error">{error}</p> : <p>Cargando...</p>;

  const add = (event: FormEvent) => {
    event.preventDefault();
    void create.run(async () => {
      const { error: failure } = await db.from("content_assets").insert({ workspace_id: workspace.id, title: title.trim() });
      check(failure);
      setTitle("");
      reload();
    });
  };

  return (
    <>
      <h1>Estudio de contenido</h1>
      <p className="soft">Cada pieza va del guion al video y a las redes. Producir y publicar siempre pasa por QA y por tu aprobación.</p>
      {error && <p className="error">{error}</p>}
      {canEdit && (
        <form className="filters" onSubmit={add}>
          <input aria-label="Título de la pieza" placeholder="Título de una pieza nueva" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="primary" disabled={create.busy || title.trim() === ""}>Crear</button>
        </form>
      )}
      {create.error && <p className="error" role="alert">{create.error}</p>}
      {data.assets.length === 0 && <p className="soft">Todavía no hay piezas.</p>}
      <div className="cards">
        {data.assets.map((a) => <Piece key={a.id} asset={a} request={data.latest.get(a.id)} canEdit={canEdit} onDone={reload} />)}
      </div>
    </>
  );
}

function Piece({ asset, request, canEdit, onDone }: { asset: Asset; request: PendingRequest | undefined; canEdit: boolean; onDone: () => void }) {
  const [draft, setDraft] = useState<{ script: string; caption: string; platforms: string[] } | null>(null);
  const { busy, error, run } = useAction();
  const step = stepOf(asset);
  const working = ["rendering", "publishing", "scheduled"].includes(asset.status);
  const waiting = request?.status === "pending" && request.qa_status !== "blocked";
  const editable = canEdit && !working && !waiting && asset.status !== "published";

  const save = () =>
    run(async () => {
      if (!draft) return;
      const { data, error: failure } = await db.from("content_assets")
        .update({ script: draft.script.trim() || null, caption: draft.caption.trim() || null, platforms: draft.platforms })
        .eq("id", asset.id).select("id");
      check(failure);
      if (data?.length === 0) throw new Error("No se guardó: tu usuario no puede editar esta pieza.");
      setDraft(null);
      onDone();
    });
  const ask = (action: "avatar_render" | "social_publish") =>
    run(async () => {
      check((await db.rpc("request_content_action", { p_asset: asset.id, p_action: action })).error);
      onDone();
    });

  return (
    <article className="card">
      <ol className="steps">{STEPS.map((name, i) => <li key={name} className={i < step ? "done" : i === step ? "now" : ""}>{name}</li>)}</ol>
      <h3>{asset.title}</h3>
      <p className="soft">{describe(asset, request)}{asset.is_mock ? " (simulado)" : ""}</p>
      {draft ? (
        <div className="form">
          <label>Guion<textarea rows={7} disabled={asset.media_url !== null} value={draft.script} onChange={(e) => setDraft({ ...draft, script: e.target.value })} /></label>
          <label>Texto de la publicación<textarea rows={3} maxLength={2200} value={draft.caption} onChange={(e) => setDraft({ ...draft, caption: e.target.value })} /></label>
          <fieldset>
            <legend>Redes</legend>
            {Object.entries(NETWORKS).map(([id, name]) => (
              <label key={id} className="option">
                <input type="checkbox" checked={draft.platforms.includes(id)}
                  onChange={(e) => setDraft({ ...draft, platforms: e.target.checked ? [...draft.platforms, id] : draft.platforms.filter((p) => p !== id) })} />
                {name}
              </label>
            ))}
          </fieldset>
        </div>
      ) : (
        <>
          {asset.script && <p className="script">{asset.script}</p>}
          {asset.media_url && <p><a href={asset.media_url} target="_blank" rel="noreferrer">Ver el video</a></p>}
          {Object.entries(asset.external_posts ?? {}).map(([id, post]) =>
            post.url ? <p key={id}><a href={post.url} target="_blank" rel="noreferrer">Ver en {NETWORKS[id as keyof typeof NETWORKS] ?? id}</a></p> : null)}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {editable && (
        <div className="actions">
          {draft ? (
            <>
              <button className="primary" disabled={busy} onClick={() => void save()}>{busy ? "Guardando..." : "Guardar"}</button>
              <button disabled={busy} onClick={() => setDraft(null)}>Cancelar</button>
            </>
          ) : (
            <>
              {step === 1 && <button className="primary" disabled={busy} onClick={() => void ask("avatar_render")}>Pedir el video</button>}
              {step === 2 && <button className="primary" disabled={busy || !asset.caption || asset.platforms.length === 0} onClick={() => void ask("social_publish")}>Pedir publicación</button>}
              <button disabled={busy} onClick={() => setDraft({ script: asset.script ?? "", caption: asset.caption ?? "", platforms: asset.platforms })}>Editar</button>
            </>
          )}
        </div>
      )}
      {editable && !draft && step === 2 && (!asset.caption || asset.platforms.length === 0) && <p className="soft">Para publicar, editá la pieza: falta el texto o elegir una red.</p>}
    </article>
  );
}
