import { getAllowedOrigins } from "./cors";

// Never embed the actual values in a startup error. The production preflight
// also runs independently of the server, migrations and mail provider.
export function validateRuntime(env: NodeJS.ProcessEnv) {
  const errors = new Set<string>();
  const required = (name: string) => {
    if (!env[name]?.trim()) errors.add(name);
  };
  const port = (name: string, fallback: string) => {
    const value = env[name] ?? fallback;
    if (!/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > 65535) errors.add(name);
  };
  port("PORT", "5000");
  port("DB_PORT", "3306");
  try { getAllowedOrigins(env.CORS_ALLOWED_ORIGINS); }
  catch { errors.add("CORS_ALLOWED_ORIGINS"); }

  if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") {
    for (const name of ["DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME", "JWT_SECRET", "FRONTEND_URL", "EMAIL_USER"]) required(name);
    if (env.JWT_SECRET && Buffer.byteLength(env.JWT_SECRET) < 32) errors.add("JWT_SECRET");
    // Prevent accidental startup with a test schema synchronization flag.
    if (env.DB_SYNCHRONIZE === "true") errors.add("DB_SYNCHRONIZE");
    try {
      const url = new URL(env.FRONTEND_URL || "");
      if (url.protocol !== "https:" || url.origin !== env.FRONTEND_URL ||
          !getAllowedOrigins(env.CORS_ALLOWED_ORIGINS).has(url.origin)) errors.add("FRONTEND_URL");
    } catch { errors.add("FRONTEND_URL"); }
    const email = /^[^@\s,<>]+@[^@\s,<>]+\.[^@\s,<>]+$/i;
    if (!email.test(env.EMAIL_USER || "")) errors.add("EMAIL_USER");
    if (env.NODE_ENV === "production") {
      if (env.MAIL_TRANSPORT === "resend") {
        if (!env.RESEND_API_KEY?.trim().startsWith("re_")) errors.add("RESEND_API_KEY");
        if (!email.test(env.CONTACT_EMAIL_TO || "")) errors.add("CONTACT_EMAIL_TO");
      } else if (env.MAIL_TRANSPORT === "sendgrid") {
        if (!env.SENDGRID_API_KEY?.startsWith("SG.")) errors.add("SENDGRID_API_KEY");
      } else errors.add("MAIL_TRANSPORT");
    } else if (env.MAIL_TRANSPORT !== "staging-smtp") errors.add("MAIL_TRANSPORT");
  }
  if (errors.size) throw new Error("Invalid runtime configuration: " + [...errors].sort().join(", "));
}

if (require.main === module) {
  try { validateRuntime(process.env); console.log("Runtime configuration validated (no values displayed)."); }
  catch (error) { console.error((error as Error).message); process.exitCode = 1; }
}
