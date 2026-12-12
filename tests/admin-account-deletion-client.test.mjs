import test from "node:test";
import assert from "node:assert/strict";
import { deleteAdminAccount } from "../modules/admin-account-deletion/index.js";
const USER_ID = "893487e3-83f1-4f11-977f-0a44ddb59e1f";
test("calls the Edge Function with UUID and admin bearer token", async () => {
 let request;
 const result=await deleteAdminAccount({url:"https://example.supabase.co/",anonKey:"anon",accessToken:"session",userId:USER_ID,fetchImpl:async(url,options)=>{request={url,options};return new Response(JSON.stringify({deleted:true,storage_cleanup_complete:true}),{status:200});}});
 assert.equal(request.url,"https://example.supabase.co/functions/v1/admin-delete-account");
 assert.equal(request.options.headers.Authorization,"Bearer session");
 assert.deepEqual(JSON.parse(request.options.body),{user_id:USER_ID});
 assert.equal(result.storage_cleanup_complete,true);
});
test("keeps HTTP 207 as Auth deleted and Storage pending",async()=>{
 const result=await deleteAdminAccount({url:"https://example.supabase.co",anonKey:"anon",accessToken:"session",userId:USER_ID,fetchImpl:async()=>new Response(JSON.stringify({deleted:true,storage_cleanup_complete:false}),{status:207})});
 assert.equal(result.deleted,true); assert.equal(result.storage_cleanup_complete,false);
});
test("rejects incomplete successful responses",async()=>{
 await assert.rejects(deleteAdminAccount({url:"https://example.supabase.co",anonKey:"anon",accessToken:"session",userId:USER_ID,fetchImpl:async()=>new Response(JSON.stringify({deleted:true}),{status:200})}),/Réponse serveur incomplète/);
});
test("rejects invalid UUID without network request",async()=>{
 let called=false;
 await assert.rejects(deleteAdminAccount({url:"https://example.supabase.co",anonKey:"anon",accessToken:"session",userId:"bad",fetchImpl:async()=>{called=true;}}),/Identifiant de compte invalide/);
 assert.equal(called,false);
});
