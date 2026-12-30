import {calendar} from "./notificationCalendar";
import {exceptionFor} from "../../src/lib/notificationCalendar";
import { getFcmAuth } from "./fcmAuth";
import { sendFcmMessage } from "../api/notifications/_fcm";
import type { Env } from "./d1r2";
import { applies, at, copyError, dayOf, local, quiet, type Copy, type Schedule } from "../../src/lib/notificationRules";
import { check, list, RoomError, schedules, selection, rotation, settings, type Settings } from "./notificationStore";

type Reservation = Copy & {
  id:string; kind:"routine"|"scheduled"|"announcement"|"test"; audience:string; topic?:string|null;
  schedule_id?:string; message_id?:string; collection_id?:string|null; cycle?:number;
  scheduled_at:number; occurrence?:string; skip?:string;
};
type Job=Reservation & {deadline:number;accepted:number;attempted:number;uncertain:number;attempts:number;
 last_recipient:number;max_recipient:number;detail:string|null;status:string;updated:number};
const pageSize=35;
const active = (s:Settings,scheduled:boolean)=> s.migrated && s.checked_at && !s.stopped && (!scheduled || !s.paused);
const windowEnd=(time:number)=>at(dayOf(time),"22:00");
export const countToday=async(db:D1Database,day:string)=>
 (await db.prepare(`SELECT count(*) n FROM notification_dispatches WHERE day=? AND kind IN ('scheduled','routine','legacy')
 AND status NOT IN ('cancelled','expired','skipped')`).bind(day).first<{n:number}>())?.n || 0;

export async function reserve(db:D1Database,r:Reservation,rev:number) {
  const now=Date.now(), day=dayOf(r.scheduled_at);
  const deadline=Math.min(r.scheduled_at+30*60000, windowEnd(r.scheduled_at),r.expires_at || Infinity);
  let skip=r.skip;
  if(!skip) {
    check(!copyError(r),copyError(r));
    if(quiet(local(now).slice(-5)) || now>=deadline) skip="Outside the delivery window";
  }
  const insert=(reason?:string)=>db.prepare(`INSERT INTO notification_dispatches
   (id,kind,audience,topic,schedule_id,occurrence,message_id,collection_id,cycle,scheduled_at,day,
    deadline,status,title,body,screen,deep_link,updated,detail,max_recipient)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CASE WHEN ?='all' THEN COALESCE((SELECT max(rowid) FROM notification_tokens),0) ELSE 0 END
   FROM notification_settings WHERE id=1 AND revision=? AND migrated=1 AND checked_at>0
   AND stopped=0 AND (paused=0 OR ?<>'scheduled')
   AND NOT EXISTS (SELECT 1 FROM notification_dispatches WHERE id=? OR (schedule_id=? AND occurrence=?))
   ON CONFLICT DO NOTHING`).bind(r.id,r.kind,r.audience,r.topic||null,r.schedule_id||null,r.occurrence||null,
      r.message_id||null,r.collection_id||null,r.cycle||null,r.scheduled_at,day,deadline,reason?"skipped":"pending",
      r.title,r.body,r.screen||"drop",r.deep_link||null,now,reason||null,r.audience,rev,r.kind,r.id,r.schedule_id||null,r.occurrence||null).run();
  try{
    const saved=await insert(skip);
    return !!saved.meta.changes && !skip;
  }catch(err){
    if(String(err).includes("Reserved for special date"))throw new RoomError("One daily slot is reserved for today's special notification.",409);
    if(!String(err).includes("Routine daily cap reached")) throw err;
    await insert("Routine daily cap reached");
    if(r.kind!=="scheduled") throw new RoomError("Daily cap reached.",409);
    return false;
  }
}

// A single database batch settles both the immutable snapshot's outcome and
// rotation. No successful use is recorded on a confirmed provider failure.
async function finish(db:D1Database,j:Job,status:string,detail:string) {
  if(status!=="pending" && (j.uncertain || status==="unknown")) status="unknown";
  else if(status!=="pending" && j.accepted>0) status="accepted";
  const now=Date.now();
  const stmts=[db.prepare(`UPDATE notification_dispatches SET status=?,updated=?,detail=?,accepted=?,attempted=?,
    last_recipient=?,uncertain=? WHERE id=? AND attempts=? AND status='dispatching'`)
    .bind(status,now,detail.slice(0,400),j.accepted,j.attempted,j.last_recipient,j.uncertain,j.id,j.attempts)];
  if(j.cycle && j.schedule_id && j.collection_id && j.message_id && (status==="accepted" || status==="unknown")){
    stmts.push(db.prepare(`INSERT INTO notification_cycles(schedule_id,collection_id,cycle,previous)
      SELECT schedule_id,collection_id,cycle,message_id FROM notification_dispatches WHERE id=? AND changes()=1
      ON CONFLICT(schedule_id,collection_id) DO UPDATE SET
      previous=excluded.previous,initial_order=CASE WHEN cycle=excluded.cycle THEN initial_order ELSE NULL END,cycle=excluded.cycle`).bind(j.id));
    stmts.push(db.prepare(`INSERT INTO notification_usage(schedule_id,collection_id,message_id,cycle,outcome,used_at)
      SELECT schedule_id,collection_id,message_id,cycle,status,? FROM notification_dispatches WHERE id=? AND changes()=1
      ON CONFLICT(schedule_id,collection_id,message_id) DO UPDATE SET
      cycle=excluded.cycle,outcome=excluded.outcome,used_at=excluded.used_at`).bind(now,j.id));
  }
  await db.batch(stmts);
}

async function allowed(db:D1Database,j:Job,checkPause:boolean) {
  const guard=await db.prepare(`SELECT 1 FROM notification_settings cfg
    JOIN notification_dispatches d ON d.id=? AND d.status='dispatching' AND d.attempts=?
    WHERE cfg.id=1 AND cfg.migrated=1 AND cfg.checked_at>0 AND cfg.stopped=0
    AND (d.kind<>'scheduled' OR (cfg.paused=0 AND (d.id LIKE 'special:%' OR EXISTS(SELECT 1 FROM notification_schedules
      WHERE id=d.schedule_id AND is_enabled=1 AND archived=0))))
    ${checkPause?`AND NOT EXISTS(SELECT 1 FROM notification_exceptions e WHERE e.schedule_id=d.schedule_id
        AND e.kind='pause' AND d.day BETWEEN e.from_day AND e.through_day)`:""}
    AND (d.message_id IS NULL OR EXISTS(SELECT 1 FROM notification_messages m
      JOIN notification_collections c ON c.id=m.collection_id AND c.archived=0
      WHERE m.id=d.message_id AND m.is_active=1 AND m.archived=0 AND
       m.title=d.title AND m.body=d.body AND (m.expires_at IS NULL OR m.expires_at>?)))`).bind(j.id,j.attempts,Date.now()).first();
  return !!guard && Date.now()<j.deadline && !quiet(local(Date.now()).slice(-5));
}

export async function deliver(env:Env,id:string,checkPause=false) {
  const db=env.DB;
  const j=await db.prepare(`UPDATE notification_dispatches SET status='dispatching',attempts=attempts+1,
    attempted_at=coalesce(attempted_at,?),updated=? WHERE id=? AND status='pending' RETURNING *`)
    .bind(Date.now(),Date.now(),id).first<Job>();
  if(!j)return;
  const stop=()=>finish(db,j,Date.now()>=j.deadline?"expired":"cancelled","Dispatch stopped or eligibility changed");
  type Recipient={token?:string;topic?:string;rid?:number};
  let recipients:Recipient[]=[];
  let auth:Awaited<ReturnType<typeof getFcmAuth>>;
  try {
    if(!await allowed(db,j,checkPause)) return stop();
    if(j.audience==="all"){
      recipients=await list<Recipient>(db.prepare(`SELECT rowid rid,token FROM notification_tokens
        WHERE is_active=1 AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?`).bind(j.last_recipient,j.max_recipient,pageSize+1));
    } else if(j.audience==="topic" && j.topic) recipients=[{topic:j.topic}];
    else if(j.kind==="test" && env.NOTIFICATION_TEST_TOKEN) recipients=[{token:env.NOTIFICATION_TEST_TOKEN}];
    if(!recipients.length) return finish(db,j,"skipped","No eligible recipients");
    auth=await getFcmAuth(env);
  } catch {return finish(db,j,"failed","Recipient lookup or FCM authorization failed before dispatch");}

  const stale:string[]=[];
  let detail=j.detail || "";
  // Bound provider fan-out and check the authoritative stop before each group.
  for(let i=0;i<Math.min(pageSize,recipients.length);i+=4){
    if(!await allowed(db,j,checkPause)) return stop();
    const ttl=Math.floor((j.deadline-Date.now())/1000);
    if(ttl<=0)return finish(db,j,"expired","Delivery window closed");
    const batch=recipients.slice(i,i+4);
    const results=await Promise.allSettled(batch.map(recipient=>sendFcmMessage(env,auth.accessToken,{
      token:recipient.token,topic:recipient.topic,projectId:auth.projectId,title:j.title,body:j.body,ttl,
      data:{screen:j.screen||"drop",action:j.screen==="drop"?"drop":"navigate",dispatch_id:id,
        ...(j.deep_link?{deep_link:j.deep_link}:{})}
    })));
    results.forEach((result,k)=>{
      j.attempted++;
      if(result.status==="rejected" || result.value.unknown){ j.uncertain=1;detail="FCM acceptance uncertain"; }
      else if(result.value.success){ j.accepted++;detail ||= result.value.provider || "Accepted by FCM"; }
      else {
        detail=result.value.error || "Provider rejected request";
        if(result.value.unregistered && j.audience==="all") stale.push(batch[k].token!);
      }
    });
    j.last_recipient=batch[batch.length-1].rid || 0;
  }
  if(stale.length) await db.prepare("UPDATE notification_tokens SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE token IN ("+stale.map(()=>"?").join(",")+")").bind(...stale).run().catch(()=>undefined);
  await finish(db,j,recipients.length>pageSize?"pending":j.accepted?"accepted":"failed",detail);
}

export async function runNotifications(env:Env){
  const db=env.DB,now=Date.now();
  const state=await settings(db);
  const stale=await list<Job>(db.prepare("SELECT * FROM notification_dispatches WHERE status='dispatching' AND updated<? ORDER BY updated LIMIT 2").bind(now-600000));
  for(const j of stale) await finish(db,j,"unknown","Worker interrupted. Do not retry.");
  if(!active(state,false))return;
  const day=dayOf(now);
  const {ready,rows}=state.paused?{ready:false,rows:[]}:await calendar(db,day,true);
  if(!state.paused){
    const event=rows.find(x=>x.kind==="special");
    if(event){
      const ms=at(day,event.time_local);
      if(ms<=now&&now-ms<300000){
        const {copy,message_id,collection_id}=event.payload;
        await reserve(db,{...copy!,id:"special:"+day,kind:"scheduled",audience:"all",scheduled_at:ms,
          occurrence:local(ms),message_id,collection_id},state.revision);
      }
    }
    const due=(await schedules(db,true)).filter(s=>{
      const day=dayOf(now),ms=at(day,s.time_local);
      return applies(s,day) && ms<=now && now-ms<300000;
    });
    for(const s of due.slice(0,2)){
      const ms=at(dayOf(now),s.time_local);
      const occurrence=local(ms);
      const edit=exceptionFor(rows,s,day);
      const skip=edit?.kind==="special"?"Replaced by special date":edit?.kind==="pause"?"Automation paused":edit?.kind==="skip"?"Skipped by admin":quiet(s.time_local)?"Quiet hours":undefined;
      const sel=skip||edit?null:await selection(db,s,now);
      const replacement=edit?.kind==="replace"?edit.payload:null;
      const chosen=replacement?.message_id?await rotation(db,s,s.collection_id,now,undefined,replacement.message_id):null;
      const m=chosen&&!chosen.choice?null:replacement?.copy||sel?.choice;
      await reserve(db,{id:"auto:"+s.id+":"+occurrence,occurrence,kind:"scheduled",schedule_id:s.id,
        audience:s.target,topic:s.topic,scheduled_at:ms,message_id:sel?.choice?.id??replacement?.message_id,
        collection_id:sel?.source??replacement?.collection_id,cycle:sel?.cycle??chosen?.cycle,
        title:m?.title||"",body:m?.body||"",screen:m?.screen,deep_link:m?.deep_link,expires_at:m?.expires_at,
        skip:skip||(!m?"No eligible messages":undefined)},state.revision);
    }
  }
  const queued=await db.prepare("SELECT id FROM notification_dispatches WHERE status='pending' ORDER BY updated,id LIMIT 1").first<{id:string}>();
  if(queued) await deliver(env,queued.id,ready);
}
