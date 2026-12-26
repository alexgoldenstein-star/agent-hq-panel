import { evaluateSales, type CostRow, type Evaluation, type SaleItem, type SaleRow, type Settings } from "@agent-hq/agents/sales";
import { useMemo, useState } from "react";
import { Channel } from "./Channel.tsx";
import { check, db, readAll } from "./db.ts";
import { day, money, percent } from "./format.ts";
import { useAction, useLive } from "./hooks.ts";
import type { Workspace } from "./types.ts";

const STATUS = { loss: "A pérdida", low_margin: "Margen bajo", missing_cost: "Falta costo", ok: "Bien" } as const;
const ORDER: Record<SaleItem["status"], number> = { loss: 0, missing_cost: 1, low_margin: 2, ok: 3 };
const PAGE = 50;

interface OpenAlert {
  id: string;
  kind: "loss" | "low_margin" | "missing_cost";
  account: string;
  title: string;
  detail: string;
}

async function load(workspace: Workspace, isAdmin: boolean) {
  const alertsQuery = db.from("alerts").select("id, kind, account, title, detail").eq("workspace_id", workspace.id).eq("status", "open")
    .order("kind", { ascending: true }).order("title").limit(1000).returns<OpenAlert[]>();
  if (!isAdmin) {
    const alerts = await alertsQuery;
    check(alerts.error);
    return { alerts: alerts.data ?? [], result: null, settings: null };
  }
  const [alerts, settings, sales, costs] = await Promise.all([
    alertsQuery,
    db.from("profit_settings").select("*").eq("workspace_id", workspace.id).maybeSingle<Omit<Settings, "workspaces">>(),
    readAll<SaleRow>("sales_summary", "account, listing_id, sku, product_name, period_start, period_end, units, revenue, net_received", "id", workspace.id),
    readAll<CostRow>("product_costs", "sku, cost, currency, vat_pct", "sku", workspace.id),
  ]);
  check(alerts.error);
  check(settings.error);
  const full = settings.data ? { ...settings.data, workspaces: workspace } : null;
  return { alerts: alerts.data ?? [], result: full ? evaluateSales(sales, costs, full) : null, settings: full };
}

export function Profit({ workspace, isAdmin, canDecide }: { workspace: Workspace; isAdmin: boolean; canDecide: boolean }) {
  const { data, error, reload } = useLive(workspace.id, ["alerts"], () => load(workspace, isAdmin));
  if (!data) return error ? <p className="error">{error}</p> : <p>Cargando...</p>;
  return (
    <>
      <h1>Ganancias</h1>
      {isAdmin && <Channel workspace={workspace} />}
      {error && <p className="error">{error}</p>}
      {data.result && data.settings ? (
        <Accounts result={data.result} settings={data.settings} workspace={workspace} />
      ) : (
        <p className="soft">{isAdmin ? "Todavía no hay ventas cargadas en esta empresa." : "El detalle de ganancias lo ven quienes administran la empresa."}</p>
      )}
      <Alerts alerts={data.alerts} canDecide={canDecide} onDone={reload} />
      {data.result && <Products items={data.result.items} workspace={workspace} />}
    </>
  );
}

function Accounts({ result, settings, workspace }: { result: Evaluation; settings: Settings; workspace: Workspace }) {
  const total = result.accounts.reduce((t, a) => ({ revenue: t.revenue + a.revenue, units: t.units + a.units, profit: t.profit + a.profit, cost: t.cost + a.cost }), { revenue: 0, units: 0, profit: 0, cost: 0 });
  const best = Math.max(...result.accounts.map((a) => a.profit), 1);
  return (
    <section>
      <h2>Según las ventas y costos cargados</h2>
      <p className="soft">
        Ventas del {day(result.periodStart)} al {day(result.periodEnd)}. Sin descontar publicidad ni devoluciones
        {settings.delivery_zones.length > 0 ? ", y falta la cadetería propia" : ""}.
      </p>
      <div className="figures">
        <div className="figure main"><b>{money(total.profit, workspace)}</b><span>Ganancia</span></div>
        <div className="figure"><b>{money(total.revenue, workspace)}</b><span>Vendido</span></div>
        <div className="figure"><b>{total.cost > 0 ? percent((total.profit / total.cost) * 100, workspace) : "-"}</b><span>Ganancia sobre el costo</span></div>
        <div className="figure"><b>{new Intl.NumberFormat(workspace.locale).format(total.units)}</b><span>Unidades</span></div>
      </div>
      <h2>Por cuenta</h2>
      <ul className="bars">
        {result.accounts.map((a) => (
          <li key={a.account}>
            <div><strong>{a.account}</strong><span>{money(a.profit, workspace)} de {money(a.revenue, workspace)} vendidos</span></div>
            <i style={{ width: `${Math.max(0, (a.profit / best) * 100)}%` }} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Alerts({ alerts, canDecide, onDone }: { alerts: OpenAlert[]; canDecide: boolean; onDone: () => void }) {
  const [kind, setKind] = useState<OpenAlert["kind"]>("loss");
  const { busy, error, run } = useAction();
  const shown = alerts.filter((a) => a.kind === kind);
  const dismiss = (id: string) =>
    run(async () => {
      const { error: failure } = await db.from("alerts").update({ status: "dismissed" }).eq("id", id).eq("status", "open");
      check(failure);
      onDone();
    });
  return (
    <section>
      <h2>Avisos</h2>
      <div className="tabs">
        {(["loss", "low_margin", "missing_cost"] as const).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{STATUS[k]} ({alerts.filter((a) => a.kind === k).length})</button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {shown.length === 0 && <p className="soft">No hay avisos de este tipo.</p>}
      <ul className="rows alerts">
        {shown.map((a) => (
          <li key={a.id}>
            <div><strong>{a.title}</strong><span>{a.account}. {a.detail}</span></div>
            {canDecide && <button disabled={busy} onClick={() => void dismiss(a.id)}>Descartar</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

type SortKey = "status" | "title" | "units" | "price" | "cost" | "profit" | "marginPct" | "total";
const HEADERS: [SortKey, string][] = [
  ["title", "Producto"], ["status", "Estado"], ["profit", "Ganancia por unidad"], ["marginPct", "Sobre el costo"],
  ["price", "Precio promedio"], ["cost", "Costo"], ["units", "Unidades"], ["total", "Ganancia total"],
];

function sortValue(item: SaleItem, key: SortKey): string | number {
  if (key === "title") return item.title.toLowerCase();
  if (key === "status") return ORDER[item.status];
  if (key === "total") return item.profit === null ? -Infinity : item.profit * item.units;
  return item[key] ?? -Infinity;
}

function Products({ items, workspace }: { items: SaleItem[]; workspace: Workspace }) {
  const [search, setSearch] = useState("");
  const [account, setAccount] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "total", down: true });
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return items
      .filter((i) => (account === "" || i.account === account) && words.every((w) => `${i.title} ${i.sku ?? ""}`.toLowerCase().includes(w)))
      .sort((a, b) => {
        const [x, y] = [sortValue(a, sort.key), sortValue(b, sort.key)];
        return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
      });
  }, [items, search, account, sort]);
  const last = Math.max(0, Math.ceil(rows.length / PAGE) - 1);
  const current = Math.min(page, last);
  const amount = (value: number | null) => (value === null ? "-" : money(value, workspace));
  return (
    <section>
      <h2>Productos</h2>
      <div className="filters">
        <input aria-label="Buscar" placeholder="Buscar por nombre o SKU" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
        <select aria-label="Cuenta" value={account} onChange={(e) => { setAccount(e.target.value); setPage(0); }}>
          <option value="">Todas las cuentas</option>
          {[...new Set(items.map((i) => i.account))].sort().map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {HEADERS.map(([key, label]) => (
                <th key={key} aria-sort={sort.key === key ? (sort.down ? "descending" : "ascending") : undefined}>
                  <button onClick={() => { setSort({ key, down: sort.key === key ? !sort.down : key !== "title" && key !== "status" }); setPage(0); }}>
                    {label}{sort.key === key ? (sort.down ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(current * PAGE, (current + 1) * PAGE).map((i) => (
              <tr key={`${i.account}:${i.listing}`}>
                <td><strong>{i.title}</strong><span>{i.account}{i.sku ? `, ${i.sku}` : ""}</span></td>
                <td><span className={`tag ${i.status}`}>{STATUS[i.status]}</span></td>
                <td className={(i.profit ?? 0) < 0 ? "loss" : ""}>{amount(i.profit)}</td>
                <td>{i.marginPct === null ? "-" : percent(i.marginPct, workspace)}</td>
                <td>{amount(i.price)}</td>
                <td>{amount(i.cost)}</td>
                <td>{i.units}</td>
                <td className={(i.profit ?? 0) < 0 ? "loss" : ""}>{amount(i.profit === null ? null : i.profit * i.units)}</td>
              </tr>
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
