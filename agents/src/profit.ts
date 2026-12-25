/**
 * RENTABILIDAD: la única fórmula de ganancia del sistema.
 * Todos los porcentajes y costos vienen de la empresa (profit_settings).
 *
 *   precio sin IVA
 *   - lo que cobró el canal, sin IVA
 *   - impuestos sobre el precio sin IVA
 *   - impuestos sobre el precio con IVA
 *   - costo del producto, sin IVA
 *   - cadetería propia, si se conoce
 */
export interface ProfitRules {
  default_vat_pct: number;
  fees_vat_pct: number;
  tax_on_net_pct: number;
  tax_on_gross_pct: number;
}

export interface ProfitInput {
  /** Precio de venta por unidad, con IVA. */
  price: number;
  /** Lo que queda por unidad después de comisión y envío del canal. */
  netReceived: number;
  /** Costo por unidad, sin IVA, en la moneda de la empresa. */
  cost: number;
  vatPct: number | null;
  delivery?: number;
}

export interface Profit {
  profit: number;
  /** Ganancia sobre el costo, en porcentaje. */
  marginOnCostPct: number;
}

export function unitProfit(input: ProfitInput, rules: ProfitRules): Profit {
  if (!(input.cost > 0)) throw new Error("El costo tiene que ser mayor que cero.");
  const net = input.price / (1 + (input.vatPct ?? rules.default_vat_pct) / 100);
  const channel = (input.price - input.netReceived) / (1 + rules.fees_vat_pct / 100);
  const taxes = (net * rules.tax_on_net_pct + input.price * rules.tax_on_gross_pct) / 100;
  const profit = net - channel - taxes - input.cost - (input.delivery ?? 0);
  return { profit, marginOnCostPct: (profit / input.cost) * 100 };
}

/** Pasa un costo a la moneda de la empresa. Devuelve null si falta la cotización. */
export function toHomeCurrency(
  cost: number,
  currency: string,
  home: string,
  rates: Record<string, unknown>,
): number | null {
  if (currency === home) return cost;
  const rate = rates[currency];
  return typeof rate === "number" && rate > 0 ? cost * rate : null;
}
