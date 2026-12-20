"use strict";
const assert = require("node:assert/strict");
const {AddMediaIdentity1797469200000} = require("../build/src/migrations/1797469200000-AddMediaIdentity");
const {inspectMediaIdentities} = require("../build/src/services/media-identity-migration-check");

module.exports = async function checkMigrations(ds) {
  // Called exclusively after the integration runner verified an empty local
  // disposable database and constructed the synthetic schema. Never run this
  // helper as a standalone script or against an existing application schema.
  assert.equal(process.env.NODE_ENV,"test");
  assert.equal(process.env.DB_HOST,"127.0.0.1");
  assert.equal(process.env.DB_NAME,"cto_security_test");
  assert.equal(process.env.DB_USER,"cto10_lab");
  assert.notEqual(process.env.DB_PORT,"3306");
  assert.equal((await ds.query("SELECT DATABASE() AS n"))[0].n,"cto_security_test");
  assert.equal(Number((await ds.query("SELECT COUNT(*) AS n FROM `user`"))[0].n),0);
  assert.equal(Number((await ds.query("SELECT COUNT(*) AS n FROM content"))[0].n),0);
  const qr=ds.createQueryRunner();
  try {
    await qr.query("ALTER TABLE `user` DROP COLUMN role, DROP COLUMN session_version");
    await qr.query("INSERT INTO `user` (user_name,email,password) VALUES (?,?,?)",["migrationfixture","migration@example.test","not-a-live-password"]);
    await qr.query("INSERT INTO content (provider_id,title,poster_path,type,seen) VALUES (11,'One','/test.jpg','movie',0),(11,'Two','/test.jpg','movie',0),(22,'Unknown','/test.jpg','unknown',0)");
    assert.deepEqual(await inspectMediaIdentities(qr),{unmapped:1,duplicateGroups:1});
    await assert.rejects(new AddMediaIdentity1797469200000().up(qr),/preflight blocked/);
    const columns=await qr.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='content' AND COLUMN_NAME='identity_key'");
    assert.equal(columns.length,0);
    await qr.query("DELETE FROM content WHERE title IN ('One','Two','Unknown')");
    await qr.query("INSERT INTO content (provider_id,title,poster_path,type,seen) VALUES (11,'Film','/test.jpg','movie',0),(11,'Serie','/test.jpg','show',0)");
  } finally {await qr.release();}
  const applied=await ds.runMigrations({transaction:"none"});
  assert.deepEqual(applied.map(m=>m.name).sort(),[
    "AddMediaIdentity1797469200000","AddSessionVersion1794441601000","AddUserRole1794441600000"
  ].sort());
  assert.equal((await ds.runMigrations({transaction:"none"})).length,0);
  const user=(await ds.query("SELECT role, session_version FROM `user` WHERE user_name='migrationfixture'"))[0];
  assert.deepEqual({role:user.role,version:Number(user.session_version)},{role:"user",version:0});
  const ids=await ds.query("SELECT CONVERT(identity_key USING utf8mb4) AS k FROM content ORDER BY type");
  assert.deepEqual(ids.map(r=>r.k),["tmdb:movie:11","tmdb:show:11"]);
  await assert.rejects(ds.query("INSERT INTO content (provider_id,title,poster_path,type,seen) VALUES (11,'duplicate','/test.jpg','movie',0)"),e=>e.driverError?.code==="ER_DUP_ENTRY");
  await ds.query("DELETE FROM content WHERE title IN ('Film','Serie')");
  await ds.query("DELETE FROM `user` WHERE user_name='migrationfixture'");
  console.log("CTO11 MIGRATIONS: preflight, historical defaults, unique identity and idempotence validated.");
};
