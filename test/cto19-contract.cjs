"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const ts=require("typescript");
const z=require("zod");
const {spec,resolveSchema,assertResponse}=require("./contracts/verify.cjs");
const {input}=require("../build/src/validation/requests");

test("OpenAPI enumerates every live router method and authorization scope",()=>{
 const routes=new Map();
 for(const file of fs.readdirSync(path.resolve(__dirname,"../src/routes")).filter(f=>f.endsWith(".ts"))){
  const source=ts.createSourceFile(file,fs.readFileSync(path.resolve(__dirname,"../src/routes",file),"utf8"),ts.ScriptTarget.Latest,true);
  function visit(node){
   if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&
      /Router$/.test(node.expression.expression.getText(source))&&
      ["get","post","put","delete","patch"].includes(node.expression.name.text)&&ts.isStringLiteral(node.arguments[0])){
    const method=node.expression.name.text;
    const template=node.arguments[0].text.replace(/:([a-zA-Z_]+)/g,"{$1}");
    const handlers=node.arguments.slice(1).map(a=>a.getText(source)).join(" ");
    let access="public";
    if(handlers.includes("authenticate,")||node.arguments.some(a=>a.getText(source)==="authenticate")){
      access=handlers.includes("requireAdmin")?"admin":handlers.includes("requireSelfOrAdmin")?"self-or-admin":handlers.includes("requireListOwner")?"list-owner-or-admin":handlers.includes("requireSelf")?(handlers.includes("allowListRead")?"self-list-read":"self"):"authenticated";
    }else if(handlers.includes("optionalAuthenticate")){
      access=handlers.includes("allowListRead")?"list-read":"optional";
    }
    const key=`${method} ${template}`;
    assert(!routes.has(key),"Duplicate route "+key);
    routes.set(key,access);
   }
   ts.forEachChild(node,visit);
  }
  visit(source);
 }
 const docs=new Map(Object.entries(spec.paths).flatMap(([p,methods])=>Object.entries(methods).map(([m,o])=>[`${m} ${p}`,o["x-cto-access"]])));
 assert.deepEqual([...docs].sort(),[...routes].sort());
 assert.equal(routes.size,41);
});
test("OpenAPI cookie and csrf declarations match route safety and no bearer token",()=>{
 for(const [path,methods] of Object.entries(spec.paths)){
  for(const [method,o] of Object.entries(methods)){
   const templateParams=[...path.matchAll(/\{([^}]+)\}/g)].map(([,name])=>name).sort();
   assert.deepEqual(o.parameters.filter(p=>p.in==="path").map(p=>p.name).sort(),templateParams);
   assert(o.parameters.filter(p=>p.in==="path").every(p=>p.required));
   const required=!["public","optional","list-read"].includes(o["x-cto-access"]);
   const unsafe=!["get","head","options"].includes(method);
   if(required){
    assert(o.security.length>0&&o.security.every(s=>s.session||s.localSession));
    if(unsafe)assert(o.security.every(s=>"csrf" in s));
   }else if(o["x-cto-access"]==="public")assert.deepEqual(o.security,[]);
   assert(o.responses["200"]);
   for(const response of Object.values(o.responses))z.fromJSONSchema(resolveSchema(response.content["application/json"].schema));
  }
 }
 assert.equal(spec.components.securitySchemes.session.name,"__Host-cto_session");
 assert.equal(spec.components.securitySchemes.localSession.name,"cto_session");
 assert.equal(spec.components.securitySchemes.csrf.name,"X-CSRF-Token");
});
test("synthetic examples match real Zod request validators and documented schemas",()=>{
 for(const methods of Object.values(spec.paths))for(const op of Object.values(methods)){
  const json=op.requestBody?.content?.["application/json"];
  if(!json)continue;
  const name=json.schema.$ref.split("Input_")[1];
  const validator=name==="badgeUpdate"?input.badge:input[name];
  assert(validator.safeParse(json.example).success,name+" example rejected by source");
  assert(z.fromJSONSchema(resolveSchema(json.schema)).safeParse(json.example).success,name+" example rejected by document");
 }
});
test("contract rejects forbidden response properties and wrong status",()=>{
 assert.throws(()=>assertResponse("GET","/session",200,{user:{id:1,user_name:"fixture",email:"f@example.test",role:"user",password:"not allowed"},csrfToken:"a".repeat(64)},new Headers()),/does not match/);
 assert.throws(()=>assertResponse("GET","/session",201,{},new Headers()),/Undocumented/);
 assertResponse("GET","/session",401,{message:"Authentication required"},new Headers());
 assertResponse("POST","/LOGIN/",429,{message:"Too many requests."},new Headers({"retry-after":"1"}));
});
