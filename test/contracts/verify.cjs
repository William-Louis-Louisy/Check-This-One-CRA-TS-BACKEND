"use strict";
const assert=require("node:assert/strict");
const z=require("zod");
const spec=require("./openapi.json");
const compiled=new Map();
const resolveSchema=value=>{
 if(Array.isArray(value))return value.map(resolveSchema);
 if(value===null||typeof value!=="object")return value;
 if(value.$ref){
  const prefix="#/components/schemas/";
  assert(value.$ref.startsWith(prefix),"Unexpected non-local schema reference");
  return resolveSchema(spec.components.schemas[value.$ref.slice(prefix.length)]);
 }
 return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,resolveSchema(v)]));
};
const routes=Object.entries(spec.paths).flatMap(([template,methods])=>Object.entries(methods).map(([method,operation])=>{
 const regex=new RegExp("^"+template.split("/").map(segment=>segment.startsWith("{")?"[^/]+":segment.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("/")+"/?$","i");
 return {template,method,operation,regex};
})).sort((a,b)=>a.template.split("{").length-b.template.split("{").length);
function matchOperation(method,url){
 const pathname=new URL(url,"http://127.0.0.1").pathname;
 const row=routes.find(item=>item.method===method.toLowerCase()&&item.regex.test(pathname));
 assert(row,"Undocumented operation: "+method+" "+pathname);
 return row;
}
function assertResponse(method,url,status,body,headers){
 const {operation,template}=matchOperation(method,url);
 const response=operation.responses[String(status)];
 assert(response,`Undocumented response ${method} ${template} ${status}`);
 const key=operation.operationId+":"+status;
 if(!compiled.has(key)){
  const schema=resolveSchema(response.content["application/json"].schema);
  compiled.set(key,z.fromJSONSchema(schema));
 }
 const result=compiled.get(key).safeParse(body);
 assert(result.success,`Response does not match OpenAPI ${method} ${template} ${status}: ${result.error?.issues.map(i=>i.path.join(".")+":"+i.code).join("; ")}`);
 if(status===429)assert.match(headers.get("retry-after"),/^[1-9][0-9]*$/);
}
module.exports={assertResponse,matchOperation,spec,resolveSchema};
