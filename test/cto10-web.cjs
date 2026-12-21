"use strict";
const assert = require("node:assert/strict");
const { chromium } = require(process.env.CTO10_BROWSER_MODULE || "playwright");
const fs = require("node:fs/promises");
const pathLib = require("node:path");
const fixtureRoot = process.env.CTO_WEB_ROOT ? pathLib.resolve(process.env.CTO_WEB_ROOT) : null;
if (process.env.CI && !fixtureRoot) throw new Error("CI browser verification requires local frontend dist");
const staticBase = "https://checkthisone.vercel.app";
const localBase = "http://localhost:3000";
const knownHtml = new Set(["/login", "/browseLists", "/userLists", "/"]);
const safeStatic = /^(?:\/assets\/[\w.-]+|\/[\w.-]+\.(?:png|svg|ico|webp|json|woff2?))$/;

module.exports = async function checkWeb({ base, listId, email, password }) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9][0-9]+$/);
  const browser = await chromium.launch({
    executablePath: process.env.CTO10_CHROMIUM || undefined,
    headless: true,
    args: ["--disable-background-networking"],
  });
  const failures = [];
  let step = "initialisation";
  const trace = [];
  let page;
  try {
    const context = await browser.newContext({ locale:"fr-FR", serviceWorkers:"block" });
    await context.route("**/*", async r => {
      const url = new URL(r.request().url());
      if (url.origin !== localBase) return r.abort("blockedbyclient");
      const req = r.request();
      const method = req.method();
      if (url.pathname.startsWith("/api/")) {
        const headers = await req.allHeaders();
        for (const header of ["host","connection","content-length","accept-encoding","transfer-encoding"]) delete headers[header];
        trace.push(req.method() + " " + url.pathname);
        const response = await fetch(base + url.pathname.slice(4) + url.search, {
          method, headers, body:req.postDataBuffer() || undefined, redirect:"error", signal:AbortSignal.timeout(7000)
        });
        trace.push("HTTP " + response.status);
        const responseHeaders = Object.fromEntries([...response.headers].filter(([key]) =>
          !["content-length","content-encoding","connection","transfer-encoding"].includes(key)));
        return r.fulfill({status:response.status,headers:responseHeaders,body:Buffer.from(await response.arrayBuffer())});
      }
      // Only public static files from the exact published client. Nothing
      // from the browser, including users, cookies or TMDB, is sent there.
      if (method !== "GET") return r.abort("blockedbyclient");
      if (url.pathname !== '/service-worker.js' && (knownHtml.has(url.pathname) ||
        /^\/list(?:Details|Edition)\/\d+$/.test(url.pathname) || safeStatic.test(url.pathname))) {
        if (fixtureRoot) {
          const relative = knownHtml.has(url.pathname) || /^\/list(?:Details|Edition)\/\d+$/.test(url.pathname)
            ? "index.html" : url.pathname.slice(1);
          const target=pathLib.resolve(fixtureRoot,relative);
          assert(target.startsWith(fixtureRoot+pathLib.sep));
          const mime=target.endsWith(".js")?"application/javascript":target.endsWith(".css")?"text/css":target.endsWith(".html")?"text/html":"application/octet-stream";
          try { return r.fulfill({status:200,contentType:mime,body:await fs.readFile(target)}); }
          catch { return r.fulfill({status:404,body:"not found"}); }
        }
        try {
          const response = await fetch(staticBase + url.pathname, {method:"GET",redirect:"error",signal:AbortSignal.timeout(15000)});
          return r.fulfill({status:response.status,contentType:response.headers.get("content-type") ?? undefined,
            body:Buffer.from(await response.arrayBuffer())});
        } catch { return r.abort("failed"); }
      }
      return r.abort("blockedbyclient");
    });
    page = await context.newPage();
    page.on("pageerror", e=>failures.push(e.name));
    const api = (path, method, status) => page.waitForResponse(r => {
      const u = new URL(r.url());
      return u.origin === localBase && u.pathname.startsWith("/api" + path) &&
        r.request().method() === method && r.status() === status;
    }, {timeout:14000});
    const navigate = path => page.goto(localBase+path, {waitUntil:"domcontentloaded",timeout:14000});

    step = "connexion";
    await navigate("/login");
    await page.locator("input[type=email]").fill(email);
    await page.locator("input[type=password]").fill(password);
    const actions = page.getByRole("button", {name:/^(se connecter|connexion|log in|login|sign in|connect)$/i});
    trace.push("Actions visibles : " + JSON.stringify(await page.getByRole("button").allTextContents()));
    await Promise.all([api("/login","POST",200),actions.first().click({timeout:8000})]);
    await page.waitForURL(u=>u.pathname!=="/login",{timeout:14000});

    step = "catalogue des listes";
    await Promise.all([api("/lists/getAllListsFiltered","POST",200),navigate("/browseLists")]);
    await page.getByText("Ciné %_ LOT", {exact:true}).first().waitFor({timeout:14000});
    step = "détail public";
    await Promise.all([api(`/list/getById/${listId}/`,"GET",200),navigate(`/listDetails/${listId}`)]);
    await page.getByText("Ciné %_ LOT", {exact:true}).first().waitFor({timeout:14000});
    step = "session sur page privée";
    await Promise.all([api("/session","GET",200),api("/lists/getByUserId/","GET",200),navigate("/userLists")]);
    await page.getByText("Ciné %_ LOT", {exact:true}).first().waitFor({timeout:14000});
    step = "édition d’une liste";
    await Promise.all([api(`/list/getById/${listId}/`,"GET",200),navigate(`/listEdition/${listId}`)]);
    await page.locator('input[value="Ciné %_ LOT"]').fill("Titre modifié dans la recette CTO10", {timeout:8000});
    trace.push("Actions édition : " + JSON.stringify(await page.getByRole("button").allTextContents()));
    const save = page.getByRole("button", {name:/enregistrer|sauvegarder|mettre à jour|save|update|valider/i});
    await Promise.all([api(`/list/update/${listId}`,"PUT",200),save.first().click({timeout:8000})]);
    step = "relecture de la liste modifiée";
    await navigate(`/listDetails/${listId}`);
    await page.getByText("Titre modifié dans la recette CTO10",{exact:true}).first().waitFor({timeout:14000});
    step = "validation finale";
    assert.deepEqual(failures, []);
    console.log("CTO10 WEB: connexion, recherche, détail, listes personnelles et édition sur le client Vite publié (API isolée).");
  } catch (error) {
    const alert = await page?.locator("[role=alert]").allTextContents().catch(() => []);
    throw new Error(`Recette web (${step}) : ${error.message} [${trace.join("; ")}] Alerts: ${alert?.join("; ")}`);
  } finally { await browser.close(); }
};
