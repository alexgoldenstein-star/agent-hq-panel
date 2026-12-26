/**
 * DATOS DEL CANAL: rentabilidad, visitas y rivales que ya calculó la
 * herramienta de análisis de la empresa. Acá se resumen para los agentes y el
 * panel. Todo se calcula con código; nada de esto lo estima la IA.
 */
export interface ChannelListing {
  listing_id: string;
  account: string | null;
  sku: string | null;
  title: string;
  status: "active" | "paused" | "unknown";
  currency: string;
  price: number | null;
  unit_cost: number | null;
  profit_now: number | null;
  margin_now_pct: number | null;
  variable_cost_pct: number | null;
  vat_pct: number | null;
  shipping_cost: number | null;
  financing_cost: number | null;
  sales_count: number;
  revenue: number;
  net_profit: number;
  ad_cost: number;
  visits: number | null;
}

export interface ChannelRival {
  listing_id: string;
  rival_listing_id: string;
  account: string | null;
  sku: string | null;
  title: string;
  verdict: "losing" | "tying" | "winning";
  currency: string;
  own_price: number;
  own_position: number | null;
  rival_seller: string;
  rival_title: string | null;
  rival_price: number;
  rival_position: number | null;
  rival_free_shipping: boolean | null;
  rival_fulfillment: boolean | null;
  checked_at: string;
}

export interface ChannelTotals {
  revenue: number;
  net_profit: number;
  sales: number;
  returns: number;
  cancellations: number;
  ad_spend: number;
  margin_on_cost_pct: number | null;
}

export interface ChannelSnapshot {
  period_start: string;
  period_end: string;
  totals: ChannelTotals;
  listings: ChannelListing[];
  rivals: ChannelRival[];
}

const round = (value: number, decimals = 2) => {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const name = key(row);
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  return groups;
}
const sum = <T>(rows: readonly T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);
const productKey = (row: { sku: string | null; listing_id: string }) => row.sku ?? row.listing_id;

// ---------------------------------------------------------------------
// 1. Ganancia
// ---------------------------------------------------------------------
export interface ProductProfit {
  sku: string;
  title: string;
  sales: number;
  revenue: number;
  net_profit: number;
  /** Ganancia sobre lo facturado. */
  net_margin_pct: number | null;
}

export interface ListedLoss {
  sku: string;
  title: string;
  accounts: string[];
  listings: number;
  sales: number;
  /** Lo que dejaron de verdad esas ventas en el período. */
  net_profit_in_period: number;
  worst_loss_per_sale: number;
  price: number;
  unit_cost: number;
  shipping_cost: number;
  financing_cost: number;
  /** IVA distinto al que cargó la empresa: la pérdida puede ser falsa. */
  vat_differs: boolean;
}

export interface VatDifference {
  sku: string;
  title: string;
  listings: number;
  vat_in_tool: number;
  vat_in_company: number;
  revenue: number;
}

export interface ProfitReport {
  best: ProductProfit[];
  sold_at_loss: ProductProfit[];
  listed_at_loss: ListedLoss[];
  vat_differences: VatDifference[];
  without_cost: { sku: string; title: string; listings: number; sales: number }[];
}

/** vatBySku: el IVA que cargó la empresa. defaultVat: el general, para lo que no tiene uno propio. */
export function profitReport(listings: readonly ChannelListing[], vatBySku: ReadonlyMap<string, number | null>, defaultVat: number): ProfitReport {
  const companyVat = (sku: string | null) => (sku !== null && vatBySku.has(sku) ? (vatBySku.get(sku) ?? defaultVat) : null);
  const vatDiffers = (l: ChannelListing) => {
    const own = companyVat(l.sku);
    return own !== null && l.vat_pct !== null && Math.abs(own - l.vat_pct) > 0.2;
  };
  const products = [...groupBy(listings, productKey)].map(([sku, rows]): ProductProfit => {
    const top = [...rows].sort((a, b) => b.revenue - a.revenue)[0]!;
    const net = sum(rows, (r) => r.net_profit);
    const revenue = sum(rows, (r) => r.revenue);
    return {
      sku, title: top.title, sales: sum(rows, (r) => r.sales_count), revenue: round(revenue), net_profit: round(net),
      net_margin_pct: revenue > 0 ? round((net / revenue) * 100, 1) : null,
    };
  });
  const sold = products.filter((p) => p.sales > 0);

  const active = listings.filter((l) => l.status === "active");
  const losing = active.filter((l) => l.profit_now !== null && l.profit_now < 0 && l.price !== null && l.unit_cost !== null);
  const listed = [...groupBy(losing, productKey)].map(([sku, rows]): ListedLoss => {
    const worst = [...rows].sort((a, b) => a.profit_now! - b.profit_now!)[0]!;
    return {
      sku, title: worst.title, accounts: [...new Set(rows.map((r) => r.account ?? "sin cuenta"))].sort(), listings: rows.length,
      sales: sum(rows, (r) => r.sales_count), net_profit_in_period: round(sum(rows, (r) => r.net_profit)),
      worst_loss_per_sale: round(-worst.profit_now!), price: worst.price!, unit_cost: worst.unit_cost!,
      shipping_cost: worst.shipping_cost ?? 0, financing_cost: worst.financing_cost ?? 0, vat_differs: rows.some(vatDiffers),
    };
  });

  const different = [...groupBy(listings.filter(vatDiffers), productKey)].map(([sku, rows]): VatDifference => ({
    sku, title: rows[0]!.title, listings: rows.length, vat_in_tool: rows[0]!.vat_pct!, vat_in_company: companyVat(rows[0]!.sku)!,
    revenue: round(sum(rows, (r) => r.revenue)),
  }));
  const missing = [...groupBy(active.filter((l) => l.unit_cost === null || l.unit_cost <= 0), productKey)].map(([sku, rows]) => ({
    sku, title: rows[0]!.title, listings: rows.length, sales: sum(rows, (r) => r.sales_count),
  }));
  return {
    best: [...sold].sort((a, b) => b.net_profit - a.net_profit),
    sold_at_loss: sold.filter((p) => p.net_profit < 0).sort((a, b) => a.net_profit - b.net_profit),
    listed_at_loss: listed.sort((a, b) => b.sales * b.worst_loss_per_sale - a.sales * a.worst_loss_per_sale || b.worst_loss_per_sale - a.worst_loss_per_sale),
    vat_differences: different.sort((a, b) => b.revenue - a.revenue),
    without_cost: missing.sort((a, b) => b.sales - a.sales || b.listings - a.listings),
  };
}

/** Ganancia sobre lo facturado de cada producto en el período, en porcentaje. */
export function marginsBySku(listings: readonly ChannelListing[]): Map<string, number> {
  const margins = new Map<string, number>();
  for (const [sku, rows] of groupBy(listings.filter((l) => l.sku !== null && l.revenue > 0), productKey)) {
    margins.set(sku, (sum(rows, (r) => r.net_profit) / sum(rows, (r) => r.revenue)) * 100);
  }
  return margins;
}

// ---------------------------------------------------------------------
// 2. Rivales
// ---------------------------------------------------------------------
export interface RivalView {
  sku: string;
  title: string;
  accounts: string[];
  listings_losing: number;
  own_price: number;
  own_position: number | null;
  rival_seller: string;
  rival_price: number;
  /** Negativo = el rival está más barato. */
  rival_vs_own_pct: number;
  rival_free_shipping: boolean | null;
  rival_fulfillment: boolean | null;
  sales: number;
  revenue: number;
  profit_now: number | null;
  /** Ganancia aproximada si se vendiera al precio del rival. */
  profit_at_rival_price: number | null;
  margin_at_rival_price_pct: number | null;
  situation: "alcanza_para_igualar" | "quedaria_bajo_el_minimo" | "igualarlo_da_perdida" | "no_es_por_precio" | "sin_costo";
  /** Otra cantidad en el título, o menos de la mitad del precio: puede no ser el mismo producto o haber un precio mal cargado. */
  check_equivalence: boolean;
}

const SUSPICIOUS_SHARE = 0.5;

/** Cantidad del pack según el título: "x 24", "x24", "24 unidades". */
export function packSize(title: string | null): number | null {
  const text = (title ?? "").toLowerCase();
  const match = /(?:^|\s)x\s?(\d{1,3})(?![\d.,]|\s?(?:cm|mm|m|ml|kg|g|gb)\b)/.exec(text) ?? /(?:^|\s)(\d{1,3})\s?(?:u|un|uni|unid|unidades|piezas)\b/.exec(text);
  return match ? Number(match[1]) : null;
}

export function rivalReport(rivals: readonly ChannelRival[], listings: readonly ChannelListing[], minMarginPct: number): RivalView[] {
  const byId = new Map(listings.map((l) => [l.listing_id, l]));
  const sales = groupBy(listings, productKey);
  const losing = rivals.filter((r) => r.verdict === "losing");
  const views = [...groupBy(losing, productKey)].map(([sku, rows]): RivalView => {
    const cheapest = [...rows].sort((a, b) => a.rival_price / a.own_price - b.rival_price / b.own_price)[0]!;
    const own = byId.get(cheapest.listing_id);
    const everything = sales.get(sku) ?? [];
    let atRival: number | null = null;
    let margin: number | null = null;
    if (own && own.price && own.unit_cost && own.unit_cost > 0 && own.profit_now !== null && own.variable_cost_pct !== null) {
      const keeps = 1 - own.variable_cost_pct / 100;
      const fixed = own.price * keeps - own.profit_now;
      atRival = round(cheapest.rival_price * keeps - fixed);
      margin = round((atRival / own.unit_cost) * 100, 1);
    }
    const cheaper = cheapest.rival_price < cheapest.own_price;
    const situation: RivalView["situation"] = !cheaper ? "no_es_por_precio"
      : margin === null ? "sin_costo"
      : margin < 0 ? "igualarlo_da_perdida"
      : margin < minMarginPct ? "quedaria_bajo_el_minimo" : "alcanza_para_igualar";
    const [mine, theirs] = [packSize(cheapest.title), packSize(cheapest.rival_title)];
    return {
      sku, title: cheapest.title, accounts: [...new Set(rows.map((r) => r.account ?? "sin cuenta"))].sort(),
      listings_losing: new Set(rows.map((r) => r.listing_id)).size,
      own_price: cheapest.own_price, own_position: cheapest.own_position,
      rival_seller: cheapest.rival_seller, rival_price: cheapest.rival_price,
      rival_vs_own_pct: round((cheapest.rival_price / cheapest.own_price - 1) * 100, 1),
      rival_free_shipping: cheapest.rival_free_shipping, rival_fulfillment: cheapest.rival_fulfillment,
      sales: sum(everything, (l) => l.sales_count), revenue: round(sum(everything, (l) => l.revenue)),
      profit_now: own?.unit_cost ? own.profit_now : null,
      profit_at_rival_price: atRival, margin_at_rival_price_pct: margin, situation,
      check_equivalence: (mine !== null && theirs !== null && mine !== theirs) || cheapest.rival_price < cheapest.own_price * SUSPICIOUS_SHARE,
    };
  });
  return views.sort((a, b) => b.revenue - a.revenue || a.rival_vs_own_pct - b.rival_vs_own_pct);
}

/** Vendedores que más veces le ganan a la empresa. */
export function topRivals(rivals: readonly ChannelRival[]): { seller: string; products: number; listings: number }[] {
  return [...groupBy(rivals.filter((r) => r.verdict === "losing"), (r) => r.rival_seller)]
    .map(([seller, rows]) => ({ seller, products: new Set(rows.map(productKey)).size, listings: new Set(rows.map((r) => r.listing_id)).size }))
    .sort((a, b) => b.products - a.products || b.listings - a.listings);
}

// ---------------------------------------------------------------------
// 3. Visitas
// ---------------------------------------------------------------------
export interface TrafficView {
  sku: string;
  title: string;
  visits: number;
  sales: number;
  conversion_pct: number;
  net_profit: number;
}

export interface TrafficReport {
  average_conversion_pct: number | null;
  /** Mucha gente lo mira y casi nadie compra. */
  seen_not_bought: TrafficView[];
  /** Lo miran poco, pero quien entra compra: conviene mostrarlo más. */
  hidden_winners: TrafficView[];
}

const MIN_VISITS = 100;

export function trafficReport(listings: readonly ChannelListing[]): TrafficReport {
  const views = [...groupBy(listings.filter((l) => l.visits !== null && l.visits > 0), productKey)].map(([sku, rows]): TrafficView => {
    const visits = sum(rows, (r) => r.visits!);
    const sales = sum(rows, (r) => r.sales_count);
    return { sku, title: [...rows].sort((a, b) => b.visits! - a.visits!)[0]!.title, visits, sales, conversion_pct: round((sales / visits) * 100), net_profit: round(sum(rows, (r) => r.net_profit)) };
  });
  const visits = sum(views, (v) => v.visits);
  if (visits === 0) return { average_conversion_pct: null, seen_not_bought: [], hidden_winners: [] };
  const average = (sum(views, (v) => v.sales) / visits) * 100;
  const middle = [...views].sort((a, b) => a.visits - b.visits)[Math.floor(views.length / 2)]!.visits;
  return {
    average_conversion_pct: round(average),
    seen_not_bought: views.filter((v) => v.visits >= MIN_VISITS && v.conversion_pct < average / 2).sort((a, b) => b.visits - a.visits),
    hidden_winners: views.filter((v) => v.visits <= Math.max(middle, MIN_VISITS) && v.sales >= 3 && v.net_profit > 0 && v.conversion_pct > average * 1.5)
      .sort((a, b) => b.net_profit - a.net_profit),
  };
}
