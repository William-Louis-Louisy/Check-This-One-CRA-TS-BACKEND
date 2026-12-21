"use strict";
// Generate an offline contract from the compiled Zod request validators and
// explicitly reviewed response projections. No DB or HTTP connection is made.
const fs=require("node:fs");
const path=require("node:path");
const z=require("zod");
const {input}=require("../build/src/validation/requests");
const ref=name=>({$ref:"#/components/schemas/"+name});
const str={type:"string"},integer={type:"integer"},num={type:"number"},bool={type:"boolean"};
const nullable=s=>({anyOf:[s,{type:"null"}]});
const arr=items=>({type:"array",items});
const obj=(properties,required=Object.keys(properties))=>({type:"object",properties,required,additionalProperties:false});
const message=obj({message:str});
const id={type:"integer",minimum:1,maximum:2147483647};
const jsonSchema=s=>{const {"$schema":_,...schema}=z.toJSONSchema(s,{target:"draft-2020-12",io:"input"});return schema;};
const publicUser={id,user_name:str,avatar:nullable(str),country:nullable(str),city:nullable(str),catchline:nullable(str),introduction:nullable(str)};
const ownUser={...publicUser,email:str,role:{type:"string",enum:["user","admin"]}};
const listProps={id,type:nullable(str),title:str,description:str,creation_date:{type:"string",format:"date-time"},creator_id:id,likes:integer,privacy:str,tags:arr(ref("Tag")),content:arr(ref("Content")),liked_by:arr(ref("ListLiker"))};
const badgeProps={id,name:str,name_en:str,description:str,description_en:str,icon:str};
const schemas={
 Error:message,Message:message,
 PublicUser:obj(publicUser,["id","user_name"]),
 OwnUser:obj(ownUser,["id","user_name","email","role"]),
 AdminUser:obj({...ownUser,lists:arr(obj({id})),liked_lists:arr(obj({id}))},["id","user_name","email","role","lists","liked_lists"]),
 Profile:obj({...publicUser,email:str,role:ownUser.role,listsCount:integer,publicListsCount:integer,seenContentCount:integer,seenContent:arr(ref("Content"))},["id","user_name","listsCount","publicListsCount"]),
 Session:obj({user:ref("OwnUser"),csrfToken:{type:"string",pattern:"^[a-f0-9]{64}$",description:"Session-bound token. Do not persist or log it."}}),
 Tag:obj({id,name:str,name_fr:str}),
 Content:obj({id,provider_id:nullable(integer),provider_id_string:nullable(str),title:str,poster_path:str,type:str,seen:integer}),
 ListLiker:obj({id,user_name:str,avatar:nullable(str)},["id","user_name"]),
 List:obj(listProps),
 ListWithQR:obj({...listProps,qrCodeDataURL:nullable(str)}),
 ListDetail:obj({...listProps,qrCodeDataURL:nullable(str),completionPercentage:{anyOf:[num,str]}},[...Object.keys(listProps),"qrCodeDataURL"]),
 Badge:obj(badgeProps),
 Notification:obj({id,message:str,message_en:str,seen:bool,updated_at:nullable({type:"string",format:"date-time"}),type:nullable(str)}),
 LikeTotal:{anyOf:[str,num,{type:"null"}],description:"Raw SQL aggregate; may be a decimal string or null when no rows."},
};
// Exact request schema extraction. JavaScript refinements (identity, trim, URL/body
// ID equality, account/password policy and pagination) are separately documented.
for(const [name,value] of Object.entries(input))schemas["Input_"+name]=jsonSchema(value);
schemas.Input_register.properties.user_name={type:"string",minLength:5,maxLength:16};
schemas.Input_register.properties.email={...schemas.Input_register.properties.email,description:"Controller applies its existing email format rule."};
for(const name of ["register","resetConfirm"]){
 schemas["Input_"+name].properties.password={...schemas["Input_"+name].properties.password,minLength:8,format:"password",writeOnly:true,description:"At least 8 characters, uppercase, digit and one accepted ASCII punctuation character; only letters, digits and accepted punctuation."};
}
schemas.Input_login.properties.password={...schemas.Input_login.properties.password,format:"password",writeOnly:true};
schemas.Input_resetConfirm.properties.token={...schemas.Input_resetConfirm.properties.token,writeOnly:true};
schemas.Input_media.description="The tuple type/source/provider_id must match: movie/show→tmdb (positive decimal ID ≤2147483647); youtube→youtube (1–128 alphanumeric, underscore or hyphen); podcast→apple-podcasts (positive decimal string up to 128 characters). Source may be omitted and is inferred.";
schemas.Input_updateUser.description="All fields optional. The username key is username, not user_name; null/empty username rejected. Role and session_version are not writable.";
schemas.Input_badgeUpdate=jsonSchema(input.badge.extend({id:z.union([z.string().regex(/^[1-9][0-9]{0,9}$/),z.number().int().min(1).max(2147483647)]).optional()}));
schemas.Input_badgeUpdate.description="Optional body id must equal URL id; server strips it before update.";
const oneList=arr(ref("List")),oneQR=arr(ref("ListWithQR"));
const pagedUserLists={oneOf:[obj({results:oneQR,total:integer,page:integer,totalPages:integer}),obj({results:oneQR})]};
const listEnvelope=obj({lists:oneList});
const pagination=[
 {name:"page",in:"query",schema:{type:"integer",minimum:1,maximum:2147483647,default:1}},
 {name:"limit",in:"query",schema:{type:"integer",minimum:1,maximum:2147483647,default:10},description:"10, 20, 50 or 100 when paginated. Positive integer only if paginate=false."},
 {name:"paginate",in:"query",schema:{type:"boolean",default:true},description:"Literal true/false; false requests all allowed results."},
];
const mediaQuery=[
 {name:"type",in:"query",schema:{type:"string",enum:["movie","show","youtube","podcast"]},description:"Provide to distinguish film/series and external providers."},
 {name:"source",in:"query",schema:{type:"string",enum:["tmdb","youtube","apple-podcasts"]},description:"If present, must match type; legacy numeric lookup without either parameter may match both TMDB types."}
];
const doc={
 openapi:"3.1.0",info:{title:"Check This One — API",version:"cto19-candidate",description:"Offline candidate contract. Production is not implied by this file. Request refinements documented in French guide; examples are synthetic. Cookies only, no bearer token. All declared successful endpoints currently return HTTP 200 JSON."},
 servers:[{url:"http://localhost:5000",description:"Local disposable database only"}],
 tags:["Compte","Listes","Contenu","Badges","Notifications","Contact"].map(name=>({name})),
 paths:{},components:{securitySchemes:{
  session:{type:"apiKey",in:"cookie",name:"__Host-cto_session",description:"HTTPS host-only HttpOnly SameSite=Lax cookie, three days."},
  localSession:{type:"apiKey",in:"cookie",name:"cto_session",description:"Local test/development HTTP cookie only."},
  csrf:{type:"apiKey",in:"header",name:"X-CSRF-Token",description:"Required for authenticated unsafe requests; token returned by login/session."}
 },schemas}
};
const limits={
 "POST /login":"240/min shared; 12/10 min per normalized email (cleared on success).",
 "POST /register":"60/10 min shared; 5/hour per normalized email.",
 "POST /reset-password":"60/10 min shared; 30/hour, 60/day total mail; 3/hour per normalized email.",
 "POST /reset-password/confirm":"120/10 min shared.",
 "POST /contact":"60/10 min shared; 15/hour, 20/day total mail; 3/hour per normalized email.",
 "GET /users/check-username-availability":"300/min shared.",
 "GET /users/check-email-availability":"300/min shared."
};
const errors={400:"Invalid request or identifier",401:"Authentication required or invalid credentials",403:"Forbidden, invalid CSRF or untrusted origin",404:"Resource missing or not visible",409:"Conflicting data",413:"Request exceeds body size limit",415:"Unsupported encoding",429:"Rate limit exceeded",500:"Internal server error"};
const bodyExamples={
 register:{user_name:"FixtureUser",email:"fixture@example.test",password:"Fixture123!"},
 login:{email:"fixture@example.test",password:"Fixture123!"},
 resetRequest:{email:"fixture@example.test",lang:"fr"},
 resetConfirm:{token:"fixture-token-not-valid",password:"Fixture456!"},
 updateUser:{city:"Lyon"},
 contact:{email:"fixture@example.test",subject:"Essai",message:"Message fictif uniquement."},
 createList:{title:"Films à découvrir",description:"Exemple fictif",tags:[{name:"drama",name_fr:"drame"}]},
 updateList:{title:"Films à découvrir",description:"Exemple fictif",privacy:"private"},
 filteredLists:{tags:["drama"]},
 media:{provider_id:12,title:"Titre fictif",poster_path:"/fixture.jpg",type:"movie",source:"tmdb"},
 badge:{name:"Débutant",name_en:"Beginner",description:"Exemple",description_en:"Example",icon:"star"},
 badgeUpdate:{name:"Débutant",name_en:"Beginner",description:"Exemple",description_en:"Example",icon:"star"}
};
function add(method,p,tag,operationId,access,response,opts={}){
 const http=method.toUpperCase(),unsafe=!["GET","HEAD","OPTIONS"].includes(http);
 const authed=access!=="public"&&access!=="optional"&&access!=="list-read";
 const requirement=cookie=>unsafe&&authed?{[cookie]:[],csrf:[]}:{[cookie]:[]};
 const security=authed?[requirement("session"),requirement("localSession")]:access==="public"?[]:[{},requirement("session"),requirement("localSession")];
 const parameters=[...p.matchAll(/\{([^}]+)\}/g)].map(([,name])=>{
  const legacy=p==="/list/getById/{id}/user/{userId}"&&name==="userId";
  const media=p.includes("ByProviderId/")&&name==="id";
  return {name,in:"path",required:true,schema:legacy||media?str:id,...(legacy?{description:"Legacy ignored parameter: actual requester identity comes only from the session cookie."}:media?{description:"External media ID. See type/source query parameters."}:{})};
 });
 parameters.push(...(opts.query||[]));
 const status=new Set([500,...(opts.errors||[])]);
 if(parameters.length||opts.body)status.add(400);
 if(authed)status.add(401);
 if(authed||unsafe)status.add(403);
 if(unsafe){status.add(413);status.add(415);}
 if(limits[http+" "+p])status.add(429);
 const content=schema=>({"application/json":{schema}});
 const responses={"200":{description:"Success",content:content(response)}};
 if(opts.cookie)responses["200"].headers={"Set-Cookie":{description:"Sets or clears the HttpOnly session cookie.",schema:str},"Cache-Control":{description:"Non-cacheable session response.",schema:str}};
 for(const code of [...status].sort((a,b)=>a-b)){
  responses[code]={description:errors[code],content:content(ref("Error"))};
  if(code===429)responses[code].headers={"Retry-After":{description:"Seconds until next attempt",schema:{type:"integer",minimum:1}}};
 }
 const operation={tags:[tag],operationId,summary:opts.summary||operationId,description:opts.description||"",security,"x-cto-access":access,parameters,responses};
 if(limits[http+" "+p])operation["x-cto-rate-limit"]=limits[http+" "+p];
 if(opts.body){
  const media={"application/json":{schema:ref("Input_"+opts.body),example:bodyExamples[opts.body]}};
  // Legacy form parsing remains supported; client uses JSON.
  operation.requestBody={required:true,content:media};
 }
 (doc.paths[p]??={})[method]=operation;
}
add("post","/register","Compte","createUser","public",obj({user:ref("OwnUser")}),{body:"register",errors:[409],description:"Creates role=user; does not issue a session cookie. Username 5–16 characters, password policy applies."});
add("post","/login","Compte","loginUser","public",ref("Session"),{body:"login",cookie:true,errors:[401],description:"Issues host-only HttpOnly cookie and returns a CSRF token, never a JWT in JSON."});
add("post","/logout","Compte","logoutUser","authenticated",obj({status:integer,message:str}),{cookie:true,description:"Revokes all existing sessions of this account and clears cookie."});
add("get","/session","Compte","getSession","authenticated",ref("Session"),{description:"Restore signed-in identity. Roles and session version checked on every request."});
add("put","/update/{id}","Compte","updateUser","self-or-admin",message,{body:"updateUser",errors:[404,409]});
add("get","/user/{id}","Compte","getUser","optional",obj({user:ref("Profile")}),{errors:[404],description:"Public profile; owner/admin can see email and private list count; only owner sees role and seen content."});
add("get","/user/{id}/lists","Compte","getListsLikedByUser","optional",obj({lists:oneQR,total:integer,totalPage:integer}),{query:pagination,errors:[404],description:"Only public liked lists for anonymous/other users; self/admin see private lists. Historical totalPage is singular."});
add("get","/users/getAll","Compte","getAllUsers","admin",obj({users:arr(ref("AdminUser"))}));
add("get","/users/check-username-availability","Compte","checkUserNameAvailability","public",obj({available:bool}),{query:[{name:"user_name",in:"query",required:true,schema:{type:"string",maxLength:255}}]});
add("get","/users/check-email-availability","Compte","checkEmailAvailability","public",obj({available:bool}),{query:[{name:"email",in:"query",required:true,schema:{type:"string",maxLength:255}}]});
add("get","/user/{id}/badges","Compte","getAllBadgesOfUser","public",obj({badges:arr(ref("Badge"))}),{errors:[404]});
add("get","/user/{id}/stats","Compte","getUserStats","optional",obj(Object.fromEntries(["listCount","moviesListCount","showsListCount","podcastsListCount","youtubesListCount","mixedListCount","likesCount"].map(x=>[x,integer]))),{description:"Private list stats only for self/admin; public aggregate otherwise."});
add("post","/reset-password","Compte","requestResetPassword","public",message,{body:"resetRequest",description:"Same accepted message for known and unknown emails; token expires in one hour. No actual email in tests."});
add("post","/reset-password/confirm","Compte","resetPassword","public",message,{body:"resetConfirm",description:"Single-use valid token, password policy; invalidates prior sessions."});
add("post","/list/create/{id}","Listes","createList","self",message,{body:"createList",errors:[404,409],description:"Creates a public list initially."});
add("get","/lists/getAll","Listes","getAllLists","admin",listEnvelope);
add("get","/lists/getAllPublic","Listes","getAllPublicLists","public",listEnvelope);
add("get","/lists/getByUserId/{id}","Listes","getListsByUserId","optional",pagedUserLists,{query:pagination,description:"Public lists unless self/admin. Unpaginated returns results only; QR code can be null."});
add("get","/list/getById/{id}/user/{userId}","Listes","getListById","list-read",obj({list:ref("ListDetail")}),{errors:[404],description:"List privacy enforced from session, not URL user ID. Owner/admin may see private lists. Completion only for signed-in user."});
add("put","/{id}/content","Listes","addContentToList","list-owner-or-admin",message,{body:"media",errors:[404,409],description:"Identity uses source + media type + external ID."});
add("get","/{id}/content","Listes","getAllContentFromList","list-read",obj({content:arr(ref("Content"))}),{errors:[404]});
add("delete","/content/{id}","Contenu","deleteContentById","admin",message,{errors:[404,409],description:"id is internal content primary key, not TMDB ID."});
add("delete","/list/{id}","Listes","deleteListById","list-owner-or-admin",message,{errors:[404,409]});
add("delete","/{id}/content/{contentId}","Listes","deleteContentFromListById","list-owner-or-admin",message,{errors:[404,409],description:"contentId is the internal content row ID."});
add("get","/lists/getByProviderId/{id}","Listes","getAllListsByProviderId","public",listEnvelope,{query:mediaQuery,description:"Public lists only; always use explicit type/source for collision-free lookup."});
add("get","/lists/getCountByProviderId/{id}","Listes","getAllListsCountByProviderId","public",obj({count:integer}),{query:mediaQuery,description:"Counts public lists only."});
add("post","/lists/getAllListsFiltered","Listes","getAllListsFiltered","public",obj({lists:oneQR,totalPages:integer}),{body:"filteredLists",query:[...pagination,...Object.entries(schemas.Input_filteredListsQuery.properties).map(([name,schema])=>({name,in:"query",schema}))],description:"Read-only POST; public lists, all selected tags must match, title substring; pagination in SQL."});
add("put","/list/update/{id}","Listes","updateListById","list-owner-or-admin",message,{body:"updateList",errors:[404,409]});
add("put","/list/{listId}/like/{userId}","Listes","addLikeToList","self-list-read",message,{errors:[404,409],description:"Toggle like; non-idempotent, do not automatically retry."});
add("get","/list/{id}/likes","Listes","getUsersThatLikedList","list-read",obj({users:arr(ref("PublicUser"))}),{errors:[404]});
add("get","/lists/getMostLiked","Listes","getMostLikedLists","public",arr(obj({user_avatar:nullable(str),user_id:id,user_user_name:str,total_likes:ref("LikeTotal")})),{description:"Top 20 users by likes on public lists, raw SQL aggregate."});
add("get","/lists/getTotalLikes","Listes","getTotalLikes","optional",obj({total_likes:ref("LikeTotal")}),{description:"Public total, or all lists for admin."});
add("put","/content/{contentId}/seen/{userId}","Contenu","setContentSeen","self",message,{errors:[404,409],description:"Toggle seen on internal content ID; non-idempotent."});
add("post","/badge","Badges","createBadge","admin",obj({badge:ref("Badge")}),{body:"badge",errors:[409]});
add("get","/badges","Badges","getAllBadges","public",obj({badges:arr(ref("Badge"))}));
add("delete","/badge/{id}","Badges","deleteBadge","admin",message,{errors:[404,409]});
add("put","/badge/{id}","Badges","updateBadge","admin",obj({badge:ref("Badge")}),{body:"badgeUpdate",errors:[404,409]});
add("post","/check-badges","Badges","badgesVerification","admin",message,{description:"Starts background badge verification for all users; 200 means started, not finished."});
add("get","/user/{user_id}/notifications/unseen","Notifications","getUnseenNotifications","self",obj({notifications:arr(ref("Notification"))}));
add("put","/user/{user_id}/notification/{notif_id}","Notifications","updateNotification","self",message,{errors:[404],description:"Marks user's notification as seen."});
add("post","/contact","Contact","submitContactForm","public",message,{body:"contact",description:"Sends message to configured contact mailbox; fixtures capture mail locally."});

const target=path.resolve(__dirname,"../test/contracts/openapi.json");
const output=JSON.stringify(doc,null,2)+"\n";
if(process.argv.includes("--check")){
 if(fs.readFileSync(target,"utf8")!==output)throw new Error("OpenAPI drift: regenerate with npm run docs:generate after API changes.");
 console.log("OpenAPI generation is reproducible.");
}else {fs.writeFileSync(target,output);console.log("OpenAPI generated: "+Object.values(doc.paths).reduce((n,p)=>n+Object.keys(p).length,0)+" operations.");}
