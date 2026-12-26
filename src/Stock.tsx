/** Stock por unidad suelta: cuánto hay, para cuánto alcanza, cuánto pedir y en qué packs se vende. */
import { marginsBySku, type ChannelListing } from "@agent-hq/agents/insights";
import type { CostRow, SaleRow, Settings } from "@agent-hq/agents/sales";
import {
  buildBook, comparePacks, costMismatches, planStock, REORDER_DAYS, summarizeSales,
  type Component, type PackGroup, type ProductBook, type StockPlanRow, type StockRow,
} from "@agent-hq/agents/stock";
import { Fragment, useMemo, useState, type FormEvent } from "react";
import { check, db, readAll } from "./db.ts";
import { dateTime, money, percent } from "./format.ts";
import { useAction, useLive } from "./hooks.ts";
import type { Workspace } from "./types.ts";

const PAGE = 40;
type Filter = "late" | "empty" | "packs" | "all";
type State = "empty" | "late" | "soon" | "ok";
const STATES: Record<State, { label: string; tag: string }> = {
  empty: { label: "Agotado", tag: "loss" }, late: { label: "No llega a tiempo", tag: "loss" }, soon: { label: "Pedir pronto", tag: "medium" }, ok: { label: "Bien", tag: "ok" },
};

function stateOf(row: StockPlanRow): State {
  if (row.stock_on_hand === 0) return "empty";
  if (row.lead_time_days !== null && row.coverage_days < row.lead_time_days) return "late";
  return row.units_to_reorder > 0 ? "soon" : "ok";
}

async function load(workspace: Workspace) {
  const [settings, sales, costs, stock, components, listings] = await Promise.all([
    db.from("profit_settings").select("*").eq("workspace_id", workspace.id).maybeSingle<Omit<Settings, "workspaces">>(),
    readAll<SaleRow>("sales_summary", "account, listing_id, sku, product_name, period_start, period_end, units, revenue, net_received", "id", workspace.id),
    readAll<CostRow>("product_costs", "sku, cost, currency, vat_pct", "sku", workspace.id),
    readAll<StockRow>("stock_levels", "sku, on_hand, in_fulfillment, inbound, supply_origin, lead_time_days, source, captured_at", "sku", workspace.id),
    readAll<Component>("product_components", "sku, component_sku, quantity", "sku,component_sku", workspace.id),
    readAll<ChannelListing>("channel_listings", "listing_id, sku, revenue, net_profit", "source,listing_id", workspace.id),
  ]);
  check(settings.error);
  if (!settings.data || sales.length === 0) return null;
  const full: Settings = { ...settings.data, workspaces: workspace };
  const book = buildBook(components, costs, stock, full);
  const summaries = summarizeSales(sales, costs, stock, full, components);
  const margins = listings.length > 0 ? marginsBySku(listings) : null;
  const groups = comparePacks(summaries.map((s) => ({ ...s, net_margin_pct: margins ? (margins.get(s.sku) ?? null) : s.net_margin_pct })), book);
  return {
    book, rows: planStock(summaries, book), groups: new Map(groups.map((g) => [g.sku, g])), mismatches: new Map(costMismatches(book).map((m) => [m.piece, m])),
    levels: new Map(stock.map((s) => [s.sku, s])), days: summaries[0]!.days,
  };
}
type Data = NonNullable<Awaited<ReturnType<typeof load>>>;

export function Stock({ workspace, isAdmin, canDecide }: { workspace: Workspace; isAdmin: boolean; canDecide: boolean }) {
  const { data, error, reload } = useLive(workspace.id, [], async () => ({ value: isAdmin ? await load(workspace) : null }));
  if (!data) return error ? <p className="error">{error}</p> : <p>Cargando...</p>;
  return (
    <>
      <h1>Stock</h1>
      {error && <p className="error">{error}</p>}
      {data.value ? (
        <Pieces data={data.value} workspace={workspace} canDecide={canDecide} onDone={reload} />
      ) : (
        <p className="soft">{isAdmin ? "Todavía no hay ventas ni stock cargados en esta empresa." : "El stock y los costos los ven quienes administran la empresa."}</p>
      )}
    </>
  );
}

function Pieces({ data, workspace, canDecide, onDone }: { data: Data; workspace: Workspace; canDecide: boolean; onDone: () => void }) {
  const [filter, setFilter] = useState<Filter>("late");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const number = (value: number) => new Intl.NumberFormat(workspace.locale, { maximumFractionDigits: 1 }).format(value);
  const lists: Record<Filter, StockPlanRow[]> = useMemo(() => ({
    late: data.rows.filter((r) => ["empty", "late"].includes(stateOf(r))), empty: data.rows.filter((r) => stateOf(r) === "empty"),
    packs: data.rows.filter((r) => r.sold_as.length > 0), all: data.rows,
  }), [data.rows]);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // Al buscar se mira todo: si no, un producto que cambia de estado desaparece de la vista.
  const rows = (words.length > 0 ? data.rows : lists[filter]).filter((r) => words.every((w) => `${r.product_name ?? ""} ${r.sku} ${r.sold_as.map((s) => s.sku).join(" ")}`.toLowerCase().includes(w)));
  const last = Math.max(0, Math.ceil(rows.length / PAGE) - 1);
  const current = Math.min(page, last);
  const tabs: [Filter, string][] = [["late", "No llegan a tiempo"], ["empty", "Agotados"], ["packs", "Se venden en packs"], ["all", "Todos"]];
  return (
    <section>
      <p className="soft">
        Todo está en unidades sueltas: un pack de 6 cuenta como 6. "Pedir" cubre el plazo de entrega más {REORDER_DAYS} días de venta, según lo vendido en {data.days} días.
        Tocá un producto para ver sus packs, cargar un conteo o avisar que hay mercadería en camino.
      </p>
      <div className="tabs">
        {tabs.map(([key, label]) => <button key={key} aria-pressed={words.length === 0 && filter === key} onClick={() => { setFilter(key); setSearch(""); setPage(0); }}>{label} ({lists[key].length})</button>)}
      </div>
      <div className="filters">
        <input aria-label="Buscar" placeholder="Buscar por nombre o SKU" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Producto</th><th>Estado</th><th>Hay</th><th>Vende por día</th><th>Alcanza</th><th>Tarda</th><th>Pedir</th></tr></thead>
          <tbody>
            {rows.slice(current * PAGE, (current + 1) * PAGE).map((r) => (
              <Fragment key={r.sku}>
                <tr>
                  <td>
                    <button className="row-link" aria-expanded={open === r.sku} onClick={() => setOpen(open === r.sku ? null : r.sku)}>{r.product_name ?? r.sku}</button>
                    <span>{r.sku}{r.sold_as.length > 0 ? `, en ${r.sold_as.length} ${r.sold_as.length === 1 ? "pack" : "packs"}` : ""}</span>
                  </td>
                  <td><span className={`tag ${STATES[stateOf(r)].tag}`}>{STATES[stateOf(r)].label}</span></td>
                  <td>{number(r.stock_on_hand)}{r.stock_is_estimated && <span className="soft"> aprox.</span>}{r.stock_inbound > 0 && <span className="soft"> + {number(r.stock_inbound)} en camino</span>}</td>
                  <td>{number(r.sales_per_day)}</td>
                  <td>{number(r.coverage_days)} días</td>
                  <td>{r.lead_time_days === null ? "Sin dato" : `${r.lead_time_days} días`}</td>
                  <td><strong>{number(r.units_to_reorder)}</strong></td>
                </tr>
                {open === r.sku && (
                  <tr className="detail"><td colSpan={7}><Detail row={r} data={data} workspace={workspace} canDecide={canDecide} onDone={onDone} /></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <button disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</button>
        <span>{rows.length === 0 ? "Sin resultados" : `${current * PAGE + 1} a ${Math.min(rows.length, (current + 1) * PAGE)} de ${rows.length}`}</span>
        <button disabled={current === last} onClick={() => setPage(current + 1)}>Siguiente</button>
      </div>
    </section>
  );
}

function Detail({ row, data, workspace, canDecide, onDone }: { row: StockPlanRow; data: Data; workspace: Workspace; canDecide: boolean; onDone: () => void }) {
  const group = data.groups.get(row.sku);
  const mismatch = data.mismatches.get(row.sku);
  return (
    <div className="stock-detail">
      {group && <Packs group={group} workspace={workspace} short={row.units_to_reorder > 0} />}
      {mismatch && (
        <p className="error">
          Los costos de estos packs no coinciden: la unidad va de {money(mismatch.lowest, workspace)} a {money(mismatch.highest, workspace)}. Revisá {mismatch.packs.map((p) => `x${p.units}: ${money(p.cost, workspace)}`).join(", ")}.
        </p>
      )}
      <p className="soft">Costo por unidad: {row.supplier_cost_per_unit === null ? "sin cargar" : money(row.supplier_cost_per_unit, workspace)}. Pedir {new Intl.NumberFormat(workspace.locale).format(row.units_to_reorder)} unidades costaría {row.supplier_cost_per_unit === null ? "-" : money(row.supplier_cost_per_unit * row.units_to_reorder, workspace)} más impuestos.</p>
      {canDecide && <Count key={`${row.sku}:${data.levels.get(row.sku)?.captured_at ?? ""}`} row={row} level={data.levels.get(row.sku)} workspace={workspace} onDone={onDone} />}
      {row.sold_as.filter((s) => s.sku !== row.sku).length > 0 && <Recipes row={row} book={data.book} workspace={workspace} onDone={onDone} />}
      {row.sold_as.length === 0 && <NewRecipe sku={row.sku} workspace={workspace} onDone={onDone} />}
    </div>
  );
}

function Packs({ group, workspace, short }: { group: PackGroup; workspace: Workspace; short: boolean }) {
  const number = (value: number) => new Intl.NumberFormat(workspace.locale).format(value);
  const best = group.packs.find((p) => p.sku === group.best_per_piece);
  const most = group.packs.find((p) => p.sku === group.most_sold)!;
  return (
    <div>
      <h3>Qué pack conviene</h3>
      <ul className="bars">
        {group.packs.map((p) => (
          <li key={p.sku}>
            <div>
              <strong>x{p.units_each}</strong>
              <span>
                {number(p.packs_sold)} packs, {number(p.pieces_sold)} unidades ({percent(p.share_of_pieces_pct, workspace)}). Por unidad: vende a {money(p.price_per_piece, workspace)}
                {p.profit_per_piece === null ? "" : ` y deja ${money(p.profit_per_piece, workspace)}`}
              </span>
            </div>
            <i style={{ width: `${Math.max(1, p.share_of_pieces_pct)}%` }} />
          </li>
        ))}
      </ul>
      {best && (
        <p className="advice">
          {best.sku === most.sku
            ? <>El <strong>x{best.units_each}</strong> es el que más se vende y el que más deja por unidad.</>
            : <>El <strong>x{most.units_each}</strong> es el que más unidades mueve, pero el <strong>x{best.units_each}</strong> deja más por unidad{short ? ". Si no alcanza para todos, destinale unidades a ese" : ""}.</>}
        </p>
      )}
    </div>
  );
}

const digits = (value: string) => (value.trim() === "" ? null : Number(value));

function Count({ row, level, workspace, onDone }: { row: StockPlanRow; level: StockRow | undefined; workspace: Workspace; onDone: () => void }) {
  const manual = level?.source === "manual";
  const [count, setCount] = useState(manual && level.on_hand !== null ? String(level.on_hand) : "");
  const [inbound, setInbound] = useState(level?.inbound ? String(level.inbound) : "");
  const [lead, setLead] = useState(row.lead_time_days === null ? "" : String(row.lead_time_days));
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { error: failure } = await db.rpc("set_stock", { p_workspace: workspace.id, p_sku: row.sku, p_on_hand: digits(count), p_inbound: digits(inbound), p_lead_time: digits(lead) });
      check(failure);
      onDone();
    });
  };
  return (
    <form className="inline-form" onSubmit={submit}>
      <label>Unidades contadas<input type="number" inputMode="numeric" min={0} step={1} placeholder={row.stock_is_estimated ? `aprox. ${row.stock_on_hand}` : String(row.stock_on_hand)} value={count} onChange={(e) => setCount(e.target.value)} /></label>
      <label>En camino<input type="number" inputMode="numeric" min={0} step={1} placeholder="0" value={inbound} onChange={(e) => setInbound(e.target.value)} /></label>
      <label>Días que tarda<input type="number" inputMode="numeric" min={0} max={720} step={1} value={lead} onChange={(e) => setLead(e.target.value)} /></label>
      <button className="primary" disabled={busy}>{busy ? "Guardando..." : "Guardar"}</button>
      {manual && level.on_hand !== null && <span className="soft">Contado el {dateTime(level.captured_at, workspace)}. No descuenta solo lo vendido después.</span>}
      {error && <span className="error" role="alert">{error}</span>}
    </form>
  );
}

async function saveRecipe(workspace: Workspace, sku: string, components: { sku: string; quantity: number }[]) {
  const { error } = await db.rpc("set_product_components", { p_workspace: workspace.id, p_sku: sku, p_components: components });
  check(error);
}

/** "VASO x 6 + JARRA x 1" -> piezas. */
function parseRecipe(text: string): { sku: string; quantity: number }[] {
  return text.split("+").map((part) => {
    const match = /^\s*(.+?)\s+x\s*(\d+)\s*$/i.exec(part);
    if (!match) throw new Error('Escribilo así: CODIGO x 6. Para un kit: CODIGO x 6 + OTRO x 1');
    return { sku: match[1]!, quantity: Number(match[2]) };
  });
}

function Recipes({ row, book, workspace, onDone }: { row: StockPlanRow; book: ProductBook; workspace: Workspace; onDone: () => void }) {
  const packs = [...book.recipes.values()].filter((parts) => parts.some((c) => c.component_sku === row.sku && c.sku !== row.sku)).sort((a, b) => a[0]!.quantity - b[0]!.quantity);
  return (
    <details>
      <summary>Qué lleva cada pack ({packs.length})</summary>
      <ul className="rows">
        {packs.map((parts) => <Recipe key={parts[0]!.sku} sku={parts[0]!.sku} parts={parts} workspace={workspace} onDone={onDone} />)}
      </ul>
    </details>
  );
}

function Recipe({ sku, parts, workspace, onDone }: { sku: string; parts: Component[]; workspace: Workspace; onDone: () => void }) {
  const [text, setText] = useState(parts.map((c) => `${c.component_sku} x ${c.quantity}`).join(" + "));
  const { busy, error, run } = useAction();
  const save = (components: () => { sku: string; quantity: number }[]) => run(async () => {
    await saveRecipe(workspace, sku, components());
    onDone();
  });
  return (
    <li>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void save(() => parseRecipe(text)); }}>
        <label className="wide-field">{sku} lleva<input value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button disabled={busy}>Guardar</button>
        <button type="button" disabled={busy} onClick={() => void save(() => [{ sku, quantity: 1 }])}>No es un pack</button>
      </form>
      {error && <span className="error" role="alert">{error}</span>}
    </li>
  );
}

function NewRecipe({ sku, workspace, onDone }: { sku: string; workspace: Workspace; onDone: () => void }) {
  const [text, setText] = useState("");
  const { busy, error, run } = useAction();
  return (
    <details>
      <summary>Es un pack o un kit de otros productos</summary>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await saveRecipe(workspace, sku, parseRecipe(text)); onDone(); }); }}>
        <label className="wide-field">{sku} lleva<input required placeholder="CODIGO x 6 + OTRO x 1" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button disabled={busy}>Guardar</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  );
}
