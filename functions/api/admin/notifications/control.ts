import {calendar,changeCalendar,project} from "../../../_shared/notificationCalendar";
import {nextSlots} from "../../../../src/lib/notificationCalendar";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import type { PagesFunction } from "../../../_shared/pages";
import { activationCheck, audit, check, groups, list, mutation, RoomError, schedules, selection, settings, validateSchedule } from "../../../_shared/notificationStore";
import { countToday, deliver, reserve } from "../../../_shared/notificationDispatch";
import { reconcileLegacyNotifications } from "../../../_shared/notificationMigration";
import { type Copy, type Schedule, applies, at, capacity, copyError, dayOf, local, maxRows, nextRun, quiet } from "../../../../src/lib/notificationRules";

function handle(error:unknown) {
  if(error instanceof RoomError) return json({error:error.message},{status:error.status});
  if(/Refresh before editing|UNIQUE constraint/.test(String(error)))return json({error:"A name or entry already exists, or the library changed. Refresh and retry."},{status:409});
  const detail = error instanceof Error ? error.message : String(error || "");
  return json({error:"Control Room unavailable. Check migration 043 and database access.", ...(detail ? {detail: detail.slice(0, 300)} : {})},{status:503});
}
function text(value:unknown,max=100) {
  check(typeof value==="string" && value.trim() && value.length<=max,"Invalid or missing field.");
  return value.trim();
}
function clean(row:Copy) {
  const error=copyError(row);
  check(!error,error);
  return {title:row.title.trim(),body:row.body.trim(),screen:row.screen||"drop",deep_link:row.deep_link||null,expires_at:row.expires_at??null};
}
async function library(db:D1Database,q:URLSearchParams) {
  const clauses=["m.collection_id IS NOT NULL"];
  const values:(string|number)[]=[];
  const where=(condition:string,value:string)=>{clauses.push(condition);values.push(value)};
  if(q.get("group"))where("m.collection_id=?",q.get("group")!);
  if(q.get("search"))where("instr(lower(m.title||' '||m.body),lower(?))>0",q.get("search")!.slice(0,120));
  const filter=q.get("filter");
  const schedule=q.get("schedule_id");
  const usage="(SELECT count(*) FROM notification_dispatches d WHERE d.message_id=m.id AND d.accepted>0 AND d.kind<>'test'"+(schedule?" AND d.schedule_id=?":"")+")";
  const filters:Record<string,string>={active:"m.archived=0 AND m.is_active=1",disabled:"m.archived=0 AND m.is_active=0",archived:"m.archived=1",
    used:usage+">0",unused:usage+"=0"};
  if(filter && Object.hasOwn(filters,filter))clauses.push(filters[filter]);
  if(schedule){
    if(filter==="used"||filter==="unused")values.push(schedule);
    values.unshift(schedule);
  }
  const offset=Math.max(0,Number.parseInt(q.get("offset")||"0",10)||0);
  const sort=q.get("sort")==="usage"?"uses DESC,":"";
  const rows=await list(db.prepare(`SELECT m.*, ${usage} uses FROM notification_messages m WHERE ${clauses.join(" AND ")}
     ORDER BY ${sort}m.created_at DESC,m.id LIMIT 51 OFFSET ?`).bind(...values,offset));
  return {rows:rows.slice(0,50),more:rows.length>50};
}
async function history(db:D1Database,q:URLSearchParams) {
  const conditions=["1=1"], values:(string|number)[]=[];
  for(const field of ["day","status","schedule_id","message_id","collection_id"]) if(q.get(field)){
    conditions.push(field+"=?"); values.push(q.get(field)!.slice(0,150));
  }
  const kind=q.get("kind");
  if(kind==="special")conditions.push("id LIKE 'special:%'");
  else if(kind==="scheduled")conditions.push("kind='scheduled' AND id NOT LIKE 'special:%'");
  else if(kind){conditions.push("kind=?");values.push(kind)}
  if(q.get("from")){conditions.push("day>=?");values.push(q.get("from")!)}
  if(q.get("until")){conditions.push("day<=?");values.push(q.get("until")!)}
  if(q.get("search")){conditions.push("instr(lower(title||' '||body||' '||id),lower(?))>0");values.push(q.get("search")!.slice(0,120));}
  const offset=Math.max(0,parseInt(q.get("offset")||"0",10)||0);
  const rows=await list(db.prepare("SELECT * FROM notification_dispatches WHERE "+conditions.join(" AND ")+" ORDER BY scheduled_at DESC,id LIMIT 26 OFFSET ?").bind(...values,offset));
  return {rows:rows.slice(0,25),more:rows.length>25};
}
async function overview(env:Env){
  const db=env.DB,now=Date.now(),day=dayOf(now);
  const [state,plans,collections,latest,today,count,log]=await Promise.all([
    settings(db),schedules(db),
    list(db.prepare(`SELECT c.*,count(m.id) total,
      sum(CASE WHEN m.is_active=1 AND m.archived=0 AND (m.expires_at IS NULL OR m.expires_at>?) THEN 1 ELSE 0 END) active,
      sum(CASE WHEN m.is_active=0 AND m.archived=0 THEN 1 ELSE 0 END) disabled,
      sum(CASE WHEN EXISTS(SELECT 1 FROM notification_dispatches d WHERE d.message_id=m.id AND d.accepted>0 AND d.kind<>'test') THEN 1 ELSE 0 END) used
      FROM notification_collections c LEFT JOIN notification_messages m ON m.collection_id=c.id
      GROUP BY c.id ORDER BY c.archived,c.name LIMIT 64`).bind(now)),
    db.prepare("SELECT * FROM notification_dispatches ORDER BY scheduled_at DESC LIMIT 1").first(),
    list(db.prepare("SELECT * FROM notification_dispatches WHERE day=? ORDER BY scheduled_at DESC LIMIT 50").bind(day)),
    countToday(db,day),list(db.prepare("SELECT * FROM notification_audit ORDER BY id DESC LIMIT 15"))
  ]);
  const {ready,rows}=await calendar(db,day);
  const next=plans.map(s=>({...s,next:nextSlots(rows,s,now,1)[0]?.when??null}));
  const first=next.filter(s=>s.is_enabled && s.next).sort((a,b)=>a.next!-b.next!)[0];
  const preview=first && state.migrated?await selection(db,first,first.next!):null;
  return {calendarReady:ready,exceptions:rows,state,plans:next,collections,latest,today,count,log,now,preview,first:first?.id,
    testReady:!!env.NOTIFICATION_TEST_TOKEN,announcementReady:!!env.NOTIFICATION_ANNOUNCEMENT_TOKEN};
}
export const onRequestGet:PagesFunction<Env>=async({request,env})=>{
  const denied=requireAdmin(request,env); if(denied)return denied;
  const q=new URL(request.url).searchParams, db=env.DB;
  try{
    switch(q.get("view")){
      case "history":return json(await history(db,q));
      case "library":return json(await library(db,q));
      case "queue":{
        const now=Date.now(),state=await settings(db);
        const s=(await schedules(db)).find(x=>x.id===q.get("id"));check(s,"Schedule missing.",404);
        const {rows}=await calendar(db,dayOf(now));
        return json(await project(db,s,rows,state.revision,now));
      }
      case "preview":{
        const s=(await schedules(db)).find(x=>x.id===q.get("id"));check(s,"Schedule missing.",404);
        return json(await selection(db,s,nextRun(s,Date.now()) || Date.now()));
      }
      default:return json(await overview(env));
    }
  }catch(e){return handle(e)}
};

async function send(env:Env,p:Record<string,any>,request:Request){
  const db=env.DB,now=Date.now(),state=await settings(db);
  check(!state.stopped && state.checked_at && state.migrated,"Emergency stop active or migration incomplete.",409);
  check(!quiet(local(now).slice(-5)),"Quiet hours are active.",409);
  const kind=p.kind;
  check(["test","routine","announcement"].includes(kind) && p.confirm===true,"Confirm the dispatch type and audience.");
  check(typeof p.id==="string" && /^[a-zA-Z0-9_-]{12,80}$/.test(p.id),"A stable request ID is required.");
  const id="manual:"+p.id;
  if(kind==="announcement") check(env.NOTIFICATION_ANNOUNCEMENT_TOKEN && request.headers.get("X-Announcement-Token")===env.NOTIFICATION_ANNOUNCEMENT_TOKEN,"Announcement authorization required.",403);
  if(kind==="test") check(env.NOTIFICATION_TEST_TOKEN,"No test device configured.",409);
  const copy=clean(p.copy);
  check(!copy.expires_at || copy.expires_at>now,"Message expired.");
  const audience=kind==="test"?"test":p.audience;
  check(audience==="all" || (audience==="test" && kind==="test") || (audience==="topic" && typeof p.topic==="string" && /^[\w.%-]{1,128}$/.test(p.topic)),"Invalid audience.");
  const topic=audience==="topic"?p.topic:null;
  let collectionId:string|null=null;
  if(p.message_id){
    const item=await db.prepare(`SELECT m.*,c.manual FROM notification_messages m JOIN notification_collections c ON c.id=m.collection_id
       WHERE m.id=? AND m.archived=0 AND c.archived=0 AND m.is_active=1`).bind(text(p.message_id)).first<Copy & {manual:number;collection_id:string}>();
    check(item && JSON.stringify(clean(item))===JSON.stringify(copy),"Saved copy changed or is unavailable.",409);
    collectionId=item.collection_id;
  }
  const existing=await db.prepare("SELECT * FROM notification_dispatches WHERE id=?").bind(id).first<any>();
  if(existing){
    check(existing.title===copy.title && existing.body===copy.body && existing.kind===kind && existing.audience===audience && existing.topic===topic,"Request ID already used.",409);
    return existing;
  }
  check(p.count===await countToday(db,dayOf(now)) && p.day===dayOf(now),"Daily count changed. Review before sending.",409);
  const created=await reserve(db,{...copy,id,kind,audience,topic,scheduled_at:now,collection_id:collectionId,message_id:p.message_id||null},state.revision);
  if(created) await deliver(env,id);
  const saved=await db.prepare("SELECT * FROM notification_dispatches WHERE id=?").bind(id).first();
  check(saved,"Settings changed, review the send again.",409);
  return saved;
}

async function write(env:Env,p:Record<string,any>,request:Request){
  const db=env.DB,op=text(p.action,30),rev=p.revision;
  if(op==="stop" || op==="pause"){
    await db.batch([db.prepare("UPDATE notification_settings SET "+(op==="stop"?"stopped=1,":"")+"paused=1, revision=revision+1 WHERE id=1"),
      audit(db,op,"automation")]);
    return {success:true};
  }
  if(op==="unlock" || op==="resume"){
    check(p.confirm===true,"Confirmation required.");
    await activationCheck(env);
    if(op==="resume")check(!(await settings(db)).stopped,"Clear emergency stop first.",409);
    await mutation(db,rev,op,"automation",[db.prepare("UPDATE notification_settings SET "+(op==="resume"?"paused=0":"stopped=0")+",checked_at=? WHERE id=1").bind(Date.now())]);
    return {success:true};
  }
  if(op==="send")return send(env,p,request);
  if(op==="reconcile"){
    return reconcileLegacyNotifications(env, rev, {
      dryRun: p.dryRun === true,
      forceResetCorruptRotation: p.forceResetCorruptRotation === true,
    });
  }
  if(op==="backup"){
    check(typeof p.original==="string" && p.original.length && new TextEncoder().encode(p.original).length<=2097152,"Maximum original size is 2 MiB.");
    const key="notification-imports/"+crypto.randomUUID()+".txt";
    await env.MEMES_BUCKET.put(key,p.original,{httpMetadata:{contentType:"text/plain;charset=utf-8"}});
    await audit(db,op,key).run();
    return {key};
  }
  const state=await settings(db);
  check(state.revision===rev,"Refresh before editing.",409);
  check(state.migrated,"Complete legacy migration before editing.",409);
  const available=await groups(db);
  const validGroup=(id:string)=>check(available.some(g=>g.id===id),"Choose an active collection.");
  const plans=await schedules(db);
  if(op==="exception"||op==="removeException")return changeCalendar(db,p,plans,rev);
  if((op==="save"&&p.id)||(op==="bulk"&&["archive","move","disable"].includes(p.mode))){
    const targets=op==="save"?[p.id]:p.ids;
    check(Array.isArray(targets),"Select messages.");
    const {rows}=await calendar(db,dayOf(Date.now()));
    check(!rows.some(e=>e.payload.message_id&&targets.includes(e.payload.message_id)&&at(e.from_day,e.time_local)+1800000>Date.now()
      &&(!e.schedule_id||plans.some(s=>s.id===e.schedule_id))),"A message is assigned to an upcoming send. Replace or restore that assignment first.",409);
  }
  const writes:D1PreparedStatement[]=[];
  const id=p.id?text(p.id):crypto.randomUUID();
  if(op==="group"){
    const name=text(p.name,64);
    if(p.id){
      check(await db.prepare("SELECT id FROM notification_collections WHERE id=?").bind(id).first(),"Collection missing.",404);
      writes.push(db.prepare("UPDATE notification_collections SET name=?,archived=0,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(name,id));
    }else{
      const n=await db.prepare("SELECT count(*) n FROM notification_collections").first<{n:number}>();
      check(n!.n<64,"Limit of 64 collections reached.");
      writes.push(db.prepare("INSERT INTO notification_collections(id,name,manual) VALUES(?,?,?)").bind(id,name,p.manual===true?1:0));
    }
  }else if(op==="archiveGroup"){
    validGroup(id);
    check(p.confirm===true && !plans.some(s=>s.collection_id===id || s.fallback_collection===id),"Resolve associated schedules and confirm archive.",409);
    check(!await db.prepare("SELECT 1 FROM notification_messages WHERE collection_id=? AND archived=0 LIMIT 1").bind(id).first(),"Move or archive messages first.",409);
    writes.push(db.prepare("UPDATE notification_collections SET archived=1,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(id));
  }else if(op==="deleteGroup"){
    check(p.confirm===true,"Confirm permanent collection deletion.");
    const target=await db.prepare("SELECT id FROM notification_collections WHERE id=?").bind(id).first();
    check(target,"Collection missing.",404);
    check(!await db.prepare("SELECT 1 FROM notification_messages WHERE collection_id=? LIMIT 1").bind(id).first(),"Move all messages (including archived) out of this collection before deleting.",409);
    check(!await db.prepare("SELECT 1 FROM notification_schedules WHERE collection_id=? OR fallback_collection=? LIMIT 1").bind(id,id).first(),"Reassign or remove schedules referencing this collection before deleting.",409);
    check(!await db.prepare("SELECT 1 FROM notification_cycles WHERE collection_id=? LIMIT 1").bind(id).first() &&
          !await db.prepare("SELECT 1 FROM notification_dispatches WHERE collection_id=? LIMIT 1").bind(id).first(),"Collection has rotation or dispatch history; archive it instead.",409);
    writes.push(db.prepare("DELETE FROM notification_collections WHERE id=?").bind(id));
  }else if(op==="schedule"){
    const r=p.schedule as Schedule;
    check(r && [0,1].includes(r.is_enabled) && [0,1].includes(r.repeats),"Invalid schedule flags.");
    const s={...r,id};
    check(p.id?plans.some(row=>row.id===id):plans.length<32,"Schedule missing or limit of 32 reached.");
    await validateSchedule(db,s,plans);
    const prev=plans.find(a=>a.id===id);
    if(prev&&(prev.time_local!==s.time_local||prev.collection_id!==s.collection_id||prev.target!==s.target||prev.topic!==s.topic||prev.days_of_week!==s.days_of_week||prev.starts!==s.starts||prev.ends!==s.ends)){
      const {rows}=await calendar(db,dayOf(Date.now()));
      check(!rows.some(e=>e.schedule_id===id&&e.kind!=="pause"&&at(e.from_day,e.time_local)>Date.now()&&
        (prev.time_local!==s.time_local||prev.collection_id!==s.collection_id||prev.target!==s.target||prev.topic!==s.topic||!applies(s,e.from_day))),"Restore affected one-time edits before changing this schedule.",409);
    }
    const args=[s.name.trim(),s.collection_id,s.fallback_collection||null,s.fallback_message||null,s.time_local,s.timezone,
      s.days_of_week,s.target,s.target==="topic"?s.topic:null,s.starts||null,s.ends||null,s.is_enabled,s.repeats,id];
    writes.push(p.id?db.prepare(`UPDATE notification_schedules SET name=?,collection_id=?,fallback_collection=?,fallback_message=?,time_local=?,timezone=?,
      days_of_week=?,target=?,topic=?,starts=?,ends=?,is_enabled=?,repeats=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(...args)
      :db.prepare(`INSERT INTO notification_schedules(name,collection_id,fallback_collection,fallback_message,time_local,timezone,days_of_week,target,topic,
       starts,ends,is_enabled,repeats,id,message_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'control:collection')`).bind(...args));
  }else if(["archiveSchedule","disableSchedule","reset"].includes(op)){
    const s=plans.find(x=>x.id===id);check(s,"Schedule missing.",404);
    check(op==="disableSchedule" || p.confirm===true,"Confirm this change.");
    if(op==="reset"){
      check(!await db.prepare("SELECT 1 FROM notification_dispatches WHERE schedule_id=? AND status IN ('pending','dispatching')").bind(id).first(),"Dispatch in progress.",409);
      writes.push(db.prepare("DELETE FROM notification_usage WHERE schedule_id=?").bind(id),
        db.prepare("UPDATE notification_cycles SET cycle=cycle+1,initial_order=NULL WHERE schedule_id=?").bind(id));
    }else writes.push(db.prepare("UPDATE notification_schedules SET is_enabled=0,archived=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(op==="archiveSchedule"?1:0,id));
  }else if(op==="save" || op==="import"){
    validGroup(p.group);
    const source=op==="save"?[p.copy]:p.rows;
    check(Array.isArray(source) && source.length>0 && source.length<=maxRows,"Submit 1–25 rows at a time.");
    const rows=source.map(clean);
    const edit=op==="save" && !!p.id;
    const original=edit?await db.prepare("SELECT collection_id FROM notification_messages WHERE id=?").bind(id).first<{collection_id:string}>():null;
    if(edit)check(original?.collection_id,"Message missing.",404);
    if(edit && plans.some(s=>s.fallback_message===id)) check(!available.find(c=>c.id===p.group)?.manual,"Resolve fallback dependencies first.");
    const duplicates:number[]=[];
    const found=await db.batch(rows.map(r=>db.prepare("SELECT id FROM notification_messages WHERE title=? AND body=? AND id<>? LIMIT 1").bind(r.title,r.body,edit?id:"")));
    const keys=new Set<string>();
    rows.forEach((r,i)=>{
      const key=JSON.stringify([r.title,r.body]);
      if(found[i].results.length || keys.has(key)){duplicates.push(i);return;}
      keys.add(key);
      const args=[r.title,r.body,r.screen,r.deep_link,r.expires_at,p.group,op==="save"?id:crypto.randomUUID()];
      writes.push(edit?db.prepare("UPDATE notification_messages SET title=?,body=?,screen=?,deep_link=?,expires_at=?,collection_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(...args)
       :db.prepare("INSERT INTO notification_messages(title,body,screen,deep_link,expires_at,collection_id,id) VALUES(?,?,?,?,?,?,?)").bind(...args));
    });
    if(op==="save")check(!duplicates.length,"Exact duplicate already in the library.",409);
    const size=await db.prepare("SELECT count(*) n FROM notification_messages WHERE collection_id=? AND archived=0").bind(p.group).first<{n:number}>();
    check(size!.n+writes.length-(original?.collection_id===p.group?1:0)<=capacity,"Collection limit of 500 reached.");
    if(writes.length)await mutation(db,rev,op,op==="save"?id:p.group,writes);
    return {id,inserted:writes.length,duplicates,revision:rev+(writes.length?1:0)};
  }else if(op==="bulk"){
    check(Array.isArray(p.ids) && p.ids.length>0 && p.ids.length<=maxRows,"Select 1–25 messages.");
    const ids=Array.from(new Set<string>(p.ids.map((v:unknown)=>text(v))));
    const clause=ids.map(()=>"?").join(",");
    const selected=await list<{id:string;collection_id:string;archived:number}>(db.prepare("SELECT id,collection_id,archived FROM notification_messages WHERE collection_id IS NOT NULL AND id IN ("+clause+")").bind(...ids));
    check(selected.length===ids.length,"A selected message is missing.",409);
    const changes:Record<string,string>={move:"collection_id=?",archive:"archived=1,is_active=0",disable:"is_active=0",enable:"is_active=1",restore:"archived=0,is_active=0"};
    check(Object.hasOwn(changes,p.mode),"Invalid bulk operation.");
    if(p.mode==="archive")check(p.confirm===true,"Confirm archive.");
    if(p.mode!=="enable" && plans.some(s=>s.fallback_message && ids.includes(s.fallback_message)))throw new RoomError("Resolve fallback dependencies first.",409);
    if(p.mode==="move")validGroup(p.group);
    if(p.mode==="enable")check(selected.every(r=>!r.archived),"Restore archived messages first.");
    if(p.mode==="move" || p.mode==="restore"){
      const targets=new Set(selected.map(r=>p.mode==="move"?p.group:r.collection_id));
      for(const target of targets){
        validGroup(target);
        const size=await db.prepare("SELECT count(*) n FROM notification_messages WHERE collection_id=? AND archived=0 AND id NOT IN ("+clause+")").bind(target,...ids).first<{n:number}>();
        check(size!.n+selected.filter(r=>p.mode==="move"?!r.archived:r.collection_id===target).length<=capacity,"Collection limit of 500 reached.");
      }
    }
    writes.push(db.prepare("UPDATE notification_messages SET "+changes[p.mode]+",updated_at=CURRENT_TIMESTAMP WHERE id IN ("+clause+")").bind(...(p.mode==="move"?[p.group]:[]),...ids));
    await mutation(db,rev,op+"-"+p.mode,ids.join(","),writes);
    return {success:true};
  }else throw new RoomError("Invalid notification action.");
  await mutation(db,rev,op,id,writes);
  return {id,success:true};
}
export const onRequestPost:PagesFunction<Env>=async({request,env})=>{
  const denied=requireAdmin(request,env);if(denied)return denied;
  try{
    check(request.headers.get("Content-Type")?.toLowerCase().includes("application/json"),"Use JSON.",415);
    const p=await request.json().catch(()=>null);
    check(p && typeof p==="object","Invalid payload.");
    return json(await write(env,p,request));
  }catch(e){return handle(e)}
};
