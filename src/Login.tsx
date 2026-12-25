import { useState, type FormEvent } from "react";
import { db } from "./db.ts";
import { useAction } from "./hooks.ts";

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useAction();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { error: failure } = await db.auth.signInWithPassword({ email: email.trim(), password });
      if (!failure) return;
      if (failure.code === "invalid_credentials") throw new Error("El email o la contraseña no son correctos.");
      if (failure.status === 429) throw new Error("Demasiados intentos. Esperá unos minutos.");
      throw new Error(`No se pudo entrar: ${failure.message}`);
    });
  };

  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>Entrar al panel</h1>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">Contraseña</label>
        <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "Entrando..." : "Entrar"}</button>
      </form>
    </main>
  );
}
