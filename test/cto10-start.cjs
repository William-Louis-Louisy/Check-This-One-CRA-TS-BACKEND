"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");

module.exports = async function checkRuntime() {
  const net = createServer().listen(0,"127.0.0.1");
  await once(net,"listening");
  const port = net.address().port;
  await new Promise(resolve=>net.close(resolve));
  // Copy only loopback database settings, no app credentials.
  const env = {
    PATH:process.env.PATH,TZ:"UTC",NODE_ENV:"production",PORT:String(port),
    DB_HOST:"127.0.0.1",DB_PORT:process.env.DB_PORT,DB_NAME:"cto_security_test",
    DB_USER:"cto10_lab",DB_PASSWORD:process.env.DB_PASSWORD,
    JWT_SECRET:randomBytes(32).toString("hex"),MAIL_TRANSPORT:"resend",RESEND_API_KEY:"re_fixture_only",
    EMAIL_USER:"sender@example.test",CONTACT_EMAIL_TO:"contact@example.test",
    FRONTEND_URL:"https://checkthisone.vercel.app"
  };
  const proc=spawn(process.execPath,["build/src/app.js"],{env,stdio:["ignore","ignore","ignore"]});
  const exit=once(proc,"exit");
  try {
    let checked=false;
    for (let i=0;i<60;i++) {
      if (proc.exitCode!==null) break;
      try {
        const res=await fetch(`http://127.0.0.1:${port}/lists/getMostLiked`,{signal:AbortSignal.timeout(600)});
        assert.equal(res.status,200);
        assert(Array.isArray(await res.json()));
        const auth=await fetch(`http://127.0.0.1:${port}/session`,{signal:AbortSignal.timeout(600)});
        assert.equal(auth.status,401);
        assert.match(auth.headers.get("content-type"),/json/);
        checked=true;
        break;
      } catch(e) {
        if (e instanceof assert.AssertionError) throw e;
        await new Promise(resolve=>setTimeout(resolve,125));
      }
    }
    assert(checked,"The compiled production process must start normally against the fixture");
    console.log("CTO10 START: Node compiled entrypoint and public/auth routes confirmed.");
  } finally { proc.kill(); await exit; }
};
