import { useState } from "react";
import { check, db } from "./db.ts";
import { dateTime } from "./format.ts";
import { useAction } from "./hooks.ts";
import type { Approval, Workspace } from "./types.ts";

const ACTIONS: Record<string, string> = {
  price_change: "Cambiar un precio",
  listing_pause: "Pausar una publicación",
  purchase_order: "Hacer una compra",
  whatsapp_send: "Enviar un WhatsApp",
  avatar_render: "Producir un video (tiene costo)",
  social_publish: "Publicar en redes",
};
const RISKS = { low: "Riesgo bajo", medium: "Riesgo medio", high: "Riesgo alto" } as const;
const FIELDS: Record<string, string> = {
  sku: "Producto", channel: "Canal", currency: "Moneda", current_price: "Precio actual", new_price: "Precio nuevo", reason: "Motivo",
  supplier: "Proveedor", supply_origin: "Origen", items: "Productos", chat_id: "Para", body: "Mensaje", script: "Guion", caption: "Texto",
  media_url: "Video", platforms: "Redes",
};

function Value({ value }: { value: unknown }) {
  if (value === null || value === "") return <>Sin definir</>;
  if (typeof value === "string" && /^https:\/\//.test(value)) return <a href={value} target="_blank" rel="noreferrer">Abrir</a>;
  if (Array.isArray(value)) {
    return <>{value.map((v) => (typeof v === "object" ? Object.entries(v as object).map(([k, x]) => `${{ sku: "", quantity: "cantidad ", unit_cost: "costo " }[k] ?? `${k} `}${String(x)}`).join(", ") : String(v))).join("; ")}</>;
  }
  return <>{typeof value === "object" ? JSON.stringify(value) : String(value)}</>;
}

export function ApprovalCard({ approval, workspace, canDecide, onDone }: {
  approval: Approval; workspace: Workspace; canDecide: boolean; onDone: () => void;
}) {
  const [step, setStep] = useState<"idle" | "approve" | "reject">("idle");
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const checks = approval.qa_report?.checks ?? [];
  const warnings = checks.filter((c) => c.result === "warn");

  const decide = (status: "approved" | "rejected") =>
    run(async () => {
      const { data, error: failure } = await db
        .from("approvals")
        .update({ status, ...(note.trim() ? { decision_note: note.trim() } : {}) })
        .eq("id", approval.id)
        .eq("status", "pending")
        .select("id");
      check(failure);
      if (data?.length === 0) throw new Error("Ya la resolvió otra persona.");
      onDone();
    });

  return (
    <article className="card approval">
      <div className="tags">
        <span className={`tag ${approval.risk_level}`}>{RISKS[approval.risk_level]}</span>
        <span className={`tag ${warnings.length > 0 ? "medium" : "ok"}`}>{warnings.length > 0 ? `QA: ${warnings.length} aviso(s)` : "QA aprobado"}</span>
      </div>
      <h3>{approval.title}</h3>
      <p className="soft">{ACTIONS[approval.action_type] ?? approval.action_type}. Propuesto por {approval.agents?.name ?? "una persona del equipo"}, {dateTime(approval.created_at, workspace)}.</p>
      {approval.summary && <p>{approval.summary}</p>}
      <dl>
        {Object.entries(approval.payload).filter(([key]) => key !== "content_asset_id").map(([key, value]) => (
          <div key={key}><dt>{FIELDS[key] ?? key}</dt><dd><Value value={value} /></dd></div>
        ))}
      </dl>
      {(approval.evidence.length > 0 || checks.length > 0) && (
        <details open={warnings.length > 0}>
          <summary>Evidencia y control de QA</summary>
          <ul>
            {approval.evidence.map((e, i) => <li key={`e${i}`}><strong>{e.label}:</strong> {e.detail}</li>)}
            {checks.map((c, i) => <li key={`c${i}`} className={c.result}>{c.result === "warn" ? "Aviso: " : ""}{c.detail}</li>)}
          </ul>
        </details>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {canDecide && step === "idle" && (
        <div className="actions">
          <button className="primary" onClick={() => setStep("approve")}>Aprobar</button>
          <button onClick={() => setStep("reject")}>Rechazar</button>
        </div>
      )}
      {step === "approve" && (
        <div className="actions">
          <span>Se va a ejecutar tal como se muestra.</span>
          <button className="primary" disabled={busy} onClick={() => void decide("approved")}>{busy ? "Guardando..." : "Sí, aprobar"}</button>
          <button disabled={busy} onClick={() => setStep("idle")}>Volver</button>
        </div>
      )}
      {step === "reject" && (
        <div className="actions">
          <input aria-label="Motivo" placeholder="Motivo (opcional)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="danger" disabled={busy} onClick={() => void decide("rejected")}>{busy ? "Guardando..." : "Rechazar"}</button>
          <button disabled={busy} onClick={() => { setNote(""); setStep("idle"); }}>Volver</button>
        </div>
      )}
    </article>
  );
}
