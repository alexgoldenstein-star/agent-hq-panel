/**
 * COMPUESTOS: packs de distinta cantidad y kits de varias piezas.
 * Regla de fondo: lo que existe en el depósito es la unidad suelta. Un pack de
 * 6 y uno de 24 salen del mismo montón, así que se suman por unidad y nunca se
 * cuentan dos veces.
 */
export interface Component {
  sku: string;
  component_sku: string;
  quantity: number;
}

export interface PieceStock {
  on_hand: number | null;
  /** Unidades que están en el depósito del canal, ya armadas. */
  in_fulfillment: number;
  inbound: number;
  supply_origin: "local" | "import" | null;
  lead_time_days: number | null;
  source: string;
}

/** Todo lo que hace falta para pasar de packs a unidades. Los costos están en la moneda de la empresa. */
export interface ProductBook {
  recipes: ReadonlyMap<string, Component[]>;
  stock: ReadonlyMap<string, PieceStock>;
  costs: ReadonlyMap<string, number>;
}

export function groupRecipes(components: readonly Component[]): Map<string, Component[]> {
  const recipes = new Map<string, Component[]>();
  for (const c of components) recipes.set(c.sku, [...(recipes.get(c.sku) ?? []), c]);
  return recipes;
}

/** Sin receta, un producto es su propia unidad. */
export function recipeOf(sku: string, book: ProductBook): Component[] {
  return book.recipes.get(sku) ?? [{ sku, component_sku: sku, quantity: 1 }];
}

export const isPack = (sku: string, book: ProductBook) => recipeOf(sku, book).some((c) => c.component_sku !== sku);

/** Los productos que llevan esa pieza, sin contar la pieza vendida sola. */
export function packsOf(piece: string, book: ProductBook): Component[] {
  return [...book.recipes.values()].flat().filter((c) => c.component_sku === piece && c.sku !== piece);
}
export const isPiece = (sku: string, book: ProductBook) => packsOf(sku, book).length > 0;

/**
 * Unidades sueltas disponibles.
 * Con un conteo hecho por una persona, manda ese. Si no hay, se estima: cada
 * publicación muestra cuántos packs se pueden armar con el mismo montón, así
 * que vale el mayor y no la suma. Lo que ya está en el depósito del canal está
 * armado y separado: eso sí se suma.
 */
export function pieceStock(piece: string, book: ProductBook): { onHand: number; inbound: number; estimated: boolean } | null {
  const own = book.stock.get(piece);
  const sources = [
    ...(own && own.source !== "manual" ? [{ level: own, quantity: 1 }] : []),
    ...packsOf(piece, book).flatMap((c) => {
      const level = book.stock.get(c.sku);
      return level ? [{ level, quantity: c.quantity }] : [];
    }),
  ].filter((s) => s.level.on_hand !== null);
  const inChannel = sources.reduce((t, s) => t + s.level.in_fulfillment * s.quantity, 0);
  const inbound = (own?.inbound ?? 0) + packsOf(piece, book).reduce((t, c) => t + (book.stock.get(c.sku)?.inbound ?? 0) * c.quantity, 0);
  if (own?.source === "manual" && own.on_hand !== null) return { onHand: own.on_hand + inChannel, inbound, estimated: false };
  if (sources.length === 0) return null;
  const loose = Math.max(...sources.map((s) => (s.level.on_hand! - s.level.in_fulfillment) * s.quantity));
  return { onHand: loose + inChannel, inbound, estimated: true };
}

/** Lo que cuesta cada unidad según cada pack. Los kits de varias piezas no permiten saberlo. */
export function costsByPack(piece: string, book: ProductBook): { sku: string; units: number; cost: number }[] {
  return packsOf(piece, book).flatMap((c) => {
    const cost = book.costs.get(c.sku);
    return cost !== undefined && recipeOf(c.sku, book).length === 1 ? [{ sku: c.sku, units: c.quantity, cost: cost / c.quantity }] : [];
  });
}

/** Costo de la unidad suelta: el cargado o, si no hay, el que más se repite entre sus packs (la mediana). */
export function pieceCost(piece: string, book: ProductBook): number | null {
  const own = book.costs.get(piece);
  if (own !== undefined) return own;
  const costs = costsByPack(piece, book).map((c) => c.cost).sort((a, b) => a - b);
  return costs.length === 0 ? null : Math.round(costs[Math.floor((costs.length - 1) / 2)]! * 100) / 100;
}

const COST_GAP_PCT = 5;

/** Packs de la misma unidad con costos que no se condicen: alguno está mal cargado. */
export function costMismatches(book: ProductBook): { piece: string; lowest: number; highest: number; gap_pct: number; packs: { sku: string; units: number; cost: number }[] }[] {
  const pieces = new Set([...book.recipes.values()].flat().filter((c) => c.component_sku !== c.sku).map((c) => c.component_sku));
  return [...pieces]
    .flatMap((piece) => {
      const packs = costsByPack(piece, book).sort((a, b) => a.units - b.units);
      if (packs.length < 2) return [];
      const lowest = Math.min(...packs.map((p) => p.cost));
      const highest = Math.max(...packs.map((p) => p.cost));
      const gap = (highest / lowest - 1) * 100;
      return gap > COST_GAP_PCT ? [{ piece, lowest: Math.round(lowest), highest: Math.round(highest), gap_pct: Math.round(gap), packs }] : [];
    })
    .sort((a, b) => b.gap_pct - a.gap_pct);
}

/** Cuántos packs se pueden armar hoy con las piezas que hay. null si falta el dato de alguna. */
export function packsAvailable(sku: string, book: ProductBook): number | null {
  const amounts = recipeOf(sku, book).map((c) => {
    const level = pieceStock(c.component_sku, book);
    return level === null ? null : Math.floor(level.onHand / c.quantity);
  });
  return amounts.some((a) => a === null) ? null : Math.min(...(amounts as number[]));
}

// ---------------------------------------------------------------------
// Detección por el código: "VASO-X6", "VASO-X12"... son packs de "VASO"
// ---------------------------------------------------------------------
const WITH_SEPARATOR = /^(.+?)[-_ ]X(\d{1,4})$/;
const JOINED = /^(.*[A-Z])X(\d{1,4})$/;
const IN_THE_MIDDLE = /^(.+?)[-_ ]X(\d{1,4})[-_ ](.+)$/;

const titleHas = (title: string, quantity: number) => new RegExp(`(?:^|\\D)${quantity}(?:\\D|$)`).test(title);

/** Los casos menos claros solo cuentan si el título menciona la misma cantidad. */
export function detectPack(sku: string, title: string): Component | null {
  const make = (base: string, digits: string) => {
    const quantity = Number(digits);
    return quantity >= 1 && base !== "" ? { sku, component_sku: base, quantity } : null;
  };
  const plain = WITH_SEPARATOR.exec(sku);
  if (plain) return make(plain[1]!, plain[2]!);
  const middle = IN_THE_MIDDLE.exec(sku);
  if (middle && titleHas(title, Number(middle[2]))) return make(`${middle[1]}-${middle[3]}`, middle[2]!);
  const joined = JOINED.exec(sku);
  if (joined && titleHas(title, Number(joined[2]))) return make(joined[1]!, joined[2]!);
  return null;
}

/** Quita del título la cantidad del pack: "Set X 12 Vaso Oslo" -> "Vaso Oslo". */
export function pieceName(title: string | null, quantity: number): string | null {
  if (title === null || quantity === 1) return title;
  const clean = title
    .replace(new RegExp(`\\b(?:(?:set|pack|kit|juego|caja|combo)\\s+(?:de\\s+)?)?(?:x\\s?)?${quantity}(?:\\s?(?:unidades|unidad|unid|uni|un|u|piezas))?\\b`, "gi"), " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length >= 5 ? clean : title;
}

// ---------------------------------------------------------------------
// Qué pack conviene
// ---------------------------------------------------------------------
export interface PackSale {
  sku: string;
  units_sold: number;
  revenue: number;
  days: number;
  /** Ganancia sobre el precio, en porcentaje. */
  net_margin_pct: number | null;
}

export interface PackView {
  sku: string;
  units_each: number;
  packs_sold: number;
  pieces_sold: number;
  share_of_pieces_pct: number;
  price_per_piece: number;
  profit_per_piece: number | null;
}

export interface PackGroup {
  sku: string;
  pieces_sold: number;
  revenue: number;
  packs: PackView[];
  /** El que más unidades mueve. */
  most_sold: string;
  /** El que más deja por cada unidad, entre los que tienen ventas suficientes para compararlos. */
  best_per_piece: string | null;
}

const MIN_PACKS_SOLD = 5;

/** Compara los packs de una misma unidad: cuánto mueve cada uno y cuánto deja cada pieza. */
export function comparePacks(sales: readonly PackSale[], book: ProductBook): PackGroup[] {
  const totals = new Map<string, { units: number; revenue: number; profit: number; known: boolean }>();
  for (const s of sales) {
    const t = totals.get(s.sku) ?? { units: 0, revenue: 0, profit: 0, known: true };
    t.units += s.units_sold;
    t.revenue += s.revenue;
    if (s.net_margin_pct === null) t.known = false;
    else t.profit += (s.revenue * s.net_margin_pct) / 100;
    totals.set(s.sku, t);
  }
  const groups = new Map<string, PackView[]>();
  const revenue = new Map<string, number>();
  for (const [sku, t] of totals) {
    const recipe = recipeOf(sku, book);
    const only = recipe[0]!;
    if (recipe.length !== 1 || t.units <= 0 || !(isPack(sku, book) || isPiece(sku, book))) continue;
    const pieces = t.units * only.quantity;
    const view: PackView = {
      sku, units_each: only.quantity, packs_sold: t.units, pieces_sold: pieces, share_of_pieces_pct: 0,
      price_per_piece: Math.round(t.revenue / pieces), profit_per_piece: t.known ? Math.round(t.profit / pieces) : null,
    };
    groups.set(only.component_sku, [...(groups.get(only.component_sku) ?? []), view]);
    revenue.set(only.component_sku, (revenue.get(only.component_sku) ?? 0) + t.revenue);
  }
  return [...groups]
    .filter(([, packs]) => packs.length > 1)
    .map(([sku, packs]): PackGroup => {
      const all = packs.reduce((t, p) => t + p.pieces_sold, 0);
      for (const p of packs) p.share_of_pieces_pct = Math.round((p.pieces_sold / all) * 1000) / 10;
      const comparable = packs.filter((p) => p.packs_sold >= MIN_PACKS_SOLD && p.profit_per_piece !== null);
      return {
        sku, pieces_sold: all, revenue: Math.round(revenue.get(sku)!), packs: packs.sort((a, b) => a.units_each - b.units_each),
        most_sold: [...packs].sort((a, b) => b.pieces_sold - a.pieces_sold)[0]!.sku,
        best_per_piece: comparable.length > 1 ? [...comparable].sort((a, b) => b.profit_per_piece! - a.profit_per_piece!)[0]!.sku : null,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);
}

export const PACKS_GUIDE =
  "Una fila por unidad suelta que se vende en más de un pack. profit_per_piece y price_per_piece son por unidad suelta, no por pack: sirven para comparar tamaños entre sí. " +
  "most_sold es el pack que más unidades mueve y best_per_piece el que más deja por unidad, solo entre los que vendieron lo suficiente. " +
  "Si no coinciden y el stock no alcanza para todos, conviene destinar las unidades a best_per_piece: decilo como sugerencia, sin cambiar publicaciones.";
