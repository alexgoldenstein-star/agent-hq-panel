/** CUENTAS: margen y stock se calculan acá, con código. Nunca los calcula la IA. */
import { isPiece, pieceCost, pieceName, pieceStock, recipeOf, type ProductBook } from "./bundles.ts";

export interface SkuMetricRow {
  metric_date: string;
  sku: string;
  product_name: string | null;
  channel: string;
  currency: string;
  units_sold: number;
  revenue: number;
  product_cost: number;
  channel_fees: number;
  shipping_cost: number;
  ad_spend: number;
  taxes: number;
  stock_on_hand: number | null;
  stock_inbound: number;
  supply_origin: "local" | "import" | null;
  lead_time_days: number | null;
  is_mock: boolean;
}

export interface SkuSummary {
  sku: string;
  product_name: string | null;
  channel: string;
  currency: string;
  days: number;
  units_sold: number;
  revenue: number;
  average_price: number | null;
  /** Costo que no depende del precio: producto, envío y publicidad, por unidad. */
  fixed_cost_per_unit: number | null;
  product_cost_per_unit: number | null;
  /** Comisiones e impuestos, como porcentaje del precio. */
  variable_cost_pct: number | null;
  net_margin_pct: number | null;
  /** Ganancia sobre el costo del producto. */
  margin_on_cost_pct: number | null;
  stock_on_hand: number | null;
  stock_inbound: number;
  coverage_days: number | null;
  lead_time_days: number | null;
  supply_origin: "local" | "import" | null;
  /** true = el mismo depósito abastece a todos los canales: el stock no se suma. */
  shared_stock: boolean;
  is_mock: boolean;
}

export function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** Las filas tienen que venir ordenadas por fecha: el stock se toma del último día. */
export function summarizeSkus(rows: readonly SkuMetricRow[]): SkuSummary[] {
  const groups = new Map<string, SkuMetricRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.sku, row.channel, row.currency]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  return [...groups.values()].map((group) => {
    const first = group[0]!;
    const last = group[group.length - 1]!;
    const sum = (pick: (row: SkuMetricRow) => number) => group.reduce((total, row) => total + pick(row), 0);
    const units = sum((r) => r.units_sold);
    const revenue = sum((r) => r.revenue);
    const fixed = sum((r) => r.product_cost + r.shipping_cost + r.ad_spend);
    const variable = sum((r) => r.channel_fees + r.taxes);
    const days = Math.round((Date.parse(last.metric_date) - Date.parse(first.metric_date)) / 86_400_000) + 1;
    const productCost = sum((r) => r.product_cost);
    const hasSales = units > 0 && revenue > 0;
    return {
      sku: first.sku,
      product_name: last.product_name,
      channel: first.channel,
      currency: first.currency,
      days,
      units_sold: units,
      revenue: round(revenue),
      average_price: hasSales ? round(revenue / units) : null,
      fixed_cost_per_unit: hasSales ? round(fixed / units, 4) : null,
      product_cost_per_unit: hasSales ? round(sum((r) => r.product_cost) / units, 4) : null,
      variable_cost_pct: hasSales ? round((variable / revenue) * 100, 4) : null,
      net_margin_pct: hasSales ? round(((revenue - fixed - variable) / revenue) * 100) : null,
      margin_on_cost_pct: hasSales && productCost > 0 ? round(((revenue - fixed - variable) / productCost) * 100) : null,
      stock_on_hand: last.stock_on_hand,
      stock_inbound: last.stock_inbound,
      coverage_days:
        units > 0 && last.stock_on_hand !== null
          ? round(((last.stock_on_hand + last.stock_inbound) * days) / units, 1)
          : null,
      lead_time_days: last.lead_time_days,
      supply_origin: last.supply_origin,
      shared_stock: false,
      is_mock: group.some((row) => row.is_mock),
    };
  });
}

/** Lo que ve la IA: cifras finales, sin componentes sueltos que pueda sumar dos veces. */
export interface SkuView {
  sku: string;
  product_name: string | null;
  channel: string;
  currency: string;
  days: number;
  units_sold: number;
  average_price: number | null;
  total_cost_per_unit: number | null;
  profit_per_unit: number | null;
  net_margin_pct: number | null;
  margin_on_cost_pct: number | null;
  min_price_for_margin_floor: number | null;
  supplier_cost_per_unit: number | null;
  stock_on_hand: number | null;
  stock_inbound: number;
  coverage_days: number | null;
  lead_time_days: number | null;
  supply_origin: "local" | "import" | null;
}

export const SKU_VIEW_GUIDE =
  "total_cost_per_unit ya incluye TODO: producto, envío, publicidad, comisiones e impuestos. " +
  "supplier_cost_per_unit es solo la parte del proveedor y ya está adentro del total: no se suma de nuevo. " +
  "net_margin_pct es la ganancia sobre el precio y margin_on_cost_pct sobre el costo: no los confundas. " +
  "profit_per_unit, ambos márgenes y min_price_for_margin_floor están calculados por código: usalos tal cual, sin recalcular.";

export function toSkuView(sku: SkuSummary, floor: unknown): SkuView {
  const price = sku.average_price;
  const profit = price !== null && sku.net_margin_pct !== null ? round((price * sku.net_margin_pct) / 100) : null;
  const share = 1 - ((sku.variable_cost_pct ?? 0) + (typeof floor === "number" ? floor : 0)) / 100;
  return {
    sku: sku.sku,
    product_name: sku.product_name,
    channel: sku.channel,
    currency: sku.currency,
    days: sku.days,
    units_sold: sku.units_sold,
    average_price: price,
    total_cost_per_unit: price !== null && profit !== null ? round(price - profit) : null,
    profit_per_unit: profit,
    net_margin_pct: sku.net_margin_pct,
    margin_on_cost_pct: sku.margin_on_cost_pct,
    min_price_for_margin_floor:
      sku.fixed_cost_per_unit !== null && share > 0 ? Math.ceil((sku.fixed_cost_per_unit / share) * 100) / 100 : null,
    supplier_cost_per_unit: sku.product_cost_per_unit,
    stock_on_hand: sku.stock_on_hand,
    stock_inbound: sku.stock_inbound,
    coverage_days: sku.coverage_days,
    lead_time_days: sku.lead_time_days,
    supply_origin: sku.supply_origin,
  };
}

/** Margen que quedaría con otro precio. null si no hay ventas para calcular costos. */
export function marginAtPrice(sku: SkuSummary, price: number): number | null {
  if (sku.fixed_cost_per_unit === null || sku.variable_cost_pct === null || price <= 0) return null;
  return round(100 - sku.variable_cost_pct - (sku.fixed_cost_per_unit / price) * 100);
}

/** Reposición de una pieza (la unidad suelta), sumando todos sus packs y canales. */
export interface StockPlanRow {
  sku: string;
  product_name: string | null;
  currency: string;
  /** Unidades sueltas por día. */
  sales_per_day: number;
  revenue_per_day: number;
  stock_on_hand: number;
  /** true = no hay un conteo: se deduce de lo que muestran las publicaciones de cada pack. */
  stock_is_estimated: boolean;
  stock_inbound: number;
  coverage_days: number;
  lead_time_days: number | null;
  supply_origin: "local" | "import" | null;
  supplier_cost_per_unit: number | null;
  units_to_reorder: number;
  /** En qué productos se vende. Vacío si se vende solo, de a una unidad. */
  sold_as: { sku: string; units_each: number; share_pct: number }[];
}

/** Días de venta que tiene que cubrir la compra después de que llega. */
export const REORDER_DAYS = 30;

export const STOCK_PLAN_GUIDE =
  "Una fila por unidad suelta: los packs de distinta cantidad y los kits ya están convertidos y sumados, así que las unidades no se repiten. " +
  "sold_as dice en qué packs se vende y qué parte de las unidades se lleva cada uno. " +
  `units_to_reorder ya está calculado, en unidades sueltas: cubre el plazo de entrega más ${REORDER_DAYS} días de venta, menos lo disponible. ` +
  "Usalo tal cual o pedí menos, nunca más. Para comprar usá el sku y el costo de esta fila, no los de un pack. " +
  "Si stock_is_estimated es true, nadie contó las unidades: salen del mayor stock publicado entre sus packs, y hay que avisar que conviene contarlas antes de comprar. " +
  "Si lead_time_days es null, no se sabe cuánto tarda la reposición: el cálculo la toma como inmediata y hay que avisarlo.";

const NO_BOOK: ProductBook = { recipes: new Map(), stock: new Map(), costs: new Map() };

/** Ordenado por urgencia: primero lo que más venta deja de hacer en los próximos días. */
export function planStock(skus: readonly SkuSummary[], book: ProductBook = NO_BOOK): StockPlanRow[] {
  interface Use { sku: SkuSummary; quantity: number; pieces: number }
  const pieces = new Map<string, Use[]>();
  for (const sku of skus) {
    for (const { component_sku, quantity } of recipeOf(sku.sku, book)) {
      const recipe = recipeOf(sku.sku, book);
      pieces.set(component_sku, [...(pieces.get(component_sku) ?? []), { sku, quantity, pieces: recipe.length }]);
    }
  }
  const rows: StockPlanRow[] = [];
  for (const [piece, uses] of pieces) {
    const daily = uses.reduce((t, u) => t + (u.sku.units_sold * u.quantity) / u.sku.days, 0);
    if (daily <= 0) continue;
    const packs = uses.filter((u) => u.sku.sku !== piece);
    const alone = uses.filter((u) => u.sku.sku === piece).map((u) => u.sku);
    let level: { onHand: number; inbound: number; estimated: boolean } | null;
    if (packs.length > 0 || isPiece(piece, book)) {
      level = pieceStock(piece, book);
    } else {
      // Se vende solo de a una unidad: el stock ya viene en su resumen.
      const known = alone.filter((s) => s.stock_on_hand !== null);
      const counted = alone[0]!.shared_stock ? known.slice(0, 1) : known;
      level = known.length === 0 ? null : {
        onHand: counted.reduce((t, s) => t + s.stock_on_hand!, 0), inbound: counted.reduce((t, s) => t + s.stock_inbound, 0), estimated: false,
      };
    }
    if (level === null) continue;
    const every = uses.map((u) => u.sku);
    const leads = [book.stock.get(piece)?.lead_time_days, ...every.map((s) => s.lead_time_days)].filter((d): d is number => typeof d === "number");
    const lead = book.stock.get(piece)?.lead_time_days ?? (leads.length > 0 ? Math.max(...leads) : null);
    const top = [...uses].sort((a, b) => b.sku.units_sold * b.quantity - a.sku.units_sold * a.quantity)[0]!;
    const bySku = new Map<string, { units: number; each: number }>();
    for (const u of packs) {
      const entry = bySku.get(u.sku.sku) ?? { units: 0, each: u.quantity };
      entry.units += (u.sku.units_sold * u.quantity) / u.sku.days;
      bySku.set(u.sku.sku, entry);
    }
    if (packs.length > 0 && alone.length > 0) bySku.set(piece, { units: alone.reduce((t, s) => t + s.units_sold / s.days, 0), each: 1 });
    const available = level.onHand + level.inbound;
    rows.push({
      sku: piece,
      product_name: packs.length > 0 && top.sku.sku !== piece ? pieceName(top.sku.product_name, top.quantity) : top.sku.product_name,
      currency: top.sku.currency,
      sales_per_day: round(daily),
      // Lo que factura un kit se reparte entre sus piezas, para no contarlo dos veces.
      revenue_per_day: round(uses.reduce((t, u) => t + u.sku.revenue / u.sku.days / u.pieces, 0)),
      stock_on_hand: level.onHand,
      stock_is_estimated: level.estimated,
      stock_inbound: level.inbound,
      coverage_days: round(available / daily, 1),
      lead_time_days: lead,
      supply_origin: book.stock.get(piece)?.supply_origin ?? every.find((s) => s.supply_origin !== null)?.supply_origin ?? null,
      supplier_cost_per_unit: packs.length > 0 ? pieceCost(piece, book) : top.sku.product_cost_per_unit,
      units_to_reorder: Math.max(0, Math.ceil(daily * ((lead ?? 0) + REORDER_DAYS) - available)),
      sold_as: [...bySku].map(([sku, e]) => ({ sku, units_each: e.each, share_pct: round((e.units / daily) * 100, 1) })).sort((a, b) => b.share_pct - a.share_pct),
    });
  }
  const missing = (r: StockPlanRow) => Math.max(0, (r.lead_time_days ?? 0) + REORDER_DAYS - r.coverage_days) * r.revenue_per_day;
  return rows.sort((a, b) => missing(b) - missing(a));
}
