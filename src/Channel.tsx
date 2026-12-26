/** Lo que informa la herramienta de análisis conectada: ganancia real, rivales y errores de carga. Solo muestra. */
import {
  profitReport, rivalReport, trafficReport, type ChannelListing, type ChannelRival, type ChannelTotals, type RivalView,
} from "@agent-hq/agents/insights";
import { useState } from "react";
import { check, db, readAll } from "./db.ts";
import { dateTime, day, money, percent } from "./format.ts";
import { useLive } from "./hooks.ts";
import type { Workspace } from "./types.ts";

interface Source {
  provider: string;
  mode: "automatic" | "copy" | "mock";
  period_start: string;
  period_end: string;
  totals: ChannelTotals;
  last_sync_at: string;
  last_error: string | null;
}

const MODES = { automatic: "Se actualiza sola", copy: "Copia cargada a mano: no se actualiza sola", mock: "Datos inventados, solo para probar" } as const;
const SITUATION: Record<RivalView["situation"], { label: string; tag: string }> = {
  alcanza_para_igualar: { label: "Podés igualarlo", tag: "ok" },
  quedaria_bajo_el_minimo: { label: "Bajo tu mínimo", tag: "medium" },
  igualarlo_da_perdida: { label: "Igualarlo da pérdida", tag: "loss" },
  no_es_por_precio: { label: "No es por precio", tag: "" },
  sin_costo: { label: "Falta el costo", tag: "medium" },
};
const LISTING = "listing_id, account, sku, title, status, currency, price, unit_cost, profit_now, margin_now_pct, variable_cost_pct, vat_pct, shipping_cost, financing_cost, sales_count, revenue, net_profit, ad_cost, visits";
const RIVAL = "listing_id, rival_listing_id, account, sku, title, verdict, currency, own_price, own_position, rival_seller, rival_title, rival_price, rival_position, rival_free_shipping, rival_fulfillment, checked_at";
const SHOWN = 15;

async function load(workspace: Workspace) {
  const { data: source, error } = await db.from("data_sources").select("provider, mode, period_start, period_end, totals, last_sync_at, last_error")
    .eq("workspace_id", workspace.id).not("last_sync_at", "is", null).order("last_sync_at", { ascending: false }).limit(1).maybeSingle<Source>();
  check(error);
  if (!source) return { source: null };
  const [listings, rivals, costs, rules] = await Promise.all([
    readAll<ChannelListing>("channel_listings", LISTING, "listing_id", workspace.id),
    readAll<ChannelRival>("channel_rivals", RIVAL, "listing_id,rival_listing_id", workspace.id),
    readAll<{ sku: string; vat_pct: number | null }>("product_costs", "sku, vat_pct", "sku", workspace.id),
    db.from("profit_settings").select("min_margin_pct, default_vat_pct").eq("workspace_id", workspace.id).maybeSingle<{ min_margin_pct: number; default_vat_pct: number }>(),
  ]);
  check(rules.error);
  return {
    source,
    minMargin: rules.data?.min_margin_pct ?? 0,
    profit: profitReport(listings, new Map(costs.map((c) => [c.sku, c.vat_pct])), rules.data?.default_vat_pct ?? 0),
    rivals: rivalReport(rivals, listings, rules.data?.min_margin_pct ?? 0),
    traffic: trafficReport(listings),
  };
}

type View = "rivals" | "loss" | "fix" | "traffic";

export function Channel({ workspace }: { workspace: Workspace }) {
  const { data, error } = useLive(workspace.id, [], () => load(workspace));
  const [view, setView] = useState<View>("rivals");
  const [all, setAll] = useState(false);
  if (error && !data) return <p className="error">{error}</p>;
  if (!data?.source) return null;
  const { source, profit, rivals, traffic, minMargin } = data;
  const amount = (value: number | null) => (value === null ? "-" : money(value, workspace));
  const fixes = profit.vat_differences.length + profit.without_cost.length;
  const tabs: [View, string][] = [
    ["rivals", `Te ganan el catálogo (${rivals.length})`], ["loss", `A pérdida hoy (${profit.listed_at_loss.length})`],
    ["fix", `Para corregir (${fixes})`], ["traffic", `Se miran y no se venden (${traffic.seen_not_bought.length})`],
  ];
  const cut = <T,>(rows: T[]) => (all ? rows : rows.slice(0, SHOWN));
  const count = { rivals: rivals.length, loss: profit.listed_at_loss.length, fix: Math.max(profit.vat_differences.length, profit.without_cost.length), traffic: traffic.seen_not_bought.length }[view];
  return (
    <section>
      <h2>Mercado Libre según {source.provider[0]!.toUpperCase() + source.provider.slice(1)}</h2>
      <p className="soft">Ventas del {day(source.period_start)} al {day(source.period_end)}. Leído el {dateTime(source.last_sync_at, workspace)}. {MODES[source.mode]}.</p>
      {source.last_error && <p className="error">No se pudo actualizar: {source.last_error}</p>}
      <div className="figures">
        <div className="figure main"><b>{money(source.totals.net_profit, workspace)}</b><span>Ganancia después de costos de venta</span></div>
        <div className="figure"><b>{money(source.totals.revenue, workspace)}</b><span>Vendido</span></div>
        <div className="figure"><b>{source.totals.margin_on_cost_pct === null ? "-" : percent(source.totals.margin_on_cost_pct, workspace)}</b><span>Ganancia sobre el costo</span></div>
        <div className="figure"><b>{new Intl.NumberFormat(workspace.locale).format(source.totals.sales)}</b><span>Ventas</span></div>
      </div>
      <div className="tabs">
        {tabs.map(([key, label]) => <button key={key} aria-pressed={view === key} onClick={() => { setView(key); setAll(false); }}>{label}</button>)}
      </div>
      {view === "rivals" && (
        <>
          <p className="soft">Mismo producto exacto, contra el rival más barato. La ganancia al precio del rival es aproximada. Tu mínimo es {percent(minMargin, workspace)} sobre el costo.</p>
          <div className="scroll">
            <table>
              <thead><tr><th>Producto</th><th>Situación</th><th>Tu precio</th><th>Rival</th><th>Diferencia</th><th>Ganás hoy</th><th>A su precio</th></tr></thead>
              <tbody>
                {cut(rivals).map((r) => (
                  <tr key={r.sku}>
                    <td><strong>{r.title}</strong><span>{r.sku}, {r.listings_losing} {r.listings_losing === 1 ? "publicación" : "publicaciones"}. Vendió {amount(r.revenue)}</span></td>
                    <td><span className={`tag ${r.check_equivalence ? "medium" : SITUATION[r.situation].tag}`}>{r.check_equivalence ? "Revisar: precio o producto" : SITUATION[r.situation].label}</span></td>
                    <td>{amount(r.own_price)}</td>
                    <td><strong>{amount(r.rival_price)}</strong><span>{r.rival_seller}{r.rival_fulfillment ? ", con Full" : ""}</span></td>
                    <td>{percent(r.rival_vs_own_pct, workspace)}</td>
                    <td className={(r.profit_now ?? 0) < 0 ? "loss" : ""}>{amount(r.profit_now)}</td>
                    <td className={(r.profit_at_rival_price ?? 0) < 0 ? "loss" : ""}>{amount(r.profit_at_rival_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {view === "loss" && (
        <ul className="rows">
          {cut(profit.listed_at_loss).map((p) => (
            <li key={p.sku}>
              <strong>{p.title}</strong>
              <span>{p.sku}, {p.listings} publicaciones. Perdería hasta {amount(p.worst_loss_per_sale)} por venta: precio {amount(p.price)}, costo {amount(p.unit_cost)}, envío {amount(p.shipping_cost)}{p.financing_cost > 0 ? `, cuotas ${amount(p.financing_cost)}` : ""}.</span>
              <span className={p.net_profit_in_period < 0 ? "loss" : ""}>En el período: {p.sales} ventas, resultado {amount(p.net_profit_in_period)}.</span>
              {p.vat_differs && <span className="loss">Ojo: el IVA cargado es distinto al tuyo. La pérdida puede ser falsa.</span>}
            </li>
          ))}
        </ul>
      )}
      {view === "fix" && (
        <ul className="rows">
          {cut(profit.vat_differences).map((v) => (
            <li key={`iva-${v.sku}`}><strong>{v.title}</strong><span>{v.sku}, {v.listings} publicaciones. IVA {percent(v.vat_in_tool, workspace)} allá y {percent(v.vat_in_company, workspace)} en tus costos.</span></li>
          ))}
          {cut(profit.without_cost).map((p) => (
            <li key={`costo-${p.sku}`}><strong>{p.title}</strong><span>{p.sku}, {p.listings} {p.listings === 1 ? "publicación" : "publicaciones"} sin costo cargado.</span></li>
          ))}
        </ul>
      )}
      {view === "traffic" && (
        <ul className="rows">
          {cut(traffic.seen_not_bought).map((t) => (
            <li key={t.sku}><strong>{t.title}</strong><span>{t.sku}. {new Intl.NumberFormat(workspace.locale).format(t.visits)} visitas y {t.sales} ventas: {percent(t.conversion_pct, workspace)}. El promedio de la empresa es {percent(traffic.average_conversion_pct ?? 0, workspace)}.</span></li>
          ))}
        </ul>
      )}
      {count === 0 && <p className="soft">No hay nada en esta lista.</p>}
      {count > SHOWN && <button onClick={() => setAll(!all)}>{all ? "Ver menos" : "Ver todos"}</button>}
    </section>
  );
}
