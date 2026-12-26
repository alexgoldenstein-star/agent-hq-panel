/**
 * De las ventas por período a lo que leen los agentes.
 * Se usa cuando la empresa carga ventas resumidas (sales_summary) en lugar de
 * métricas diarias. Usa la misma fórmula de ganancia que los avisos y el panel.
 */
import { groupRecipes, isPack, isPiece, packsAvailable, pieceStock, recipeOf, type Component, type PieceStock, type ProductBook } from "./bundles.ts";
import { round, type SkuSummary } from "./metrics.ts";
import { toHomeCurrency, unitProfit } from "./profit.ts";
import { latestPeriods, type CostRow, type SaleRow, type Settings } from "./sales.ts";

export interface StockRow extends PieceStock {
  sku: string;
  captured_at: string;
}

/** Junta recetas, stock y costos (en la moneda de la empresa) para pasar de packs a unidades. */
export function buildBook(components: readonly Component[], costs: readonly CostRow[], stock: readonly StockRow[], settings: Settings): ProductBook {
  const home = new Map<string, number>();
  for (const c of costs) {
    const cost = toHomeCurrency(c.cost, c.currency, settings.workspaces.currency, settings.exchange_rates);
    if (cost !== null) home.set(c.sku, cost);
  }
  return { recipes: groupRecipes(components), stock: new Map(stock.map((s) => [s.sku, s])), costs: home };
}

const DAY = 86_400_000;

export function summarizeSales(allSales: SaleRow[], costs: CostRow[], stock: StockRow[], settings: Settings, components: readonly Component[] = []): SkuSummary[] {
  const book = buildBook(components, costs, stock, settings);
  const sales = latestPeriods(allSales);
  const costBySku = new Map(costs.map((c) => [c.sku, c]));
  const stockBySku = new Map(stock.map((s) => [s.sku, s]));
  const unitsBySku = new Map<string, number>();
  const piecesSold = new Map<string, number>();
  const groups = new Map<string, SaleRow[]>();
  for (const sale of sales) {
    const sku = sale.sku ?? sale.listing_id;
    unitsBySku.set(sku, (unitsBySku.get(sku) ?? 0) + sale.units);
    for (const c of recipeOf(sku, book)) piecesSold.set(c.component_sku, (piecesSold.get(c.component_sku) ?? 0) + sale.units * c.quantity);
    const key = JSON.stringify([sku, sale.account]);
    groups.set(key, [...(groups.get(key) ?? []), sale]);
  }

  return [...groups.values()].map((group) => {
    const first = group[0]!;
    const sku = first.sku ?? first.listing_id;
    const units = group.reduce((t, s) => t + s.units, 0);
    const revenue = group.reduce((t, s) => t + s.revenue, 0);
    const net = group.reduce((t, s) => t + s.net_received, 0);
    const days = Math.round((Date.parse(first.period_end) - Date.parse(first.period_start)) / DAY) + 1;
    const price = revenue > 0 ? revenue / units : null;
    const entry = costBySku.get(sku);
    const cost = entry ? toHomeCurrency(entry.cost, entry.currency, settings.workspaces.currency, settings.exchange_rates) : null;
    const result = cost !== null && price !== null ? unitProfit({ price, netReceived: net / units, cost, vatPct: entry!.vat_pct }, settings) : null;
    const margin = result && price !== null ? (result.profit / price) * 100 : null;
    const level = stockBySku.get(sku);
    // Los packs comparten las unidades sueltas: se mira cuánto alcanza para todos juntos.
    const shared = isPack(sku, book) || isPiece(sku, book);
    const coverage = shared
      ? recipeOf(sku, book).map((c) => {
          const piece = pieceStock(c.component_sku, book);
          return piece === null ? null : ((piece.onHand + piece.inbound) * days) / piecesSold.get(c.component_sku)!;
        })
      : [level && level.on_hand !== null ? ((level.on_hand + level.inbound) * days) / unitsBySku.get(sku)! : null];
    return {
      sku,
      product_name: first.product_name,
      channel: first.account,
      currency: settings.workspaces.currency,
      days,
      units_sold: units,
      revenue: round(revenue),
      average_price: price === null ? null : round(price),
      fixed_cost_per_unit: cost === null ? null : round(cost, 4),
      product_cost_per_unit: cost === null ? null : round(cost, 4),
      // Comisión, envío del canal e impuestos, incluido el IVA: todo lo que no es el producto.
      variable_cost_pct: margin === null ? null : round(100 - margin - (cost! / price!) * 100, 4),
      net_margin_pct: margin === null ? null : round(margin),
      margin_on_cost_pct: result === null ? null : round(result.marginOnCostPct),
      stock_on_hand: shared ? packsAvailable(sku, book) : (level?.on_hand ?? null),
      stock_inbound: level?.inbound ?? 0,
      // El depósito es uno solo: la cobertura se mide contra la venta de todas las cuentas.
      coverage_days: coverage.some((c) => c === null) ? null : round(Math.min(...(coverage as number[])), 1),
      lead_time_days: level?.lead_time_days ?? null,
      supply_origin: level?.supply_origin ?? null,
      shared_stock: true,
      is_mock: false,
    };
  });
}
