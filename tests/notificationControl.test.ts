import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import {afterEach,beforeEach,it,expect,vi} from "vitest";
import {onRequestGet,onRequestPost} from "../functions/api/admin/notifications/control";
import {runNotifications, deliver} from "../functions/_shared/notificationDispatch";
import {local,dayOf,parseCopy,copyError,exportCSV,scheduleError,at} from "../src/lib/notificationRules";
import {sendFcmMessage} from "../functions/api/notifications/_fcm";
import worker from "../workers/notificationScheduler";
import {onRequest as middleware} from "../functions/api/admin/notifications/_middleware";
import {onRequestPost as legacySendPush} from "../functions/api/admin/send-push";
import {splitSqlStatements} from "../functions/api/admin/sql";
vi.mock("../functions/_shared/fcmAuth",()=>({getFcmAuth:async()=>({accessToken:"dummy",projectId:"test"})}));
vi.mock("../functions/api/notifications/_fcm",()=>({sendFcmMessage:vi.fn()}));
const send=vi.mocked(sendFcmMessage);
const base="https://example.test/api/admin/notifications/control";
let sql:DatabaseSync,env:any,calls=0;
const get=(q:string,...args:any[])=>sql.prepare(q).get(...args) as any;
function fixture(){
 sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON");
 for(const n of ["021_create","022","023","024","026_notification","030","043"]){
   sql.exec(fs.readFileSync("d1/migrations/"+fs.readdirSync("d1/migrations").find(f=>f.startsWith(n)),"utf8"));
 }
 function prepare(q:string,args:any[]=[]){
   const execute=()=>{const rows=sql.prepare(q).all(...args);return {results:rows,success:true,meta:get("SELECT changes() changes")}};
   return {bind:(...a:any[])=>prepare(q,a),execute,run:async()=>{calls++;return execute()},all:async()=>{calls++;return execute()},first:async()=>{calls++;return execute().results[0]??null}};
 }
 const DB={prepare,batch:async(ss:any[])=>{calls++;sql.exec("BEGIN");try{const data=ss.map(s=>s.execute());sql.exec("COMMIT");return data;}catch(e){sql.exec("ROLLBACK");throw e}}};
 return {DB,ADMIN_API_TOKEN:"test",NOTIFICATION_TEST_TOKEN:"designated",NOTIFICATION_ANNOUNCEMENT_TOKEN:"approval",MEMES_BUCKET:{put:vi.fn()}};
}
const post=async(p:any,expected=200,token="test",approval="")=>{
 const res=await onRequestPost({env,request:new Request(base,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token,"X-Announcement-Token":approval},body:JSON.stringify({revision:get("select revision from notification_settings").revision,...p})})} as any);
 const j=await res.json() as any;
 expect(res.status,JSON.stringify(j)).toBe(expected);return j;
};
const read=async(path="")=>{const res=await onRequestGet({env,request:new Request(base+path,{headers:{"Authorization":"Bearer test"}})} as any);expect(res.status).toBe(200);return await res.json() as any;};
const create=(title:string)=>post({action:"save",copy:{title,body:"hello"},group:"morning"});
const plan={id:"",name:"First",days_of_week:"0,1,2,3,4,5,6",time_local:"11:00",timezone:"Asia/Kolkata",target:"topic",topic:"daily",collection_id:"morning",is_enabled:1,repeats:1};
const manual=(id:string,count=0)=>({id:"request-number-"+id,action:"send",kind:"routine",audience:"topic",topic:"daily",copy:{title:"Direct",body:"hello"},count,day:dayOf(Date.now()),confirm:true});
const activate=async()=>{await post({action:"unlock",confirm:true});await post({action:"resume",confirm:true})};
const setup=async()=>{await create("Alpha");await create("Beta");const {id}=await post({action:"schedule",schedule:plan});await activate();return id};
beforeEach(()=>{calls=0;env=fixture();vi.useFakeTimers();vi.setSystemTime(new Date("2026-12-03T05:30:30Z"));send.mockReset().mockResolvedValue({success:true,provider:"receipt"});});
afterEach(()=>{sql.close();vi.useRealTimers();});
it("requires admin, locks legacy writes and requires a Worker secret",async()=>{
 await post({action:"stop"},401,"bad");
 expect((await worker.fetch(new Request(base,{method:"POST"}),env)).status).toBe(401);
 expect((await middleware({env,request:new Request(base.replace("/control","/send"),{method:"POST",headers:{Authorization:"Bearer test"}})} as any)).status).toBe(410);
 await post(manual("blocked"),409);expect(send).not.toHaveBeenCalled();
});
it("performs one reservation for two cron invocations and preserves the approved snapshot",async()=>{
 const id=await setup();
 const preview=await read("?view=preview&id="+id);
 expect(get("SELECT count(*) n FROM notification_usage").n).toBe(0);
 await Promise.all([runNotifications(env),runNotifications(env)]);
 expect(send).toHaveBeenCalledTimes(1);
 const run=get("select * from notification_dispatches");
 expect(run.status).toBe("accepted");expect(run.title).toBe(preview.choice.title);
 await post({action:"save",id:run.message_id,group:"morning",copy:{title:"Changed",body:"ok"}});
 expect((await read("?view=history")).rows[0].title).toBe(run.title);
 await post({action:"schedule",schedule:{...plan,time_local:"12:00"},id});
 expect((await read("?view=preview&id="+id)).used).toBe(1);
 await post({action:"disableSchedule",id});vi.advanceTimersByTime(3600000);await runNotifications(env);expect(send).toHaveBeenCalledTimes(1);
 await post({action:"archiveSchedule",id,confirm:true});expect((await read("?view=library")).rows.length).toBe(2);
});
it("enforces a shared atomic cap with concurrent manual and scheduled dispatches",async()=>{
 await setup();await runNotifications(env);
 const outcomes=await Promise.all(["a","b"].map(async id=>(await onRequestPost({env,request:new Request(base,{method:"POST",headers:{Authorization:"Bearer test","content-type":"application/json"},body:JSON.stringify(manual(id,1))})} as any)).status));
 expect(outcomes.sort()).toEqual([200,409]);expect(send).toHaveBeenCalledTimes(2);
 await post(manual("c",2),409);
 await post({...manual("n",2),kind:"announcement"},403);
 await post({...manual("n",2),kind:"announcement"},200,"test","approval");
 expect(send).toHaveBeenCalledTimes(3);expect((await read()).count).toBe(2);
});
it("test dispatch goes only to the configured device, respects stops and never consumes production state",async()=>{
 await setup();await post({action:"pause"});await runNotifications(env);
 const p={...manual("test"),kind:"test",token:"not-designated"};
 await post(p);await post(p);
 expect(send).toHaveBeenCalledTimes(1);expect(send.mock.calls[0][2].token).toBe("designated");
 expect((await read()).count).toBe(0);expect(get("SELECT count(*) n FROM notification_usage").n).toBe(0);
 await post({action:"stop"});await post(manual("blocked"),409);
});
it("distinguishes failure and uncertainty and never retries the occurrence",async()=>{
 await setup();send.mockResolvedValueOnce({success:false,error:"FCM 400"});await runNotifications(env);await runNotifications(env);
 expect(get("SELECT status FROM notification_dispatches").status).toBe("failed");
 expect(get("SELECT count(*) n FROM notification_usage").n).toBe(0);
 vi.advanceTimersByTime(86400000);send.mockRejectedValueOnce(Error("timeout"));await runNotifications(env);await runNotifications(env);
 expect(get("SELECT outcome FROM notification_usage").outcome).toBe("unknown");
 expect(send).toHaveBeenCalledTimes(2);
});
it("blocks quiet hours, conflicts and invalid recurring schedules",async()=>{
 await setup();await post({action:"schedule",schedule:plan},400);
 await post({action:"schedule",schedule:{...plan,time_local:"21:30"}});
 await post({action:"schedule",schedule:{...plan,time_local:"16:00"}},400);
 for(const time_local of ["01:30","22:00","24:01"]) expect(scheduleError({...plan,time_local},[])).toBeTruthy();
 vi.setSystemTime(at("2026-12-03","22:00"));await post(manual("quiet"),409);expect(send).not.toHaveBeenCalled();
});
it("imports, detects duplicates, moves, archives, restores and protects dependencies",async()=>{
 const rows=parseCopy('title,body\n"A, B","Two\nlines"\nOther,Copy',"csv");expect(rows[0].body).toBe("Two\nlines");
 expect((await post({action:"import",group:"morning",rows:[...rows,rows[0]]})).duplicates).toEqual([2]);
 expect((await post({action:"import",group:"morning",rows})).inserted).toBe(0);
 const all=(await read("?view=library")).rows;const ids=all.map((r:any)=>r.id);
 expect(parseCopy(exportCSV(all),"csv")[0].body).toBe(all[0].body);
 await post({action:"archiveGroup",id:"morning",confirm:true},409);
 await post({action:"bulk",mode:"move",group:"night",ids});await post({action:"bulk",mode:"archive",confirm:true,ids});
 expect((await read("?view=library&filter=archived")).rows).toHaveLength(2);
 await post({action:"bulk",mode:"restore",ids});await post({action:"bulk",mode:"enable",ids});
 expect((await read("?view=library&filter=active&group=night")).rows).toHaveLength(2);
});

it("retires legacy /api/admin/send-push with 410 Gone after auth",async()=>{
 const unauth=await legacySendPush({env,request:new Request("https://example.test/api/admin/send-push",{method:"POST"})} as any);
 expect(unauth.status).toBe(401);
 const gone=await legacySendPush({env,request:new Request("https://example.test/api/admin/send-push",{method:"POST",headers:{Authorization:"Bearer test"}})} as any);
 expect(gone.status).toBe(410);
});

it("reconciles legacy R2 files, preserves exact rotation cursor/cycle, and disables overnight conflicts safely",async()=>{
 // Seed legacy file, enabled 11:00 schedule with rotation, enabled overnight 02:30 schedule, and inactive schedule
 sql.exec(`
  UPDATE notification_settings SET migrated=0, paused=1, stopped=1 WHERE id=1;
  INSERT INTO notification_content_files(id,file_name,storage_path,entry_count) VALUES ('f1','Morning Drops.json','notification-content/f1.json',3);
  INSERT INTO notification_messages(id,title,body,screen,is_active) VALUES ('legacy-tpl','Tpl','Body','drop',1);
  INSERT INTO notification_schedules(id,message_id,time_local,timezone,days_of_week,target,is_enabled,content_file_id) VALUES
   ('s-ok','legacy-tpl','11:00','Asia/Calcutta','0,1,2,3,4,5,6','all',1,'f1'),
   ('s-night','legacy-tpl','02:30','Asia/Calcutta','0,1,2,3,4,5,6','all',1,NULL),
   ('s-off','legacy-tpl','16:00','Asia/Calcutta','0,1,2,3,4,5,6','all',0,NULL);
  INSERT INTO notification_content_rotation_state(schedule_id,content_file_id,order_json,cursor,cycle,last_entry_index)
   VALUES ('s-ok','f1','[2,0,1]',1,3,2);
 `);
 env.MEMES_BUCKET.get=vi.fn(async(key:string)=>key==="notification-content/f1.json"?{
  text:async()=>JSON.stringify([
   {title:"Zero",body:"Body zero"},
   {title:"One",body:"Body one"},
   {title:"Two",body:"Body two"}
  ])
 }:null);

 // Dry run previews without mutating migrated=0
 const dry=await post({action:"reconcile",dryRun:true});
 expect(dry.dryRun).toBe(true);
 expect(dry.filesProcessed).toBe(1);
 expect(dry.messagesImported).toBe(3);
 expect(dry.rotationsPreserved).toBe(1);
 expect(dry.disabledConflicts.map((c:any)=>c.schedule_id)).toEqual(["s-night"]);
 expect(get("SELECT migrated FROM notification_settings WHERE id=1").migrated).toBe(0);

 // Live reconciliation commits atomically while keeping paused=1, stopped=1, and inactive schedules off
 const live=await post({action:"reconcile",dryRun:false});
 expect(live.alreadyMigrated).toBe(false);
 expect(live.collectionsCreated).toBe(1);
 expect(live.messagesImported).toBe(3);
 expect(get("SELECT migrated,paused,stopped FROM notification_settings WHERE id=1")).toEqual({migrated:1,paused:1,stopped:1});
 expect(get("SELECT is_enabled,timezone FROM notification_schedules WHERE id='s-ok'")).toEqual({is_enabled:1,timezone:"Asia/Kolkata"});
 expect(get("SELECT is_enabled FROM notification_schedules WHERE id='s-night'").is_enabled).toBe(0);
 expect(get("SELECT is_enabled FROM notification_schedules WHERE id='s-off'").is_enabled).toBe(0);

 // Rotation cursor=1 in order [2,0,1] means index 2 was already used in cycle 3; next selection MUST be index 0 ("Zero")!
 const preview=await read("?view=preview&id=s-ok");
 expect(preview.cycle).toBe(3);
 expect(preview.used).toBe(1);
 expect(preview.remaining).toBe(2);
 expect(preview.choice.title).toBe("Zero");

 // Idempotent repeat returns alreadyMigrated=true
 const again=await post({action:"reconcile"});
 expect(again.alreadyMigrated).toBe(true);
});

it("blocks reconciliation when legacy rotation is corrupt unless explicitly approved",async()=>{
 sql.exec(`
  UPDATE notification_settings SET migrated=0 WHERE id=1;
  INSERT INTO notification_content_files(id,file_name,storage_path,entry_count) VALUES ('f2','Bad.json','notification-content/f2.json',2);
  INSERT INTO notification_messages(id,title,body,screen,is_active) VALUES ('tpl2','T','B','drop',1);
  INSERT INTO notification_schedules(id,message_id,time_local,timezone,days_of_week,target,is_enabled,content_file_id) VALUES
   ('s-bad','tpl2','11:00','Asia/Kolkata','0,1,2,3,4,5,6','all',1,'f2');
  INSERT INTO notification_content_rotation_state(schedule_id,content_file_id,order_json,cursor,cycle)
   VALUES ('s-bad','f2','not-json',99,2);
 `);
 env.MEMES_BUCKET.get=vi.fn(async()=>({text:async()=>JSON.stringify([{title:"A",body:"1"},{title:"B",body:"2"}])}));

 await post({action:"reconcile",dryRun:false},409);
 const approved=await post({action:"reconcile",dryRun:false,forceResetCorruptRotation:true});
 expect(approved.rotationsReset).toBe(1);
 expect(get("SELECT migrated FROM notification_settings WHERE id=1").migrated).toBe(1);
});

it("splits 043 migration statements in SQL Playground without breaking triggers and surfaces 503 diagnostic detail",async()=>{
 const raw=fs.readFileSync("d1/migrations/043_notification_control_room.sql","utf8").replace(/\r\n/g,"\n").replace(/--.*$/gm,"");
 const stmts=splitSqlStatements(raw);
 const triggers=stmts.filter(s=>/^CREATE TRIGGER/i.test(s));
 expect(triggers).toHaveLength(3);
 expect(triggers.every(t=>/\bBEGIN\b[\s\S]*;\s*\bEND$/i.test(t))).toBe(true);

 const missingDb=new DatabaseSync(":memory:");
 const missingEnv={DB:{prepare:(q:string)=>({bind:()=>({all:async()=>missingDb.prepare(q).all(),first:async()=>missingDb.prepare(q).get()}),all:async()=>missingDb.prepare(q).all(),first:async()=>missingDb.prepare(q).get()})},ADMIN_API_TOKEN:"test"};
 const res=await onRequestGet({env:missingEnv,request:new Request(base,{headers:{Authorization:"Bearer test"}})} as any);
 expect(res.status).toBe(503);
 const body=await res.json() as any;
 expect(body.error).toContain("Control Room unavailable");
 expect(body.detail).toContain("no such table:");
 missingDb.close();
});

it("deletes unreferenced collections safely and blocks deleting collections with messages, schedules, or history",async()=>{
 const {id:tempId}=await post({action:"group",name:"Temporary"});
 // 1. Unreferenced empty collection deletes cleanly
 await post({action:"deleteGroup",id:tempId,confirm:true});
 expect(get("SELECT id FROM notification_collections WHERE id=?",tempId)).toBeUndefined();

 // 2. Collection with a message cannot be deleted until messages are moved out
 const {id:busyId}=await post({action:"group",name:"Busy"});
 const {id:msgId}=await post({action:"save",copy:{title:"Hold",body:"Message"},group:busyId});
 await post({action:"deleteGroup",id:busyId,confirm:true},409);

 // Move message to misc, then delete busy-col succeeds
 await post({action:"bulk",mode:"move",group:"misc",ids:[msgId]});
 await post({action:"deleteGroup",id:busyId,confirm:true});
 expect(get("SELECT id FROM notification_collections WHERE id=?",busyId)).toBeUndefined();

 // 3. Collection referenced by schedule cannot be deleted
 const {id:schedColId}=await post({action:"group",name:"Scheduled"});
 await post({action:"schedule",schedule:{...plan,collection_id:schedColId,is_enabled:0}});
 await post({action:"deleteGroup",id:schedColId,confirm:true},409);
});

function installCalendar(){
 sql.exec(fs.readFileSync("d1/migrations/048_notification_exceptions.sql","utf8"));
}
const custom={title:"One time",body:"Only this send"};
const goTo=(d:string,t="11:00")=>vi.setSystemTime(at(d,t)+30000);
it("keeps 043 usable and refuses calendar writes until 048 is installed",async()=>{
 const id=await setup();
 expect((await read()).calendarReady).toBe(false);
 await post({action:"exception",kind:"skip",from_day:"2026-12-04",schedule_id:id},503);
 installCalendar();
 expect((await read()).calendarReady).toBe(true);
 expect((await read()).plans[0].id).toBe(id);
});
it("isolates overrides by occurrence and schedule, preserves shared copy, and restores projections",async()=>{
 installCalendar();
 const id=await setup();
 const other=(await post({action:"schedule",schedule:{...plan,time_local:"16:30"}})).id;
 const queue=async(id:string)=>(await read("?view=queue&id="+id)).slots;
 const original=await queue(id);
 expect(original.length).toBe(7);
 expect(original[0].copy.title).not.toBe(original[1].copy.title);
 const p={action:"exception",schedule_id:id,from_day:"2026-12-04",kind:"replace",copy:custom};
 const saved=await post(p);
 expect((await queue(id))[0].copy.title).toBe(custom.title);
 expect((await queue(other))[0].copy.title).not.toBe(custom.title);
 await post({...p,id:saved.id,schedule_id:other},400);
 await post({action:"removeException",id:saved.id});
 expect(await queue(id)).toEqual(original);
 await post(p);
 await create("Gamma");
 goTo("2026-12-04");await runNotifications(env);await runNotifications(env);
 expect(send).toHaveBeenCalledTimes(1);
 expect(send.mock.calls[0][2].title).toBe(custom.title);
 expect(get("select count(*) n from notification_usage").n).toBe(0);
 goTo("2026-12-04","16:30");await runNotifications(env);
 expect(send.mock.calls[1][2].title).not.toBe(custom.title);
 goTo("2026-12-05");await runNotifications(env);
 expect(send.mock.calls[2][2].title).not.toBe(custom.title);
 expect(get("select count(*) n from notification_messages where title='One time'").n).toBe(0);
});
it("pauses inclusively, resumes without changing rotation and supports one skip",async()=>{
 installCalendar();const id=await setup();
 const pause={action:"exception",kind:"pause",schedule_id:id,from_day:"2026-12-04",through_day:"2026-12-13"};
 await post(pause);
 expect((await read()).plans[0].next).toBe(at("2026-12-14","11:00"));
 for(const d of ["2026-12-04","2026-12-13"]){goTo(d);await runNotifications(env)}
 expect(send).not.toHaveBeenCalled();
 goTo("2026-12-14");await runNotifications(env);
 expect(send).toHaveBeenCalledTimes(1);
 await post({...pause,once:true,from_day:"2026-12-15",through_day:"2026-12-15"});
 goTo("2026-12-15");await runNotifications(env);
 expect(send).toHaveBeenCalledTimes(1);
 goTo("2026-12-16");await runNotifications(env);
 expect(send).toHaveBeenCalledTimes(2);
 expect(get("select count(*) n from notification_usage").n).toBe(2);
});
it.each([true,false])("replaces a complete day even if the event fails (success=%s)",async success=>{
 installCalendar();const id=await setup();
 await post({action:"schedule",schedule:{...plan,time_local:"16:30"}});
 sql.exec("INSERT INTO notification_tokens(token,is_active) VALUES ('demo',1)");
 const e={action:"exception",kind:"special",from_day:"2026-12-04",name:"Exclusive",time_local:"11:00",copy:custom};
 const saved=await post(e);await post(e,409);
 await post({...e,from_day:"2026-12-03"},400);
 expect((await read()).plans.find((p:any)=>p.id===id).next).toBe(at("2026-12-05","11:00"));
 send.mockResolvedValueOnce(success?{success:true}:{success:false,error:"FCM error"});
 goTo("2026-12-04");await post({action:"removeException",id:saved.id},409);
 await runNotifications(env);await runNotifications(env);
 goTo("2026-12-04","16:30");await runNotifications(env);
 expect(send).toHaveBeenCalledTimes(1);
 expect(send.mock.calls[0][2].title).toBe(custom.title);
 expect((await read("?view=history&kind=special")).rows[0].status).toBe(success?"accepted":"failed");
 expect((await read("?view=history&status=skipped")).rows).toHaveLength(2);
 expect(get("select count(*) n from notification_usage").n).toBe(0);
 goTo("2026-12-05");await runNotifications(env);
 expect(send).toHaveBeenCalledTimes(2);
});

it("uses a pinned library entry once in its own rotation and preserves collection-level usage",async()=>{
 installCalendar();const id=await setup();
 const m=(await read("?view=library&group=morning")).rows[0];
 await post({action:"exception",kind:"replace",schedule_id:id,from_day:"2026-12-04",message_id:m.id,collection_id:"morning"});
 await post({action:"bulk",ids:[m.id],mode:"disable"},409);
 goTo("2026-12-04");await runNotifications(env);
 expect(send.mock.calls[0][2].title).toBe(m.title);
 expect((await read("?view=library&group=morning&filter=used&schedule_id="+id)).rows.map((r:any)=>r.id)).toEqual([m.id]);
 expect((await read("?view=history&collection_id=morning&from=2026-12-04&until=2026-12-04")).rows[0].message_id).toBe(m.id);
 goTo("2026-12-05");await runNotifications(env);
 expect(send.mock.calls[1][2].title).not.toBe(m.title);
});
it("protects event capacity from routine manual sends without blocking authorized announcements",async()=>{
 installCalendar();await setup();
 await post({action:"exception",kind:"special",from_day:"2026-12-04",name:"Holiday",time_local:"12:00",copy:custom});
 goTo("2026-12-04","09:00");
 await post(manual("first"));
 await post(manual("second",1),409);
 await post({...manual("urgent",1),kind:"announcement"},200,"test","approval");
 expect(send).toHaveBeenCalledTimes(2);
});
