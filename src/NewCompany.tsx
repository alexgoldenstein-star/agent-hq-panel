import { useState, type FormEvent } from "react";
import { BrandFields } from "./BrandFields.tsx";
import { check, db } from "./db.ts";
import { useAction } from "./hooks.ts";

/** Sugerencias por país. Se pueden cambiar antes de crear. */
const COUNTRIES: Record<string, { name: string; currency: string; locale: string; timezone: string }> = {
  AR: { name: "Argentina", currency: "ARS", locale: "es-AR", timezone: "America/Argentina/Buenos_Aires" },
  BO: { name: "Bolivia", currency: "BOB", locale: "es-BO", timezone: "America/La_Paz" },
  BR: { name: "Brasil", currency: "BRL", locale: "pt-BR", timezone: "America/Sao_Paulo" },
  CL: { name: "Chile", currency: "CLP", locale: "es-CL", timezone: "America/Santiago" },
  CO: { name: "Colombia", currency: "COP", locale: "es-CO", timezone: "America/Bogota" },
  EC: { name: "Ecuador", currency: "USD", locale: "es-EC", timezone: "America/Guayaquil" },
  ES: { name: "España", currency: "EUR", locale: "es-ES", timezone: "Europe/Madrid" },
  MX: { name: "México", currency: "MXN", locale: "es-MX", timezone: "America/Mexico_City" },
  PE: { name: "Perú", currency: "PEN", locale: "es-PE", timezone: "America/Lima" },
  PY: { name: "Paraguay", currency: "PYG", locale: "es-PY", timezone: "America/Asuncion" },
  US: { name: "Estados Unidos", currency: "USD", locale: "en-US", timezone: "America/New_York" },
  UY: { name: "Uruguay", currency: "UYU", locale: "es-UY", timezone: "America/Montevideo" },
};

export function NewCompany({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const [brand, setBrand] = useState({ name: "", primary: "#1f2937", accent: "#f59e0b" });
  const [industry, setIndustry] = useState("");
  const [country, setCountry] = useState("");
  const [currency, setCurrency] = useState("");
  const [timezone, setTimezone] = useState("");
  const { busy, error, run } = useAction();

  const pickCountry = (code: string) => {
    setCountry(code);
    setCurrency(COUNTRIES[code]?.currency ?? "");
    setTimezone(COUNTRIES[code]?.timezone ?? "");
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { data, error: failure } = await db.rpc("create_client_workspace", {
        p_name: brand.name.trim(), p_industry: industry.trim(), p_home_market: country, p_currency: currency.trim().toUpperCase(),
        p_locale: COUNTRIES[country]?.locale ?? "es", p_timezone: timezone, p_primary_color: brand.primary, p_accent_color: brand.accent,
      });
      check(failure);
      onDone(data as string);
    });
  };

  return (
    <>
      <h1>Nueva empresa</h1>
      <p className="soft">Se crea en blanco, con sus agentes y separada de las demás. Vos quedás como dueño.</p>
      <form className="form" onSubmit={submit}>
        <BrandFields value={brand} onChange={setBrand} />
        <label>Rubro (opcional)<input maxLength={120} value={industry} onChange={(e) => setIndustry(e.target.value)} /></label>
        <label>País<select required value={country} onChange={(e) => pickCountry(e.target.value)}>
          <option value="">Elegí un país</option>
          {Object.entries(COUNTRIES).map(([code, c]) => <option key={code} value={code}>{c.name}</option>)}
        </select></label>
        <label>Moneda<input required pattern="[A-Za-z]{3}" title="3 letras, por ejemplo USD" value={currency} onChange={(e) => setCurrency(e.target.value)} /></label>
        <label>Zona horaria<select required value={timezone} onChange={(e) => setTimezone(e.target.value)}>
          <option value="">Elegí una zona horaria</option>
          {[...new Set([...Object.values(COUNTRIES).map((c) => c.timezone), ...Intl.supportedValuesOf("timeZone")])].sort().map((z) => <option key={z}>{z}</option>)}
        </select></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>{busy ? "Creando..." : "Crear empresa"}</button><button type="button" onClick={onCancel}>Cancelar</button></div>
      </form>
    </>
  );
}
