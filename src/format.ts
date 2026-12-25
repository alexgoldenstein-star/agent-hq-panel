import type { Workspace } from "./types.ts";

export function money(value: number, workspace: Workspace): string {
  return new Intl.NumberFormat(workspace.locale, { style: "currency", currency: workspace.currency, maximumFractionDigits: 0 }).format(value);
}

export function percent(value: number, workspace: Workspace): string {
  return `${new Intl.NumberFormat(workspace.locale, { maximumFractionDigits: 1 }).format(value)}%`;
}

export function dateTime(value: string, workspace: Workspace): string {
  return new Intl.DateTimeFormat(workspace.locale, {
    timeZone: workspace.timezone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(value));
}

export function day(value: string): string {
  return `${value.slice(8, 10)}/${value.slice(5, 7)}`;
}

/** Medianoche de hoy (o del día 1 del mes) en la zona horaria de la empresa. */
export function startOf(period: "day" | "month", timezone: string, now = new Date()): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, Number(p.value)]),
  ) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(parts.year, parts.month - 1, period === "day" ? parts.day : 1) - offset);
}

const HEX = /^#[0-9a-f]{6}$/i;

export function validColor(value: unknown, fallback: string): string {
  return typeof value === "string" && HEX.test(value) ? value : fallback;
}

/** Blanco o negro, el que mejor se lee sobre ese color. */
export function textOn(color: string): string {
  const channel = (start: number) => {
    const c = parseInt(color.slice(start, start + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.05 ? "#ffffff" : "#111111";
}
