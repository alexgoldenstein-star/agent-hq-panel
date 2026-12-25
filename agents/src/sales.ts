/**
 * VENTAS: ganancia de cada publicación y de cada cuenta.
 * Lo usan los avisos y el panel, así los dos muestran siempre lo mismo.
 * No lee ni escribe nada: solo calcula.
 */
import { toHomeCurrency, unitProfit, type ProfitRules } from "./profit.ts";

export type AlertKind = "loss" | "low_margin" | "missing_cost";

export interface SaleRow {
  account: string;
  listing_id: string;
  sku: string | null;
  product_name: string;
  period_start: string;
  period_end: string;
  units: number;
  revenue: number;
  net_received: number;
}

export interface CostRow {
  sku: string;
  cost: number;
  currency: string;
  vat_pct: number | null;
}

export interface Settings extends ProfitRules {
  workspace_id: string;
  exchange_rates: Record<string, unknown>;
  delivery_zones: unknown[];
  min_margin_pct: number;
  notify_phone: string | null;
  notify_whatsapp: boolean;
  daily_summary_hour: number;
  workspaces: { name: string; currency: string; locale: string; timezone: string };
}

export interface FoundAlert {
  kind: AlertKind;
  subject: string;
  account: string;
  title: string;
  detail: string;
  data: Record<string, unknown>;
}

export interface AccountTotal {
  account: string;
  revenue: number;
  units: number;
  profit: number;
  cost: number;
}

/** Resultado de cada publicación. Las cifras son por unidad. */
export interface SaleItem {
  account: string;
  listing: string;
  title: string;
  sku: string | null;
  units: number;
  revenue: number;
  price: number;
  cost: number | null;
  profit: number | null;
  marginPct: number | null;
  status: AlertKind | "ok";
}

export interface Evaluation {
  items: SaleItem[];
  alerts: FoundAlert[];
  accounts: AccountTotal[];
  periodStart: string;
  periodEnd: string;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function money(value: number, settings: Settings): string {
  const { locale, currency } = settings.workspaces;
  return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}

export function percent(value: number, settings: Settings): string {
  return `${new Intl.NumberFormat(settings.workspaces.locale, { maximumFractionDigits: 1 }).format(value)}%`;
}

export function shortDate(value: string): string {
  return `${value.slice(8, 10)}/${value.slice(5, 7)}`;
}

/** De cada cuenta usa solo el último período cargado: no suma períodos que se pisan. */
export function latestPeriods(sales: SaleRow[]): SaleRow[] {
  const latest = new Map<string, { start: string; end: string }>();
  for (const sale of sales) {
    const current = latest.get(sale.account);
    if (!current || sale.period_end > current.end || (sale.period_end === current.end && sale.period_start > current.start)) {
      latest.set(sale.account, { start: sale.period_start, end: sale.period_end });
    }
  }
  return sales.filter((sale) => {
    const period = latest.get(sale.account)!;
    return sale.period_start === period.start && sale.period_end === period.end;
  });
}

/** Cálculo puro: mismas entradas, mismo resultado. No lee ni escribe nada. */
export function evaluateSales(allSales: SaleRow[], costs: CostRow[], settings: Settings): Evaluation | null {
  const sales = latestPeriods(allSales);
  if (sales.length === 0) return null;
  const bySku = new Map(costs.map((cost) => [cost.sku, cost]));
  const totals = new Map<string, AccountTotal>();
  const alerts: FoundAlert[] = [];
  const items: SaleItem[] = [];
  const pending = settings.delivery_zones.length > 0 ? " Falta descontar la cadetería propia." : "";

  for (const sale of sales) {
    const total = totals.get(sale.account) ?? { account: sale.account, revenue: 0, units: 0, profit: 0, cost: 0 };
    totals.set(sale.account, total);
    total.revenue += sale.revenue;
    total.units += sale.units;

    const item: SaleItem = {
      account: sale.account, listing: sale.listing_id, title: sale.product_name, sku: sale.sku, units: sale.units,
      revenue: sale.revenue, price: sale.revenue / sale.units, cost: null, profit: null, marginPct: null, status: "missing_cost",
    };
    items.push(item);
    const base = { subject: sale.listing_id, account: sale.account, title: sale.product_name };
    const price = sale.revenue / sale.units;
    const entry = sale.sku === null ? undefined : bySku.get(sale.sku);
    const cost = entry ? toHomeCurrency(entry.cost, entry.currency, settings.workspaces.currency, settings.exchange_rates) : null;
    if (cost === null) {
      const reason = entry ? `Falta la cotización de ${entry.currency}.` : "No tiene costo cargado.";
      alerts.push({
        ...base,
        kind: "missing_cost",
        detail: `${reason} Vendió ${money(sale.revenue, settings)}.`,
        data: { sku: sale.sku, units: sale.units, revenue: round(sale.revenue) },
      });
      continue;
    }

    const result = unitProfit({ price, netReceived: sale.net_received / sale.units, cost, vatPct: entry!.vat_pct }, settings);
    total.profit += result.profit * sale.units;
    total.cost += cost * sale.units;
    const loss = result.profit < 0;
    const fine = !loss && result.marginOnCostPct >= settings.min_margin_pct;
    Object.assign(item, { cost, profit: result.profit, marginPct: result.marginOnCostPct, status: fine ? "ok" : loss ? "loss" : "low_margin" });
    if (fine) continue;
    alerts.push({
      ...base,
      kind: loss ? "loss" : "low_margin",
      detail:
        (loss
          ? `Pierde ${money(-result.profit, settings)} por unidad.`
          : `Gana ${money(result.profit, settings)} por unidad (${percent(result.marginOnCostPct, settings)} sobre el costo).`) +
        ` Precio promedio ${money(price, settings)}, costo ${money(cost, settings)}, ${sale.units} vendidas.${pending}`,
      data: {
        sku: sale.sku,
        units: sale.units,
        average_price: round(price),
        unit_cost: round(cost),
        unit_profit: round(result.profit),
        margin_on_cost_pct: round(result.marginOnCostPct),
        total_profit: round(result.profit * sale.units),
      },
    });
  }
  return {
    items,
    alerts,
    accounts: [...totals.values()].sort((a, b) => b.revenue - a.revenue),
    periodStart: sales.reduce((min, s) => (s.period_start < min ? s.period_start : min), sales[0]!.period_start),
    periodEnd: sales.reduce((max, s) => (s.period_end > max ? s.period_end : max), sales[0]!.period_end),
  };
}
