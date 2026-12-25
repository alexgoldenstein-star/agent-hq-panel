import { useState } from "react";
import { textOn } from "./format.ts";

export interface Brand {
  name: string;
  primary: string;
  accent: string;
}

const MAX_LOGO_BYTES = 100_000;

export function BrandFields({ value, onChange }: { value: Brand; onChange: (next: Brand) => void }) {
  return (
    <>
      <label>Nombre<input required maxLength={120} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} /></label>
      <div className="colors">
        <label>Color principal<input type="color" value={value.primary} onChange={(e) => onChange({ ...value, primary: e.target.value })} /></label>
        <label>Color de acento<input type="color" value={value.accent} onChange={(e) => onChange({ ...value, accent: e.target.value })} /></label>
        <span className="sample" style={{ background: value.primary, color: textOn(value.primary), borderBottomColor: value.accent }}>{value.name || "Tu marca"}</span>
      </div>
    </>
  );
}

export function LogoField({ value, onChange }: { value: string | null; onChange: (next: string | null) => void }) {
  const [error, setError] = useState<string | null>(null);
  const read = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return setError("El logo tiene que ser PNG, JPG o WebP.");
    if (file.size > MAX_LOGO_BYTES) return setError("El logo pesa más de 100 KB. Usá una versión más chica.");
    const reader = new FileReader();
    reader.onload = () => onChange(String(reader.result));
    reader.onerror = () => setError("No se pudo leer el archivo.");
    reader.readAsDataURL(file);
  };
  return (
    <div className="logo">
      {value && <img src={value} alt="Logo actual" />}
      <label>Logo (PNG, JPG o WebP, hasta 100 KB)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => read(e.target.files?.[0])} /></label>
      {value && <button type="button" onClick={() => onChange(null)}>Quitar logo</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
