import type { Env } from "./d1r2";
import { type Schedule, type Message, capacity, scheduleError, copyError } from "../../src/lib/notificationRules";

export type Settings = { revision:number; paused:number; stopped:number; migrated:number; checked_at:number };
export type Group = { id:string; name:string; manual:number; archived:number };
export class RoomError extends Error { constructor(message:string, readonly status=400){super(message)} }
export function check(ok:unknown, message:string, code=400):asserts ok {if(!ok) throw new RoomError(message,code)}
export const list = async <T>(s:D1PreparedStatement) => (await s.all<T>()).results;
export async function settings(db:D1Database) {
  const row=await db.prepare("SELECT * FROM notification_settings WHERE id=1").first<Settings>();
  check(row,"Control Room migration required.",503);
  return row;
}
export async function schedules(db:D1Database, enabledOnly=false){
  const rows = await list<Schedule>(db.prepare("SELECT * FROM notification_schedules WHERE archived=0 "+(enabledOnly?"AND is_enabled=1 ":"")+"ORDER BY time_local,id LIMIT 33"));
  check(rows.length<=32,"Review imported schedules. Maximum 32.",409);
  return rows;
}
export const groups=(db:D1Database)=>list<Group>(db.prepare("SELECT * FROM notification_collections WHERE archived=0 ORDER BY name LIMIT 64"));
export function audit(db:D1Database, action:string, entity:string) {
  return db.prepare("INSERT INTO notification_audit(action,entity,actor) VALUES(?,?,'admin')").bind(action,entity);
}
export async function mutation(db:D1Database, revision:number, action:string, id:string, writes:D1PreparedStatement[]) {
  check(Number.isSafeInteger(revision),"Refresh before editing.",409);
  await db.batch([
    db.prepare("UPDATE notification_settings SET revision=? WHERE id=1").bind(revision+1),
    ...writes,audit(db,action,id)
  ]);
}

// Use the same eligibility calculation for read-only previews and reservations.
// A stable pseudo-random priority per cycle means a preview never moves the cursor.
function rank(key:string){
  let h=2166136261;
  for(let i=0;i<key.length;i++) h=Math.imul(h^key.charCodeAt(i),16777619);
  h=Math.imul(h^(h>>>16),0x7feb352d);
  return (h^(h>>>15))>>>0;
}
type Candidate=Message & { used_cycle:number|null; outcome:string|null };
type Cycle={cycle:number;previous:string|null;initial_order:string|null};
async function loadRotation(db:D1Database,s:Schedule,group:string,when:number) {
  const [state,rows]=await Promise.all([
    db.prepare("SELECT * FROM notification_cycles WHERE schedule_id=? AND collection_id=?").bind(s.id,group).first<Cycle>(),
    list<Candidate>(db.prepare(`SELECT m.*, u.cycle used_cycle,u.outcome FROM notification_messages m
      JOIN notification_collections c ON m.collection_id=c.id AND c.archived=0 AND c.manual=0
      LEFT JOIN notification_usage u ON u.message_id=m.id AND u.schedule_id=? AND u.collection_id=m.collection_id
      WHERE m.collection_id=? AND m.archived=0 AND m.is_active=1 AND (m.expires_at IS NULL OR m.expires_at>?)
      LIMIT ?`).bind(s.id,group,when,capacity+1))
  ]);
  check(rows.length<=capacity,"Collection exceeds the safe rotation limit.",409);
  return {state,rows};
}
// A projection owns its own snapshot. Never persist projected usage.
export type Projection=Map<string,Awaited<ReturnType<typeof loadRotation>>>;
export async function rotation(db:D1Database,s:Schedule,group:string,when:number,projection?:Projection,preferred?:string,previewOnly=false) {
  const snapshot=projection?.get(group) ?? await loadRotation(db,s,group,when);
  projection?.set(group,snapshot);
  const state=snapshot.state,rows=snapshot.rows.filter(m=>!m.expires_at||m.expires_at>when);
  let cycle=state?.cycle || 1;
  const usable=rows.filter(m=>m.outcome!=="unknown");
  let remaining=usable.filter(m=>m.used_cycle!==cycle);
  const used=usable.length-remaining.length;
  const exhausted=!remaining.length && usable.length>0;
  if(exhausted && s.repeats){cycle++;remaining=usable;}
  const order:string[]=state?.initial_order && state.cycle===cycle?JSON.parse(state.initial_order):[];
  const prior=new Map(order.map((id,i)=>[id,i]));
  const score=(id:string)=>prior.get(id) ?? (capacity+rank(s.id+":"+cycle+":"+id));
  remaining.sort((a,b)=>score(a.id)-score(b.id)||a.id.localeCompare(b.id));
  if(remaining.length>1 && remaining[0].id===state?.previous && !order.length) remaining.push(remaining.shift()!);
  const choice=preferred?usable.find(m=>m.id===preferred):remaining[0];
  if(projection && choice && !previewOnly){
    choice.used_cycle=cycle;
    snapshot.state={cycle,previous:choice.id,initial_order:state?.cycle===cycle?state.initial_order:null};
  }
  return {choice:choice || null,cycle,used,remaining:remaining.length,total:rows.length,unknown:rows.length-usable.length,exhausted};
}
export async function selection(db:D1Database,s:Schedule,when:number,projection?:Projection) {
  const primary=await rotation(db,s,s.collection_id,when,projection);
  if(primary.choice) return {...primary,source:s.collection_id};
  if(s.fallback_collection){
    const backup=await rotation(db,s,s.fallback_collection,when,projection);
    if(backup.choice)return {...primary,choice:backup.choice,cycle:backup.cycle,source:s.fallback_collection};
  }
  if(s.fallback_message){
    const one=await db.prepare(`SELECT m.* FROM notification_messages m JOIN notification_collections c
      ON m.collection_id=c.id AND c.archived=0 AND c.manual=0 WHERE m.id=? AND m.is_active=1 AND m.archived=0
      AND (m.expires_at IS NULL OR m.expires_at>?) AND NOT EXISTS
      (SELECT 1 FROM notification_dispatches WHERE schedule_id=? AND message_id=? AND status='unknown')`)
      .bind(s.fallback_message,when,s.id,s.fallback_message).first<Message>();
    if(one)return {...primary,choice:one,source:null};
  }
  return {...primary,source:null};
}
export async function validateSchedule(db:D1Database, row:Schedule, others:Schedule[]) {
  const error=scheduleError(row,others);
  check(!error,error);
  const valid=await groups(db);
  for(const id of [row.collection_id,row.fallback_collection].filter(Boolean))
    check(valid.some(c=>c.id===id && !c.manual),"Select an available routine collection.");
  if(row.fallback_message)check(await db.prepare(`SELECT 1 FROM notification_messages m JOIN notification_collections c
    ON m.collection_id=c.id WHERE m.id=? AND c.archived=0 AND c.manual=0 AND m.is_active=1 AND m.archived=0
    AND (m.expires_at IS NULL OR m.expires_at>?)`).bind(row.fallback_message,Date.now()).first(),"Fallback message is unavailable.");
}

export async function activationCheck(env:Env) {
  const db=env.DB;
  const required:Record<string,string>={
    notification_messages:"id title body screen is_active collection_id archived expires_at deep_link source_index",
    notification_schedules:"id name message_id time_local timezone days_of_week is_enabled target topic collection_id starts ends archived repeats fallback_collection fallback_message content_file_id",
    notification_collections:"id name archived manual source_file",
    notification_cycles:"schedule_id collection_id cycle previous initial_order",
    notification_usage:"schedule_id collection_id message_id cycle outcome used_at",
    notification_dispatches:"id schedule_id occurrence day scheduled_at attempted_at deadline kind status title body screen deep_link audience topic attempts accepted attempted last_recipient max_recipient detail uncertain updated cycle message_id collection_id",
    notification_tokens:"token is_active updated_at",
    notification_settings:"paused stopped revision migrated checked_at",
    notification_audit:"action entity actor created_at"
  };
  const schema=await db.batch<{name:string}>(Object.keys(required).map(t=>db.prepare("PRAGMA table_info("+t+")")));
  Object.values(required).forEach((cols,i)=>check(cols.split(" ").every(c=>schema[i].results.some(r=>r.name===c)),"Incomplete notification schema.",503));
  const guards=await db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('nc_limit','nc_revision','idx_nc_inflight')").first<{n:number}>();
  check(guards?.n===3,"Missing notification safety guards.",503);
  const state=await settings(db);
  check(state.migrated,"Reconcile legacy files and rotation before activation.",409);
  const all=await schedules(db);
  for(const s of all.filter(x=>x.is_enabled)) await validateSchedule(db,s,all);
}
