"use strict";
const {test} = require("node:test");
const a = require("node:assert/strict");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "fixture-only-session-secret";
const {input,readPagination,validateBadgeUpdate,validateIds,validateBody,validateMediaLookup} = require("../build/src/validation/requests");
const {mediaIdentity} = require("../build/src/services/media-identity");
const policy = require("../build/src/middlewares/authorization.policy");
const session = require("../build/src/middlewares/session");
const {ApiError,apiErrorHandler,asyncRoute} = require("../build/src/middlewares/api-error");
const {QueryFailedError}=require("typeorm");

const valid=(schema,payload)=>a.equal(schema.safeParse(payload).success,true);
const invalid=(schema,payload)=>a.equal(schema.safeParse(payload).success,false);
function invoke(mw,req) {
  let n=0,error;
  mw(req,{},e=>{n++;error=e});
  a.equal(n,1);
  return error;
}
const fields={title:"Ciné",description:"Un film"};
const badge={name:"N",name_en:"N",description:"D",description_en:"D",icon:"star"};
test("registration strips client-chosen role and ID",()=>{
  const result=input.register.parse({user_name:"fixture",email:"f@example.test",password:"Fixture123!",role:"admin",id:9});
  a.deepEqual(Object.keys(result).sort(),["email","password","user_name"]);
});
test("profile edits strip role and session fields",()=>{
  a.deepEqual(input.updateUser.parse({city:"Lyon",role:"admin",session_version:0}),{city:"Lyon"});
});
test("list creation accepts genuine tags and empty selection",()=>{
  valid(input.createList,{...fields,tags:[]});
  valid(input.createList,{...fields,tags:[{name:"Émotion",name_fr:"Émotion"}]});
});
test("list creation rejects invalid and too many tags",()=>{
  for(const tags of [null,{},["Drame"],Array.from({length:51},()=>({name:"x",name_fr:"x"}))])
    invalid(input.createList,{...fields,tags});
});
test("list update allows only public/private",()=>{
  for(const privacy of ["public","private"])valid(input.updateList,{...fields,privacy});
  for(const privacy of ["friends",true,null,{}])invalid(input.updateList,{...fields,privacy});
});
test("invalid account body returns safe validation error",()=>{
  const req={body:{email:{test:true},password:"x"}};
  a.equal(invoke(validateBody(input.login),req).status,400);
});
test("blank fields and arrays rejected",()=>{
  for(const email of [" ","",[],{}])invalid(input.login,{email,password:"pass"});
});
test("contact requires valid email and bounded text",()=>{
  invalid(input.contact,{email:"bad",subject:"x",message:"x"});
  invalid(input.contact,{email:"f@example.test",subject:"x",message:"x".repeat(10001)});
  valid(input.contact,{email:"f@example.test",subject:"x",message:"x"});
});
test("pagination defaults, offset and all supported sizes",()=>{
  a.deepEqual(readPagination({}),{limit:10,page:1,paginate:true,offset:0});
  for(const limit of [10,20,50,100])a.equal(readPagination({page:"3",limit:String(limit)}).offset,limit*2);
  a.equal(readPagination({paginate:"false"}).paginate,false);
});
test("invalid pagination is never silently coerced",()=>{
  for(const query of [{page:"0"},{page:"01"},{page:"1x"},{page:["1","2"]},{limit:"999"},{paginate:"maybe"},{page:"2147483648"}])
    a.throws(()=>readPagination(query),e=>e instanceof ApiError&&e.status===400);
});
test("resource IDs reject suffix, decimal, zero, extreme and arrays",()=>{
  for(const id of ["1x","1.2","0","01","2147483648",["1"],null])
    a.equal(invoke(validateIds("id"),{params:{id}}).status,400);
  a.equal(invoke(validateIds("id"),{params:{id:"2147483647"}}),undefined);
});
test("badge body ID is optional or must equal URL ID",()=>{
  for(const id of [1,"1",undefined]){
    const req={params:{id:"1"},body:{...badge,id}};
    a.equal(invoke(validateBadgeUpdate,req),undefined);
    a.deepEqual(req.body,badge);
  }
  a.equal(invoke(validateBadgeUpdate,{params:{id:"1"},body:{...badge,id:2}}).status,400);
});
test("film and series sharing ID remain distinct",()=>{
  a.equal(mediaIdentity("movie",1).key,"tmdb:movie:1");
  a.equal(mediaIdentity("show",1).key,"tmdb:show:1");
  a.notEqual(mediaIdentity("movie",1).key,mediaIdentity("show",1).key);
});
test("YouTube and podcast identifiers are not conflated",()=>{
  a.equal(mediaIdentity("youtube","12345678901").key,"youtube:youtube:12345678901");
  a.equal(mediaIdentity("podcast","12345678901").key,"apple-podcasts:podcast:12345678901");
});
test("invalid media ID and source are rejected before repository access",()=>{
  for(const args of [["movie","1x"],["movie",1,"youtube"],["podcast","a"],["youtube","a b"],["show",2147483648],["__proto__",1]])
    a.throws(()=>mediaIdentity(...args));
  a.equal(invoke(validateMediaLookup,{params:{id:"1"},query:{type:["show","movie"]}}).status,400);
  a.equal(invoke(validateMediaLookup,{params:{id:"1"},query:{type:"show",source:"tmdb"}}),undefined);
});
test("auth policy distinguishes owner, stranger, admin, anonymous",()=>{
  const owner={userId:1,role:"user"}, stranger={userId:2,role:"user"}, admin={userId:2,role:"admin"};
  for(const p of [owner,admin]){a.equal(policy.mayManageList(p,1),true);a.equal(policy.mayManageUser(p,1),true);a.equal(policy.mayReadList(p,1,"private"),true);}
  a.equal(policy.mayManageList(stranger,1),false);
  a.equal(policy.mayReadList(undefined,1,"private"),false);
  a.equal(policy.mayReadList(stranger,1,"private"),false);
  a.equal(policy.mayReadList(undefined,1,"public"),true);
});
test("CSRF token bound to the synthetic session",()=>{
  const token=session.csrfTokenForSession("fixture-cookie");
  const req=(cookie,csrf)=>({cookies:{[session.SESSION_COOKIE_NAME]:cookie},get:()=>csrf});
  a.equal(session.hasValidCsrfToken(req("fixture-cookie",token)),true);
  a.equal(session.hasValidCsrfToken(req("other-cookie",token)),false);
  a.equal(session.hasValidCsrfToken(req("fixture-cookie","bad")),false);
});
test("cookie scope and flags",()=>{
  let cookie;
  session.setSessionCookie({cookie:(...args)=>{cookie=args;}},"fixture");
  a.equal(cookie[0],"cto_session");
  a.equal(cookie[2].httpOnly,true);
  a.equal(cookie[2].sameSite,"lax");
  a.equal(cookie[2].path,"/");
  a.equal("domain" in cookie[2],false);
});
function response(e) {
  const out={headers:{}}, res={setHeader:(k,v)=>out.headers[k]=v,status:s=>{out.code=s;return res},json:b=>{out.body=b;return res}};
  apiErrorHandler(e,{method:"GET",route:{path:"/fixture"}},res,()=>a.fail());
  a.equal(out.headers["Cache-Control"],"no-store");
  return out;
}
test("explicit errors keep status, no-store and safe message",()=>{
  for(const status of [400,404,409]){
    const o=response(new ApiError(status,"Expected fixture failure"));
    a.equal(o.code,status);a.deepEqual(o.body,{message:"Expected fixture failure"});
  }
});
test("database conflict removes raw SQL details",()=>{
  const e=new QueryFailedError("sensitive fixture SQL",["fixture-value"],{code:"ER_DUP_ENTRY"});
  const result=response(e);
  a.equal(result.code,409);a.deepEqual(result.body,{message:"Conflicting data"});
});
test("parser failures and large body have bounded JSON responses",()=>{
  for(const [type,code] of [["entity.parse.failed",400],["entity.too.large",413],["encoding.unsupported",415]]){
    const res=response({type,body:"fixture secret"});
    a.equal(res.code,code);a.equal(JSON.stringify(res.body).includes("fixture secret"),false);
  }
});
test("unknown errors do not reveal internal details",()=>{
  const res=response(new Error("synthetic private detail"));
  a.equal(res.code,500);a.deepEqual(res.body,{message:"Internal server error"});
});
test("Express 4 async route forwards rejected promise",async()=>{
  const error=new Error("fixture");
  await new Promise(resolve=>asyncRoute(async()=>{throw error;} )({}, {}, e=>{a.equal(e,error);resolve()}));
});
test("anonymous protected responses are private and non-cacheable before authentication",async()=>{
 const {authenticate}=require("../build/src/middlewares/authorization");
 const headers={};
 let status,body;
 await authenticate({cookies:{},headers:{},method:"GET"},{
   setHeader:(key,value)=>{headers[key]=value;},
   status:value=>{status=value;return {json:value=>{body=value;}};}
 },error=>{throw error||new Error("Unexpected authentication success");});
 a.equal(status,401);
 a.equal(headers["Cache-Control"],"private, no-store");
 a.equal(body.message,"Authentication required");
});
