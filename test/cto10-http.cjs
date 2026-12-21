"use strict";
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const {assertResponse,matchOperation,spec} = require("./contracts/verify.cjs");
const coveredOperations=new Set();
const successfulOperations=new Set();
const mysql = require("mysql2/promise");

// Fail closed: never run tests against any existing/non-loopback database.
const config = process.env;
if (config.DB_HOST !== "127.0.0.1" || config.DB_NAME !== "cto_security_test" ||
    !config.DB_PORT || config.DB_PORT === "3306" || config.DB_USER !== "cto10_lab" || !config.DB_PASSWORD) {
  throw new Error("Provide an empty, disposable local MySQL database on a non-default port.");
}
config.NODE_ENV = "test";
config.DB_SYNCHRONIZE = "true";
config.JWT_SECRET = randomBytes(32).toString("hex");
config.MAIL_TRANSPORT = "fixture";
config.SENDGRID_API_KEY = "SG.fixture";
config.FRONTEND_URL = "http://localhost:3000";
config.EMAIL_USER = "sender@example.test";
delete config.RESEND_API_KEY;
delete config.SMTP_HOST;
const mail = require("../build/src/middlewares/NodeMailerConfig").default;
const messages = [];
mail.send = async (message) => {
  assert.match(message.to, /@example\.test$/);
  messages.push(message);
};
const { dataSource } = require("../build/src/database/data-source");
const { createApp } = require("../build/src/http-app");
const { User } = require("../build/src/models/user.model");
const { List } = require("../build/src/models/list.model");
const { Tag } = require("../build/src/models/tag.model");
let n = 0;
async function main() {
  const connection = await mysql.createConnection({
    host: config.DB_HOST, port: Number(config.DB_PORT), database: config.DB_NAME,
    user: config.DB_USER, password: config.DB_PASSWORD,
  });
  let version;
  try {
    version = (await connection.query("SELECT VERSION() AS v"))[0][0].v;
    assert.equal(version, "5.7.44");
    assert.equal((await connection.query("SHOW TABLES"))[0].length, 0, "Fixture database must be empty");
  } finally { await connection.end(); }

  await dataSource.initialize();
  let server;
  try {
    await require("./cto11-migrations.cjs")(dataSource);
    server = createApp().listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = (path, status, auth) => request("GET", path, status, undefined, auth);
    async function request(method, path, status, body, auth, headers = {}, raw = false) {
      const r = await fetch(base + path, {
        method, redirect: "error", signal: AbortSignal.timeout(7000),
        headers: {
          Origin: "http://localhost:3000",
          ...(auth ? {Cookie: auth.cookie, "X-CSRF-Token": auth.csrf} : {}),
          ...(body !== undefined ? {"Content-Type": "application/json"} : {}),
          ...headers
        },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body)
      });
      const json = await r.json();
      assert.equal(r.status, status, `${method} ${path.split("?")[0]}: ${JSON.stringify(json)}`);
      assert.match(r.headers.get("content-type"), /application\/json/);
      assertResponse(method,path,r.status,json,r.headers);
      const op=matchOperation(method,path).operation.operationId;
      coveredOperations.add(op);
      if(r.status===200)successfulOperations.add(op);
      n++;
      return { json, headers:r.headers };
    }
    const password = "Fixture123!";
    const aliceInput = {user_name: "AliceFixture", email: "alice@example.test", password};
    const bobInput = {user_name: "BobFixture", email: "bob@example.test", password};
    const adminInput = {user_name: "AdminFixture", email: "admin@example.test", password};
    const register = (body, status = 200) => request("POST", "/register", status, body);
    const alice = (await register({...aliceInput, role:"admin"})).json.user;
    const bob = (await register(bobInput)).json.user;
    const admin = (await register(adminInput)).json.user;
    assert.equal(alice.role, "user");
    await dataSource.getRepository(User).update(admin.id, {role:"admin"});
    await register({...aliceInput, email:"new@example.test"}, 409);
    await register({...aliceInput, user_name:"NewFixture"}, 409);
    await register({...aliceInput, user_name: []}, 400);
    await request("POST", "/login", 400, "{not-json", undefined, {}, true);
    await request("POST", "/login", 415, "text", undefined, {"Content-Encoding":"unsupported"}, true);
    assert.match((await get("/session", 401)).headers.get("cache-control"), /private, no-store/);
    async function login(input) {
      const r = await request("POST", "/login", 200, {email:input.email, password:input.password});
      assert.match(r.headers.get("set-cookie"), /HttpOnly/i);
      return {cookie:r.headers.get("set-cookie").split(";")[0], csrf:r.json.csrfToken};
    }
    for (const bad of [{email:"unknown@example.test",password}, {...aliceInput,password:"wrong"}]) {
      const {json} = await request("POST", "/login", 401, bad);
      assert.equal(json.message, "Invalid email or password");
    }
    const a = await login(aliceInput);
    const b = await login(bobInput);
    const root = await login(adminInput);
    const repo = dataSource.getRepository(User);
    const findOne = repo.findOne;
    let lookups=0;
    repo.findOne=async function(...args) {lookups++; return findOne.apply(this,args);};
    try {
      assert.match((await get("/session", 200, a)).headers.get("cache-control"), /private, no-store/);
      assert.equal(lookups,1,"Session restoration reuses the already authorized user lookup");
    } finally {repo.findOne=findOne;}
    await get("/users/getAll", 403, a);
    await get("/users/getAll", 200, root);
    await request("PUT", `/update/${bob.id}`, 403, {city:"Lyon"}, a);
    await request("PUT", `/update/${alice.id}`, 200, {city:"Lyon",catchline:null,role:"admin"}, a);
    assert.equal((await get("/session", 200, a)).json.user.role, "user");
    await get("/user/123letters", 400);
    await get("/users/check-username-availability?user_name=AliceFixture", 200);
    await get("/users/check-email-availability?email=a&email=b", 400);
    await get("/users/check-email-availability?email=fixture%40example.test",200);
    const publicProfile=(await get(`/user/${alice.id}`,200)).json.user;
    assert(!("email" in publicProfile)&&!("role" in publicProfile));
    assert.equal((await get(`/user/${alice.id}`,200,a)).json.user.email,aliceInput.email);
    await get(`/user/${alice.id}/stats`,200);
    await get(`/user/${alice.id}/badges`,200);

    const badge = {name:"Débutant",name_en:"Newbie",description:"Un",description_en:"One",icon:"star"};
    await request("POST","/badge",403,badge,a);
    const badgeId = (await request("POST","/badge",200,badge,root)).json.badge.id;
    assert.equal(badgeId,1);
    await request("PUT",`/badge/${badgeId}`,400,{...badge,id:badgeId+10},root);
    await request("PUT",`/badge/${badgeId}`,200,{...badge,id:String(badgeId)},root);
    await request("POST","/badge",409,badge,root);
    await request("DELETE","/badge/999",404,undefined,root);
    await get("/badges",200);
    const unusedBadge=(await request("POST","/badge",200,{...badge,name:"Fixture-only badge",name_en:"Fixture-only English"},root)).json.badge.id;
    await request("DELETE",`/badge/${unusedBadge}`,200,undefined,root);
    // Verify the admin HTTP contract without launching unbounded asynchronous work.
    const badgeServices=require("../build/src/services/badge.services");
    const verifyBadges=badgeServices.checkAllBadgesForAllUsers;
    let scheduled=0;
    badgeServices.checkAllBadgesForAllUsers=async()=>{scheduled++;};
    try {
      await request("POST","/check-badges",403,undefined,a);
      await request("POST","/check-badges",200,undefined,root);
      assert.equal(scheduled,1);
    } finally {badgeServices.checkAllBadgesForAllUsers=verifyBadges;}

    const createPath = `/list/create/${alice.id}`;
    const tags = [{name:"Drama",name_fr:"Drame"},{name:"Émotion",name_fr:"Émotion"}];
    const sample = {title:"Ciné %_ LOT",description:"Première liste",tags};
    await request("POST",createPath,401,sample);
    await request("POST",createPath,403,sample,{...a,csrf:""});
    await request("POST",createPath,400,{...sample,tags:{}},a);
    await request("POST",createPath,200,sample,a);
    const list = await dataSource.getRepository(List).findOneByOrFail({title:sample.title});
    const tagRows = await dataSource.getRepository(Tag).find();
    assert.equal(tagRows.length,2);
    const notifications = (await get(`/user/${alice.id}/notifications/unseen`,200,a)).json.notifications;
    assert.equal(notifications.length,1);
    await request("PUT",`/user/${alice.id}/notification/${notifications[0].id}`,200,undefined,a);
    await request("PUT",`/user/${alice.id}/notification/999`,404,undefined,a);
    await request("PUT",`/list/update/${list.id}`,400,{...sample,privacy:"friends"},a);
    await request("PUT",`/list/update/${list.id}`,200,{...sample,privacy:"private"},a);
    await get(`/list/getById/${list.id}/user/undefined`,404);
    await get(`/list/getById/${list.id}/user/${bob.id}`,404,b);
    await get(`/list/getById/${list.id}/user/${alice.id}`,200,a);
    await request("PUT",`/list/update/${list.id}`,200,{...sample,privacy:"public"},a);

    const addPath = `/${list.id}/content`;
    const media = {provider_id:124834,type:"show",title:"Heartstopper",poster_path:"/fixture.jpg",source:"tmdb"};
    await request("PUT",addPath,400,{...media,type:"podcast"},a);
    await request("PUT",addPath,200,media,a);
    await request("PUT",addPath,200,media,a);
    await request("PUT",addPath,200,{...media,type:"movie",title:"Fixture film"},a);
    assert.equal((await get("/lists/getCountByProviderId/124834?type=show&source=tmdb",200)).json.count,1);
    assert.equal((await get("/lists/getCountByProviderId/124834?type=movie&source=tmdb",200)).json.count,1);
    await get("/lists/getCountByProviderId/124834?type=movie&type=show",400);
    const rows = (await get(addPath,200)).json.content;
    assert.equal(rows.length,2);
    const show = rows.find(x => x.type === "show");
    const film = rows.find(x => x.type === "movie");
    await request("PUT",`/content/${show.id}/seen/${alice.id}`,200,undefined,a);
    await request("PUT",`/content/999/seen/${alice.id}`,404,undefined,a);
    await request("DELETE",`${addPath}/${film.id}`,200,undefined,a);
    await request("DELETE",`${addPath}/${film.id}`,404,undefined,a);
    assert.equal((await get(addPath,200)).json.content[0].id,show.id);
    await request("DELETE",`/content/${film.id}`,200,undefined,root);
    await get("/lists/getByProviderId/124834?type=show&source=tmdb",200);

    // Search with a multi-tag match, a different tag, a private match,
    // a literal wildcard, and enough results to cross a page boundary.
    const lists = dataSource.getRepository(List);
    for (let i=0;i<11;i++) {
      await lists.save({title:`Ciné %_ LOT ${i}`,description:"Fixture",creator_id:alice.id,
        privacy:"public",creation_date:new Date("2000-01-01"),likes:0,tags:tagRows,type:"show"});
    }
    for (const [title, privacy, assigned] of [
      ["Ciné %_ LOT false","public",[tagRows[0]]],
      ["Ciné %_ LOT private","private",tagRows],
      ["Ciné X LOT wildcard","public",tagRows],
    ]) await lists.save({title,description:"Fixture",creator_id:alice.id,privacy,
      creation_date:new Date("2000-01-01"),likes:0,tags:assigned,type:"show"});
    const search = "/lists/getAllListsFiltered?title=" + encodeURIComponent("CINÉ %_ LOT");
    await request("POST",search+"&page=1x",400,{tags:["Drama"]});
    await request("POST",search+"&limit=1000",400,{tags:["Drama"]});
    await request("POST",search+"&page=1&page=2",400,{tags:["Drama"]});
    await request("POST",search+"&paginate=maybe",400,{tags:["Drama"]});
    await request("POST",search,400,{tags:{name:"Drama"}});
    const filter = {tags:["Drama","Émotion","Émotion"]};
    const p1 = (await request("POST",search+"&page=1",200,filter)).json;
    const p2 = (await request("POST",search+"&page=2",200,filter)).json;
    const p3 = (await request("POST",search+"&page=3",200,filter)).json;
    assert.equal(p1.totalPages,2,"Accented title and tag search: two pages expected");
    assert.equal(p2.totalPages,2);
    assert.equal(p3.totalPages,2);
    assert.deepEqual([p1.lists.length,p2.lists.length,p3.lists.length],[10,2,0]);
    assert.equal(new Set([...p1.lists,...p2.lists].map(l=>l.id)).size,12);
    assert(p1.lists.every(l=>l.tags.length===2 && l.qrCodeDataURL.startsWith("data:image/png")));
    const all = (await request("POST",search+"&paginate=false",200,filter)).json;
    assert.equal(all.lists.length,12);
    assert.equal(all.totalPages,1);
    await get(`/lists/getByUserId/${alice.id}?page=1&limit=10`,200);
    await get(`/lists/getByUserId/${alice.id}?page=0`,400);
    await request("PUT",`/list/${list.id}/like/${bob.id}`,200,undefined,b);
    assert.equal((await get(`/user/${bob.id}/lists?limit=10`,200,b)).json.lists[0].id,list.id);
    await get("/lists/getMostLiked",200);
    await get("/lists/getTotalLikes",200);
    await get(`/list/${list.id}/likes`,200);
    await get("/lists/getAllPublic",200);
    await get("/lists/getAll",200,root);
    const removable=await lists.findOneByOrFail({title:"Ciné X LOT wildcard"});
    await request("DELETE",`/list/${removable.id}`,200,undefined,a);
    await get(`/lists/getByUserId/${alice.id}?paginate=false`,200,a);

    await request("POST","/contact",400,{email:"bad",subject:"test",message:"test"});
    await request("POST","/contact",200,{email:alice.email,subject:"Fixture",message:"Fixture"});
    const unknownReset = (await request("POST","/reset-password",200,{email:"unknown@example.test",lang:"fr"})).json;
    assert.equal(messages.length,1);
    const knownReset = (await request("POST","/reset-password",200,{email:alice.email,lang:"fr"})).json;
    assert.deepEqual(knownReset,unknownReset);
    assert.equal(messages.length,2);
    const token = messages[1].text.match(/reset-password\/([a-f0-9]{64})/)[1];
    await request("POST","/reset-password/confirm",200,{token,password:"Fixture456!"});
    await request("POST","/reset-password/confirm",400,{token,password:"Fixture456!"});
    assert.match((await get("/session",401,a)).headers.get("cache-control"), /private, no-store/);
    const newSession = await login({...aliceInput,password:"Fixture456!"});
    await request("POST","/logout",200,undefined,newSession);
    assert.match((await get("/session",401,newSession)).headers.get("cache-control"), /private, no-store/);

    await require("./cto10-start.cjs")();

    if (config.CTO10_WEB === "1") {
      await require("./cto10-web.cjs")({base,listId:list.id,email:alice.email,password:"Fixture456!"});
    }

    // CTO-14: real controllers and real fixture DB, mail still captured locally.
    const throttled = async (path, body, headers = {}) => {
      const result = await request("POST", path, 429, body, undefined, headers);
      assert.match(result.headers.get("retry-after"), /^[1-9][0-9]*$/);
      assert.equal(result.headers.get("cache-control"), "no-store");
      assert.deepEqual(result.json, {message:"Too many requests. Please try again later."});
    };
    const repeatedContact = {email:alice.email,subject:"Fixture repeat",message:"Synthetic only"};
    await request("POST","/contact",200,repeatedContact);
    await request("POST","/contact",200,repeatedContact);
    const contactCount = messages.length;
    await throttled("/CONTACT/",{...repeatedContact,email:alice.email.toUpperCase()},{"X-Forwarded-For":"192.0.2.45"});
    assert.equal(messages.length,contactCount);
    for(let i=0;i<2;i++) {
      const unknown=(await request("POST","/reset-password",200,{email:"unknown@example.test",lang:"fr"})).json;
      const known=(await request("POST","/reset-password",200,{email:alice.email,lang:"fr"})).json;
      assert.deepEqual(unknown,known);
    }
    const tokenQuery = () => dataSource.getRepository(User).createQueryBuilder("u")
      .addSelect("u.reset_password_token").where("u.id = :id",{id:alice.id}).getOne();
    const beforeBlockedReset = await tokenQuery();
    assert(beforeBlockedReset.reset_password_token);
    const resetCount = messages.length;
    await throttled("/reset-password",{email:"UNKNOWN@example.test"});
    await throttled("/reset-password",{email:alice.email.toUpperCase()},{"X-Forwarded-For":"198.51.100.45"});
    assert.equal(messages.length,resetCount);
    assert.equal((await tokenQuery()).reset_password_token,beforeBlockedReset.reset_password_token);
    for(let i=0;i<12;i++)
      await request("POST","/login",401,{email:"throttle-fixture@example.test",password:"bad"},undefined,{"X-Forwarded-For":"192.0.2."+i});
    await throttled("/LOGIN/",{email:"THROTTLE-fixture@example.test",password:"bad"},{"X-Forwarded-For":"198.51.100.1"});
    await get("/session",200,root);
    await get("/lists/getMostLiked",200);

    // Deliberate disconnect in the isolated lab: check both controller and auth paths.
    await dataSource.destroy();
    for (const route of ["/badges","/session"]) {
      const r = await get(route,500,root);
      assert.deepEqual(r.json,{message:"Internal server error"});
    }
    const expectedOperations=Object.values(spec.paths).flatMap(methods=>Object.values(methods).map(op=>op.operationId)).sort();
    assert.deepEqual([...coveredOperations].sort(),expectedOperations);
    assert.deepEqual([...successfulOperations].sort(),expectedOperations);
    console.log(`CTO19 HTTP: ${n} responses checked against MySQL ${version}; ${successfulOperations.size}/${expectedOperations.length} declared operations success contract. Mail captured; background badge start stubbed; no external sends.`);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}
main().catch(err => {console.error(err.message, (err.stack || "").split("\n").find(x => x.includes("cto10-http.cjs:"))); process.exitCode = 1;});
