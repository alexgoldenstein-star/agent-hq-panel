/** Puerta de entrada para el panel: las mismas cuentas de stock que usan los agentes. */
export * from "./bundles.ts";
export { planStock, REORDER_DAYS, type SkuSummary, type StockPlanRow } from "./metrics.ts";
export { buildBook, summarizeSales, type StockRow } from "./salesMetrics.ts";
