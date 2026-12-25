import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

/**
 * El panel recibe SOLO la dirección y la clave pública de Supabase.
 * Nunca se le pasa la clave secreta: lo que ve cada persona lo decide la base.
 */
export default defineConfig(({ mode }) => {
  const root = path.resolve(import.meta.dirname, "../..");
  const env = { ...loadEnv(mode, root, "SUPABASE_"), ...process.env };
  const url = env["SUPABASE_URL"]?.trim() ?? "";
  const key = env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ?? "";
  if (!url || !key.startsWith("sb_publishable_")) {
    throw new Error("Faltan SUPABASE_URL o SUPABASE_PUBLISHABLE_KEY (la pública, empieza con sb_publishable_).");
  }
  return {
    plugins: [react()],
    define: { __SUPABASE_URL__: JSON.stringify(url), __SUPABASE_KEY__: JSON.stringify(key) },
    build: { target: "es2023" },
  };
});
