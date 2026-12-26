import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Company } from "./Company.tsx";
import { Control } from "./Control.tsx";
import { check, db } from "./db.ts";
import { textOn, validColor } from "./format.ts";
import { Login } from "./Login.tsx";
import { NewCompany } from "./NewCompany.tsx";
import { Office } from "./Office.tsx";
import { Profit } from "./Profit.tsx";
import { Stock } from "./Stock.tsx";
import { Studio } from "./Studio.tsx";
import type { Role, Workspace } from "./types.ts";

const PAGES = { control: "Control", oficina: "Oficina", ganancias: "Ganancias", stock: "Stock", estudio: "Estudio", empresa: "Empresa" } as const;
type Page = keyof typeof PAGES;
const REMEMBER = "agent-hq:empresa";

function readPage(): Page {
  const name = location.hash.slice(1);
  return name in PAGES ? (name as Page) : "control";
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    void db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <p className="center">Cargando...</p>;
  return session ? <Panel key={session.user.id} userId={session.user.id} email={session.user.email ?? ""} /> : <Login />;
}

function Panel({ userId, email }: { userId: string; email: string }) {
  const [workspaces, setWorkspaces] = useState<(Workspace & { role: Role })[] | null>(null);
  const [selected, setSelected] = useState(() => localStorage.getItem(REMEMBER) ?? "");
  const [page, setPage] = useState<Page>(readPage);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data, error: readError } = await db
        .from("workspace_members")
        .select("role, workspaces!inner(id, slug, name, industry, home_market, currency, locale, timezone, brand_kit, qa_policy, status)")
        .eq("user_id", userId)
        .eq("workspaces.status", "active")
        .returns<{ role: Role; workspaces: Workspace }[]>();
      check(readError);
      setWorkspaces((data ?? []).map((m) => ({ ...m.workspaces, role: m.role })).sort((a, b) => a.name.localeCompare(b.name)));
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [userId]);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    const onHash = () => setPage(readPage());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const workspace = workspaces?.find((w) => w.id === selected) ?? workspaces?.[0];
  useEffect(() => {
    document.title = workspace?.name ?? "Panel";
  }, [workspace?.name]);

  const choose = (id: string) => {
    localStorage.setItem(REMEMBER, id);
    setSelected(id);
    setCreating(false);
  };

  if (error && !workspaces) {
    return (
      <div className="center">
        <p className="error">{error}</p>
        <button onClick={() => void load()}>Reintentar</button>
      </div>
    );
  }
  if (!workspaces) return <p className="center">Cargando...</p>;
  if (!workspace) {
    return (
      <div className="center">
        <p>Tu usuario ({email}) todavía no tiene ninguna empresa asignada.</p>
        <button onClick={() => void db.auth.signOut()}>Salir</button>
      </div>
    );
  }

  const primary = validColor(workspace.brand_kit.primary_color, "#1f2937");
  const accent = validColor(workspace.brand_kit.accent_color, primary);
  const theme = { "--brand": primary, "--on-brand": textOn(primary), "--accent": accent } as CSSProperties;
  const isAdmin = workspace.role === "owner" || workspace.role === "admin";
  const canDecide = isAdmin || workspace.role === "operator";

  return (
    <div className="app" style={theme}>
      <header>
        <div className="bar">
          <div className="identity">
            {workspace.brand_kit.logo_url ? (
              <img src={workspace.brand_kit.logo_url} alt="" />
            ) : (
              <span className="initial" aria-hidden="true">{workspace.name.slice(0, 1).toUpperCase()}</span>
            )}
            <select aria-label="Empresa" value={workspace.id} onChange={(e) => choose(e.target.value)}>
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="user">
            <span>{email}</span>
            <button className="on-brand" onClick={() => void db.auth.signOut()}>Salir</button>
          </div>
        </div>
        <nav>
          {(Object.keys(PAGES) as Page[]).map((name) => (
            <a key={name} href={`#${name}`} aria-current={!creating && page === name ? "page" : undefined} onClick={() => setCreating(false)}>
              {PAGES[name]}
            </a>
          ))}
        </nav>
      </header>
      <main key={`${workspace.id}:${creating ? "nueva" : page}`} className={!creating && page === "oficina" ? "wide" : undefined}>
        {creating ? (
          <NewCompany onDone={(id) => void load().then(() => choose(id))} onCancel={() => setCreating(false)} />
        ) : page === "control" ? (
          <Control workspace={workspace} canDecide={canDecide} />
        ) : page === "oficina" ? (
          <Office workspace={workspace} canDecide={canDecide} />
        ) : page === "ganancias" ? (
          <Profit workspace={workspace} isAdmin={isAdmin} canDecide={canDecide} />
        ) : page === "stock" ? (
          <Stock workspace={workspace} isAdmin={isAdmin} canDecide={canDecide} />
        ) : page === "estudio" ? (
          <Studio workspace={workspace} canEdit={canDecide} />
        ) : (
          <Company workspace={workspace} isAdmin={isAdmin} onSaved={() => void load()} onCreate={workspaces.some((w) => w.role === "owner") ? () => setCreating(true) : null} />
        )}
      </main>
    </div>
  );
}
