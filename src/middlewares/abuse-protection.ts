import { createHmac, randomBytes } from "crypto";
import { Application, RequestHandler } from "express";
import express from "express";
import { performance } from "perf_hooks";
import { input, validateBody } from "../validation/requests";

const minute = 60_000;
const hour = 60 * minute;
type Rule = { key: string; max: number; window: number };
type Bucket = { count: number; expires: number };

// Per-process, bounded counters. Decisions for several quotas are atomic:
// a rejected recipient does not burn the overall mail allowance.
export class AbuseBudget {
  private buckets = new Map<string, Bucket>();
  private sweepAt = 0;
  constructor(private readonly capacity = 20_000, private readonly now = () => performance.now()) {}

  consume(rules: Rule[]): number {
    const now = this.now();
    if (now >= this.sweepAt || this.buckets.size >= this.capacity) {
      for (const [key, bucket] of this.buckets) {
        if (now >= bucket.expires) this.buckets.delete(key);
      }
      this.sweepAt = now + minute;
    }
    let retry = 0;
    let newKeys = 0;
    for (const rule of rules) {
      const bucket = this.buckets.get(rule.key);
      if (!bucket) newKeys++;
      if (bucket && now < bucket.expires && bucket.count >= rule.max) {
        retry = Math.max(retry, Math.ceil((bucket.expires - now) / 1000));
      }
    }
    if (retry) return retry;
    if (this.buckets.size + newKeys > this.capacity) return 60;
    for (const rule of rules) {
      const current = this.buckets.get(rule.key);
      const bucket = current && now < current.expires
        ? current : { count: 0, expires: now + rule.window };
      bucket.count++;
      this.buckets.set(rule.key, bucket);
    }
    return 0;
  }

  clear(key: string) { this.buckets.delete(key); }
}

// The production API has two paths (direct Nginx, Vercel -> Nginx).
// Do not treat caller-supplied forwarding headers as a client identity.
// Use endpoint-wide budgets and pseudonymous normalized account keys.
// An independently verified proxy/edge identity can add per-IP limits later.
export function createAbuseProtection(budget = new AbuseBudget()) {
  const salt = randomBytes(32);
  const accountKey = (route: string, value: string) =>
    route + ":" + createHmac("sha256", salt)
      .update(value.trim().normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase())
      .digest("hex");
  const rule = (key: string, max: number, window: number): Rule => ({ key, max, window });
  const denied = (seconds: number, res: Parameters<RequestHandler>[1]) => {
    res.setHeader("Retry-After", String(seconds));
    res.setHeader("Cache-Control", "no-store");
    return res.status(429).json({ message: "Too many requests. Please try again later." });
  };
  const gate = (route: string, max: number, window: number): RequestHandler => (_req, res, next) => {
    const retry = budget.consume([rule("ingress:" + route, max, window)]);
    if (retry) return denied(retry, res);
    next();
  };
  const keyed = (route: string, max: number, window: number, aggregate?: Rule[]): RequestHandler =>
    (req, res, next) => {
      const email: unknown = req.body?.email;
      if (typeof email !== "string" || email.length > 255 || !email.trim()) return next();
      const key = accountKey(route, email);
      const retry = budget.consume([rule(key, max, window), ...(aggregate || [])]);
      if (retry) return denied(retry, res);
      if (route === "login") {
        res.once("finish", () => { if (res.statusCode === 200) budget.clear(key); });
      }
      next();
    };

  function install(app: Application) {
    // Match using Express route semantics, including mixed case/trailing slash.
    // These limits are before the body parser and controller.
    const json = express.json({ limit: "128kb" });
    const form = express.urlencoded({ extended: true, limit: "128kb", parameterLimit: 50 });
    app.post("/login", gate("login", 240, minute), json, form, validateBody(input.login), keyed("login", 12, 10 * minute));
    app.post("/register", gate("register", 60, 10 * minute), json, form, validateBody(input.register),
      keyed("register", 5, hour));
    app.post("/reset-password", gate("reset", 60, 10 * minute), json, form, validateBody(input.resetRequest),
      keyed("reset", 3, hour, [rule("mail:reset:hour", 30, hour), rule("mail:reset:day", 60, 24 * hour)]));
    app.post("/reset-password/confirm", gate("reset-confirm", 120, 10 * minute), json, form);
    app.post("/contact", gate("contact", 60, 10 * minute), json, form, validateBody(input.contact),
      keyed("contact", 3, hour, [rule("mail:contact:hour", 15, hour), rule("mail:contact:day", 20, 24 * hour)]));
    app.get("/users/check-username-availability", gate("username", 300, minute));
    app.get("/users/check-email-availability", gate("email", 300, minute));
  }

  return { install };
}
