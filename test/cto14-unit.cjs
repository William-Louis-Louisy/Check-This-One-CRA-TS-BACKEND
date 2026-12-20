"use strict";
const { test } = require("node:test");
const a = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { AbuseBudget, createAbuseProtection } = require("../build/src/middlewares/abuse-protection");
const { apiErrorHandler } = require("../build/src/middlewares/api-error");
const { validateRuntime } = require("../build/src/config/runtime");
const { requireTrustedBrowserOrigin } = require("../build/src/middlewares/trusted-origin");
const rule = (key, max=2, window=10000) => ({key,max,window});

test("quota expires with monotonic time and retry rounds up", () => {
  let now=0;
  const b=new AbuseBudget(12,()=>now);
  a.equal(b.consume([rule("one")]),0);
  a.equal(b.consume([rule("one")]),0);
  now=1001;
  a.equal(b.consume([rule("one")]),9);
  now=10000;
  a.equal(b.consume([rule("one")]),0);
});
test("atomic multi-quota denial does not consume other quota",()=>{
  const b=new AbuseBudget(12,()=>0);
  a.equal(b.consume([rule("recipient",1),rule("global")]),0);
  a.equal(b.consume([rule("recipient",1),rule("global")]),10);
  a.equal(b.consume([rule("other",1),rule("global")]),0);
  a.equal(b.consume([rule("third",1),rule("global")]),10);
  a.equal(b.consume([rule("third",1)]),0);
});
test("bounded store denies new keys without evicting existing counters",()=>{
  let now=0;
  const b=new AbuseBudget(2,()=>now);
  for(const key of ["one","two"]) a.equal(b.consume([rule(key,1)]),0);
  a.equal(b.consume([rule("new")]),60);
  a.equal(b.consume([rule("one",1)]),10);
  now=10001;
  a.equal(b.consume([rule("new")]),0);
});
test("environment validates production mode and suppresses raw values",()=>{
  const good={
    NODE_ENV:"production",PORT:"80",DB_HOST:"fixture",DB_USER:"fixture",DB_PASSWORD:"fixture",
    DB_NAME:"fixture",JWT_SECRET:"x".repeat(32),FRONTEND_URL:"https://checkthisone.vercel.app",
    EMAIL_USER:"sender@example.test",CONTACT_EMAIL_TO:"contact@example.test",
    MAIL_TRANSPORT:"resend",RESEND_API_KEY:"re_fixture_only"
  };
  a.doesNotThrow(()=>validateRuntime(good));
  for (const [name,value] of [
    ["PORT","99999"],["DB_PORT","0"],["DB_HOST",""],["DB_PASSWORD",""],["JWT_SECRET","short"],
    ["FRONTEND_URL","http://unknown.example.test/private"],["CORS_ALLOWED_ORIGINS","https://secret.example.test/path"],
    ["MAIL_TRANSPORT","fixture"],["DB_SYNCHRONIZE","true"],["RESEND_API_KEY","synthetic-private-value"],
    ["CONTACT_EMAIL_TO","broken"],["EMAIL_USER","broken"]
  ]) a.throws(()=>validateRuntime({...good,[name]:value}),e=>e.message.includes(name)&&(!value || !e.message.includes(value)));
  a.doesNotThrow(()=>validateRuntime({NODE_ENV:"test",PORT:"80"}));
  a.doesNotThrow(()=>validateRuntime({...good,MAIL_TRANSPORT:"sendgrid",SENDGRID_API_KEY:"SG.fixture"}));
});
test("HTTP anti-abuse limits before controller, independent of forwarded headers", async()=>{
  let now=0;
  const app=express(), counts={};
  app.set("trust proxy",false);
  app.use(requireTrustedBrowserOrigin);
  createAbuseProtection(new AbuseBudget(20000,()=>now)).install(app);
  app.use(express.json());
  const synthetic=(route,status)=> (req,res)=>{
    counts[route]=(counts[route]||0)+1;
    res.status(typeof status==="function"?status(req):status).json({message:"fixture"});
  };
  for (const [route,status] of [["login",r=>r.body.password==="correct"?200:401],["register",200],["reset-password",200],["reset-password/confirm",400],["contact",200]])
    app.post("/"+route,synthetic(route,status));
  app.get("/session",synthetic("session",401));
  app.get("/users/check-email-availability",synthetic("availability",200));
  app.use(apiErrorHandler);
  const srv=app.listen(0,"127.0.0.1");
  await once(srv,"listening");
  const base="http://127.0.0.1:"+srv.address().port;
  const send=(path,body,headers={})=>fetch(base+path,{
    method:body===undefined?"GET":"POST",
    headers:{"Content-Type":"application/json",Origin:"https://checkthisone.vercel.app",...headers},
    body:body===undefined?undefined:JSON.stringify(body)
  });
  const denied=async(r,seconds)=>{
    a.equal(r.status,429);
    a.equal(r.headers.get("cache-control"),"no-store");
    a.equal(Number(r.headers.get("retry-after")),seconds);
    a.deepEqual(await r.json(),{message:"Too many requests. Please try again later."});
  };
  const contact=(email)=>({email,subject:"Hi",message:"Synthetic"});
  const reset=(email)=>({email});
  try {
    a.equal((await send("/contact",contact("a@example.test"),{Origin:"https://untrusted.example.test"})).status,403);
    a.equal((await send("/contact",{email:"a@example.test",subject:"x",message:"x".repeat(150000)})).status,413);
    a.equal((await send("/contact",{email:"a@example.test",subject:"",message:"x"})).status,400);
    for(let i=0;i<3;i++) a.equal((await send("/CONTACT/",contact("A@example.test"),{"X-Forwarded-For":"192.0.2."+i})).status,200);
    await denied(await send("/contact",contact("a@example.test"),{"X-Forwarded-For":"198.51.100.55"}),3600);
    a.equal(counts.contact,3);
    for(let i=0;i<3;i++) a.equal((await send("/reset-password",reset("r@example.test"))).status,200);
    await denied(await send("/reset-password",reset("R@example.test ")),3600);
    a.equal(counts["reset-password"],3);
    for(let i=0;i<12;i++) a.equal((await send("/login",{email:"é@example.test",password:"bad"},{"X-Forwarded-For":"192.0.2."+i})).status,401);
    await denied(await send("/login",{email:"E@example.test",password:"bad"}),600);
    a.equal((await send("/login",{email:"other@example.test",password:"correct"})).status,200);
    for(let i=0;i<25;i++) a.equal((await send("/login",{email:"other@example.test",password:"correct"})).status,200);
    for(let i=0;i<5;i++) a.equal((await send("/register",{email:"new@example.test",user_name:"fixture",password:"correct"})).status,200);
    await denied(await send("/register",{email:"NEW@example.test",user_name:"fixture",password:"correct"}),3600);
    a.equal((await send("/session")).status,401);
    for(let i=0;i<297;i++) a.equal((await send("/users/check-email-availability")).status,200);
    for(let i=0;i<3;i++) a.equal((await send("/users/check-email-availability")).status,200);
    await denied(await send("/users/check-email-availability"),60);
    now=3600001;
    a.equal((await send("/contact",contact("a@example.test"))).status,200);
    a.equal((await send("/reset-password",reset("r@example.test"))).status,200);
    a.equal((await send("/login",{email:"e@example.test",password:"correct"})).status,200);
    a.equal((await send("/register",{email:"new@example.test",user_name:"fixture",password:"correct"})).status,200);
    // Aggregate contact cap with distinct accounts; same per-recipient key is not the only control.
    for(let i=0;i<14;i++) a.equal((await send("/contact",contact("sender"+i+"@example.test"))).status,200);
    await denied(await send("/contact",contact("extra@example.test")),3600);
  } finally { srv.closeAllConnections(); await new Promise(resolve=>srv.close(resolve)); }
});
