import React,{useState,useRef,useEffect,useCallback} from "react";
import {Bell,CalendarDays,Library,History,Settings,Plus,Upload,OctagonX,RefreshCw,X} from "lucide-react";
import {type Copy,type Message,type Schedule,copyError,parseCopy,exportCSV,local,quiet,dayOf,applies,nextRun,scheduleError,IST,maxRows,at,screens} from "../lib/notificationRules";
import "./notificationRoom.css";

type Group={id:string;name:string;manual:number;archived:number;active:number;total:number;used:number;disabled:number};
type Run=Copy & {id:string;kind:string;status:string;audience:string;topic?:string;message_id:string;schedule_id:string;attempted:number;accepted:number;detail:string;scheduled_at:number;attempted_at:number;attempts:number};
type Plan=Schedule & {next?:number|null};
type Preview={choice:Message|null;cycle:number;used:number;remaining:number;total:number;unknown:number;source:string};
type ReconcileSummary={dryRun:boolean;alreadyMigrated:boolean;filesProcessed:number;collectionsCreated:number;messagesImported:number;messagesReused:number;schedulesUpdated:number;rotationsPreserved:number;rotationsReset:number;disabledConflicts:{schedule_id:string;time_local:string;reason:string}[];corruptRotations:{schedule_id:string;content_file_id:string;reason:string}[]};
type Overview={now:number;state:{stopped:number;paused:number;migrated:number;revision:number};collections:Group[];plans:Plan[];latest:Run;today:Run[];count:number;first:string;preview:Preview;log:{id:number;action:string;entity:string;created_at:string}[];testReady:boolean;announcementReady:boolean};
type Page<T>={rows:T[];more:boolean};
type Draft=Copy & {id?:string;collection_id:string};
const blank=():Draft=>({title:"",body:"",screen:"drop",collection_id:""});
const initial=():Plan=>({id:"",name:"",collection_id:"",is_enabled:0,time_local:"11:00",timezone:IST,days_of_week:"0,1,2,3,4,5,6",target:"all",repeats:1});
const fmt=(t?:number|null)=>t?local(t).replace("T"," ")+" IST":"—";
const pairs=(obj:Record<string,string>)=>new URLSearchParams(obj).toString();
function saveFile(content:string,name:string){
 const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([content],{type:"text/plain;charset=utf-8"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function Modal({title,close,children}:{title:string;close:()=>void;children:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[]);
 return <dialog ref={ref} className="nc-modal" aria-label={title} onCancel={e=>{e.preventDefault();close()}}><header><h3>{title}</h3><button aria-label="Close" onClick={close}><X size={18}/></button></header>{children}</dialog>
}
function Phone({item}:{item:Copy}){
 return <div className="nc-phone"><small>● &nbsp; MEME CAPSULE &nbsp; · &nbsp; NOW</small><strong>{item.title || "Notification title"}</strong><p>{item.body||"Your message will appear here."}</p></div>
}
function pages(offset:number,more:boolean,step:number,go:(n:number)=>void){
 return <div className="nc-actions"><button disabled={!offset} onClick={()=>go(offset-step)}>Previous</button><span>Page {1+offset/step}</span><button disabled={!more} onClick={()=>go(offset+step)}>Next</button></div>;
}
const tabs=["Overview","Library","Scheduler","History"] as const;
const icons=[Bell,Library,CalendarDays,History];

export default function NotificationRoom({adminToken}:{adminToken:string}){
 const [tab,setTab]=useState<typeof tabs[number]>("Overview");
 const [data,setData]=useState<Overview>();
 const [panel,setPanel]=useState("");
 const [notice,setNotice]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [draft,setDraft]=useState<Draft>(blank),[plan,setPlan]=useState<Plan>(initial),[paste,setPaste]=useState("");
 const [audience,setAudience]=useState("all"),[topic,setTopic]=useState(""),[kind,setKind]=useState("routine");
 const [requestId,setRequestId]=useState(""),[approval,setApproval]=useState("");
 const [library,setLibrary]=useState<Page<Message>>({rows:[],more:false}),[chosen,setChosen]=useState<string[]>([]);
 const [group,setGroup]=useState(""),[dest,setDest]=useState(""),[filter,setFilter]=useState(""),[sort,setSort]=useState("date");
 const [query,setQuery]=useState(""),[offset,setOffset]=useState(0);
 const [hist,setHist]=useState<Page<Run>>({rows:[],more:false}),[hq,setHq]=useState({day:"",status:"",schedule_id:"",message_id:"",search:""}),[ho,setHo]=useState(0);
 const [detail,setDetail]=useState<Run>(),[preview,setPreview]=useState<Preview>();
 const [raw,setRaw]=useState(""),[format,setFormat]=useState("auto"),[imports,setImports]=useState<Copy[]>([]);
 const [excluded,setExcluded]=useState<number[]>([]),[existing,setExisting]=useState<Set<string>>(new Set());
 const [editGroup,setEditGroup]=useState({id:"",name:"",manual:false});
 const [reconcilePlan,setReconcilePlan]=useState<ReconcileSummary|null>(null);
 const [approveRotationReset,setApproveRotationReset]=useState(false);
 const lock=useRef(false);
 const api=useCallback(async<T,>(q="",body?:object,authorization?:string):Promise<T>=>{
   const res=await fetch("/api/admin/notifications/control"+q,{method:body?"POST":"GET",headers:{"Authorization":"Bearer "+adminToken,"Content-Type":"application/json",...(authorization?{"X-Announcement-Token":authorization}:{})},body:body?JSON.stringify(body):undefined});
   const value=await res.json();if(!res.ok)throw Error(value.detail?`${value.error} (${value.detail})`:value.error||"Request failed.");return value;
 },[adminToken]);
 const fail=(e:unknown)=>setError(e instanceof Error?e.message:"Operation failed.");
 const refresh=useCallback(async()=>{const snapshot=await api<Overview>();setData(snapshot);return snapshot;},[api]);
 useEffect(()=>{if(adminToken)refresh().catch(fail)},[adminToken,refresh]);
 const libQuery=pairs({group,filter,search:query,sort,offset:String(offset)});
 const historyQuery=pairs({...hq,offset:String(ho)});
 useEffect(()=>{
   if(!data)return;
   let live=true;
   if(tab==="Library")api<Page<Message>>("?view=library&"+libQuery).then(r=>{if(live)setLibrary(r)}).catch(fail);
   if(tab==="History")api<Page<Run>>("?view=history&"+historyQuery).then(r=>{if(live)setHist(r)}).catch(fail);
   return ()=>{live=false};
 },[data,tab,api,libQuery,historyQuery]);
 async function task(work:()=>Promise<void>){
   if(lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");
   try{await work()}catch(e){fail(e)}finally{lock.current=false;setBusy(false)}
 }
 const close=()=>{if(!lock.current){setPanel("");setApproval("");setError("")}};
 const open=(name:string)=>{setError("");setPanel(name)};
 const mutate=(action:string,payload:object={},done?:()=>void)=>task(async()=>{
   await api("",{action,revision:data?.state.revision,...payload});
   setNotice("Changes saved.");setPanel("");setChosen([]);await refresh();done?.();
 });
 const emergency=async()=>{try{await api("",{action:"stop"});setNotice("Emergency stop activated.");setPanel("");await refresh()}catch(e){fail(e)}};
 const allRows=async(g:string)=>{
   let rows:Message[]=[];
   for(let page=0;page<640;page++){
    const batch=await api<Page<Message>>("?view=library&"+pairs({group:g,offset:String(page*50)}));
    rows=rows.concat(batch.rows);if(!batch.more)return rows;
   }
   throw Error("Export too large. Export one collection at a time.");
 };
 const download=(format:string)=>task(async()=>{
   const rows=await allRows(group);
   saveFile(format==="csv"?exportCSV(rows):JSON.stringify(rows,null,2),"capsule-library."+format);
 });
 if(!data)return <section className="nc"><h2>Notification Control Room</h2><p role="status">{!adminToken?"Connect the admin backend to manage notifications.":error||"Checking dispatch controls…"}</p>{adminToken&&<button onClick={()=>task(async()=>{await refresh()})}>Retry</button>}</section>;
 const {state,collections,plans}=data;
 const active=collections.filter(g=>!g.archived), routine=active.filter(g=>!g.manual);
 const current=collections.find(c=>c.id===group);
 const label=(id:string)=>collections.find(g=>g.id===id)?.name || "—";
 const enabled=plans.filter(p=>p.is_enabled);
 const today=dayOf(data.now);
 const muted=!!state.stopped || !!state.paused;
 const next=plans.find(s=>s.id===data.first);
 const groupChoices=(options:Group[]=active)=>options.map(c=><option key={c.id} value={c.id}>{c.name}{c.manual?" · manual":""}</option>);
 const startPlan=(g="",p?:Plan)=>{setPlan(p || {...initial(),collection_id:g});open("Schedule")};
 const compose=(m?:Draft)=>{setDraft(m?{...m}: {...blank(),collection_id:group});setPaste("");setKind("routine");setTopic("");setAudience("all");setRequestId(crypto.randomUUID());open("Composer")};
 const copyRun=(r:Run)=>compose({...blank(),title:r.title,body:r.body,deep_link:r.deep_link,screen:r.screen});
 const beginImport=()=>{setDest(group);setImports([]);setExcluded([]);setFormat("auto");setRaw("");open("Import")};
 const copyKey=(r:Copy)=>JSON.stringify([r.title.trim(),r.body.trim()]);
 const seen=new Set(existing);
 const issues=imports.map((r,i)=>{
    if(excluded.includes(i))return "Excluded";
    if(copyError(r))return "Invalid";
    if(seen.has(copyKey(r)))return "Duplicate";
    seen.add(copyKey(r));return "Valid";
 });
 const valid=imports.filter((_,i)=>issues[i]==="Valid");
 const processImport=()=>task(async()=>{
   const parsed=parseCopy(raw,format);
   if(!parsed.length || parsed.length>500)throw Error("Preview between 1 and 500 entries at a time.");
   setImports(parsed);setExcluded([]);setExisting(new Set((await allRows("")).map(copyKey)));
 });
 const commitImport=()=>task(async()=>{
   let inserted=0,revision=state.revision;
   await api("",{action:"backup",original:raw});
   try{
    for(let i=0;i<valid.length;i+=maxRows){
     const r=await api<{inserted:number;revision:number}>("",{action:"import",rows:valid.slice(i,i+maxRows),group:dest,revision});
     inserted+=r.inserted;revision=r.revision;
    }
   }catch(e){await refresh();throw Error(inserted+" saved before interruption. Preview again to exclude existing entries. "+String(e))}
   setGroup(dest);setOffset(0);setTab("Library");setPanel("");setNotice(inserted+" messages imported. "+(valid.length-inserted)+" additional duplicates skipped.");await refresh();
 });
 const save=(schedule=false)=>mutate("save",{copy:draft,id:draft.id,group:draft.collection_id},()=>{if(schedule)startPlan(draft.collection_id)});
 const broadcast=()=>task(async()=>{
   const r=await api<Run>("",{action:"send",id:requestId,kind,audience,topic,copy:draft,message_id:draft.id,day:today,count:data.count,confirm:true},approval);
   setApproval("");setDetail(r);setPanel("Dispatch details");await refresh();
 });
 const warnings=enabled.flatMap(p=>{
   const e=scheduleError(p,plans,today);const c=collections.find(c=>c.id===p.collection_id);
   return e?[p.name+" · "+e]:!c?.active?[p.name+" · Empty primary collection"]:c.active<3?[p.name+" · Low inventory"]:[];
 });
 const invalid=copyError(draft);
 const planIssue=scheduleError(plan,plans,today);
 const destination=(v:string,onChange:(s:string)=>void)=> <label>Destination<select value={v} onChange={e=>onChange(e.target.value)}><option value="">Select collection</option>{groupChoices()}</select></label>;
 const results=(r:Run)=><button key={r.id} className="nc-run" onClick={()=>{setDetail(r);open("Dispatch details")}}><span>{fmt(r.scheduled_at)} · {r.kind}</span><strong>{r.title||r.detail}</strong><b>{r.status} · {r.accepted}/{r.attempted}</b></button>;
 const openHistory=(id="")=>{setHq({day:"",status:"",schedule_id:"",message_id:id,search:""});setHo(0);setTab("History")};
 const actions=<div className="nc-actions"><button className="nc-yellow" onClick={()=>compose()}><Plus/>Message</button><button onClick={beginImport}><Upload/>Import</button><button onClick={()=>startPlan(group)}>New schedule</button><button onClick={()=>{compose();setKind("test")}}>Test send</button></div>;
 const controls=<div className="nc-actions">{!state.stopped && !state.paused?<button onClick={()=>mutate("pause")}>Pause automation</button>:<button disabled={!state.migrated || busy} onClick={()=>{if(confirm(state.stopped?"Clear the emergency stop? Manual sends will be available. Automation stays paused.":"Resume all enabled schedules?"))mutate(state.stopped?"unlock":"resume",{confirm:true})}}>{state.stopped?"Clear stop":"Resume automation"}</button>}<button className="nc-stop" onClick={emergency}><OctagonX/>Emergency stop</button></div>;
 const tabsBody=<nav aria-label="Notification sections">{tabs.map((t,i)=>{const Icon=icons[i];return <button key={t} aria-pressed={t===tab} onClick={()=>{setChosen([]);if(t==="History")openHistory();else setTab(t)}}><Icon/>{t}</button>})}</nav>;
 const previewReconcile=()=>task(async()=>{
   setApproveRotationReset(false);
   const report=await api<ReconcileSummary>("",{action:"reconcile",dryRun:true,revision:data?.state.revision});
   setReconcilePlan(report);open("Reconcile Legacy Data");
 });
 const commitReconcile=()=>task(async()=>{
   const report=await api<ReconcileSummary>("",{action:"reconcile",dryRun:false,forceResetCorruptRotation:approveRotationReset,revision:data?.state.revision});
   setPanel("");setReconcilePlan(null);setApproveRotationReset(false);
   setNotice(`Legacy data reconciled: ${report.collectionsCreated} collections, ${report.messagesImported} messages imported, ${report.rotationsPreserved} rotations preserved.`);
   await refresh();
 });
 return <section className="nc" aria-label="Notification Control Room">
 <header><div><div className="nc-kicker">MEME CAPSULE / NOTIFICATIONS</div><h2>Control Room</h2></div>
 <div className="nc-actions"><strong className={state.stopped?"nc-warn":""}>{state.stopped?"STOPPED":state.paused?"PAUSED":"AUTOMATION ON"} · IST</strong>
 <button aria-label="Refresh" onClick={()=>task(async()=>{await refresh()})}><RefreshCw/></button>
 <button aria-label="Settings" onClick={()=>open("Settings")}><Settings/></button>{controls}</div></header>
 {tabsBody}
 <div aria-live="polite">{busy?"Working…":notice}</div>
 {!state.migrated&&<div className="nc-warn"><p>Legacy files and rotation need reconciliation. Controls are locked until migration completes.</p><button className="nc-yellow" disabled={busy} onClick={previewReconcile}>Preview &amp; Reconcile Legacy Data</button></div>}
 {error&&!panel&&<p role="alert">{error}</p>}
 {tab==="Overview"&&<>
 <div className="nc-over"><article className="nc-feature"><small>{muted?"PLANNED · AUTOMATION OFF":"NEXT SCHEDULE"}</small>
 <h3>{next?next.name+" · "+fmt(next.next):"No enabled schedules"}</h3>
 {data.preview?.choice?<Phone item={data.preview.choice}/>:<p>{next?"No eligible message. Review the fallback.":"Create a collection and choose a time to start."}</p>}
 <p>{data.count} of 2 routine broadcasts reserved today · Quiet hours 22:00–08:00 IST</p>{actions}</article>
 <div className="nc-numbers">{[
 ["Active messages",active.reduce((n,c)=>n+c.active,0)],["Enabled schedules",enabled.length],
 ["Accepted today",data.today.filter(r=>r.accepted>0 && r.kind!=="test").length],
 ["Upcoming",enabled.filter(s=>applies(s,today) && at(today,s.time_local)>data.now).length],
 ["Skipped today",data.today.filter(r=>r.status==="skipped").length],["Disabled today",plans.filter(s=>!s.is_enabled&&applies(s,today)).length]
 ].map(([k,v])=><article key={k}><b>{v}</b>{k}</article>)}</div></div>
 {warnings.map(w=><p key={w} className="nc-warn">{w}</p>)}
 {data.today.some(r=>["unknown","failed"].includes(r.status))&&<p className="nc-warn">Check history for failed or uncertain dispatches. Do not resend an uncertain broadcast.</p>}
 <h3>Today · {today}</h3>
 {plans.filter(s=>applies(s,today)).map(s=><p key={s.id}>{s.time_local} · {s.name} · {!s.is_enabled?"Disabled":at(today,s.time_local)>data.now?"Upcoming":"Window started"}</p>)}
 {data.today.map(results)}
 {!data.today.length&&<p>No dispatch records today.</p>}
 {data.latest&&<><h3>Last dispatch</h3>{results(data.latest)}</>}
 </>}
{tab==="Library"&&<>
 {actions}
 <div className="nc-actions"><label>Collection<select value={group} onChange={e=>{setGroup(e.target.value);setChosen([]);setOffset(0)}}><option value="">All collections</option>{groupChoices(collections)}</select></label>
 <button onClick={()=>{setEditGroup({id:"",name:"",manual:false});open("Collection")}}>New collection</button>
 {current&&<button onClick={()=>{setEditGroup({id:current.id,name:current.name,manual:!!current.manual});open("Collection")}}>Manage collection</button>}
 {["json","csv"].map(f=><button key={f} onClick={()=>download(f)}>Export {f.toUpperCase()}</button>)}</div>
 <div className="nc-grid">{collections.filter(c=>group?c.id===group:!c.archived).map(c=><article key={c.id}>
 <button onClick={()=>{setGroup(c.id);setOffset(0);setChosen([])}}>{c.name}{c.archived?" · Archived":c.manual?" · Manual":""}</button>
 <p>{c.total} total · {c.active} active · {c.disabled} disabled · {c.used} used</p>
 {c.active<3&&<small className="nc-warn">LOW INVENTORY</small>}
 {plans.filter(p=>[p.collection_id,p.fallback_collection].includes(c.id)).map(p=><button key={p.id} onClick={()=>task(async()=>{setPreview(await api<Preview>("?view=preview&id="+encodeURIComponent(p.id)));setPlan(p);open("Rotation")})}>{p.name} · View rotation</button>)}
 </article>)}</div>
 <form className="nc-actions" onSubmit={e=>{e.preventDefault();setOffset(0);setQuery(String(new FormData(e.currentTarget).get("search")));setChosen([])}}>
 <label>Search<input name="search" defaultValue={query} placeholder="Title or copy"/></label><button>Search</button>
 <label>Show<select value={filter} onChange={e=>{setFilter(e.target.value);setChosen([]);setOffset(0)}}><option value="">All messages</option>{["active","disabled","archived","used","unused"].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Sort<select value={sort} onChange={e=>{setSort(e.target.value);setOffset(0)}}><option value="date">Newest</option><option value="usage">Most used</option></select></label>
 <button type="button" onClick={()=>setChosen(chosen.length?[]:library.rows.slice(0,maxRows).map(m=>m.id))}>{chosen.length?"Clear selection":"Select up to 25"}</button></form>
 {chosen.length>0&&<div className="nc-actions"><b>{chosen.length} selected</b>{destination(dest,setDest)}
 {["move","enable","disable","archive","restore"].map(mode=><button key={mode} disabled={mode==="move"&&!dest} onClick={()=>{if(mode!=="archive"||confirm("Archive "+chosen.length+" messages?"))mutate("bulk",{mode,ids:chosen,group:dest,confirm:true})}}>{mode}</button>)}</div>}
 {library.rows.map(m=><article key={m.id} className="nc-item">
 <label><input type="checkbox" checked={chosen.includes(m.id)} disabled={chosen.length>=maxRows&&!chosen.includes(m.id)} onChange={()=>setChosen(chosen.includes(m.id)?chosen.filter(id=>id!==m.id):[...chosen,m.id])}/>{m.title}</label>
 <p>{m.body}</p>
 <small>{label(m.collection_id)} · {m.archived?"Archived":!m.is_active?"Disabled":m.expires_at&&m.expires_at<=data.now?"Expired":"Active"} · {m.uses} accepted · Created {m.created_at} UTC · Updated {m.updated_at} UTC</small>
 <div className="nc-actions"><button onClick={()=>compose(m)}>Edit</button><button onClick={()=>compose({...m,title:(m.title.slice(0,111)+" (copy)"),id:undefined})}>Duplicate</button><button onClick={()=>openHistory(m.id)}>Usage</button>
 <button onClick={()=>mutate("bulk",{ids:[m.id],mode:m.archived?"restore":m.is_active?"disable":"enable"})}>{m.archived?"Restore disabled":m.is_active?"Disable":"Enable"}</button>
 {!m.archived&&<button onClick={()=>{if(confirm("Archive this message?"))mutate("bulk",{mode:"archive",ids:[m.id],confirm:true})}}>Archive</button>}</div>
 </article>)}
 {!library.rows.length&&<p>No matching messages.</p>}{pages(offset,library.more,50,n=>{setChosen([]);setOffset(n)})}
 </>}
 {tab==="Scheduler"&&<>
 <div className="nc-actions"><button className="nc-yellow" onClick={()=>startPlan()}>New schedule</button><span>2 routine broadcasts per day · Asia/Kolkata · 08:00–21:59</span></div>
 {!plans.length&&<p>No schedules yet. New schedules start disabled.</p>}
 {plans.map(p=><article key={p.id} className="nc-item"><h3>{p.time_local} · {p.name||"Legacy schedule"}</h3>
 <p>{p.is_enabled?"Enabled":"Disabled"} · {label(p.collection_id)} · {p.days_of_week.split(",").map(d=>["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][Number(d)]).join(" ")} · {p.target==="topic"?p.topic:"All registered devices"}</p>
 <p>Next window {fmt(p.next)} · {p.repeats?"Repeat cycles":"One cycle"}</p>
 {scheduleError(p,plans,today)&&<p className="nc-warn">{scheduleError(p,plans,today)}</p>}
 <div className="nc-actions"><button onClick={()=>startPlan("",p)}>Edit</button><button onClick={()=>mutate(p.is_enabled?"disableSchedule":"schedule",{id:p.id,schedule:{...p,is_enabled:1}})}>{p.is_enabled?"Disable":"Enable"}</button>
 <button onClick={()=>startPlan("",{...p,id:"",name:p.name+" copy",is_enabled:0})}>Duplicate</button>
 <button onClick={()=>task(async()=>{setPlan(p);setPreview(await api<Preview>("?view=preview&id="+encodeURIComponent(p.id)));open("Rotation")})}>Rotation & preview</button>
 <button onClick={()=>{if(confirm("Archive this schedule? Its messages and history will remain."))mutate("archiveSchedule",{id:p.id,confirm:true})}}>Archive</button></div></article>)}
 </>}
 {tab==="History"&&<>
 <form className="nc-actions" key={hq.message_id} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);setHq({...hq,day:String(f.get("day")),status:String(f.get("status")),schedule_id:String(f.get("schedule_id")),search:String(f.get("search"))});setHo(0)}}>
 <label>Date (IST)<input name="day" type="date" defaultValue={hq.day}/></label><label>Status<select name="status" defaultValue={hq.status}><option value="">Any status</option>{["pending","dispatching","accepted","failed","unknown","skipped","cancelled","expired"].map(v=><option key={v}>{v}</option>)}</select></label>
 <label>Schedule<select name="schedule_id" defaultValue={hq.schedule_id}><option value="">All schedules</option>{plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 <label>Search<input name="search" defaultValue={hq.search} placeholder="Copy or dispatch ID"/></label><button>Apply</button><button type="button" onClick={e=>{e.currentTarget.form?.reset();openHistory()}}>Clear</button></form>
 {hq.message_id&&<p>Usage for {hq.message_id}</p>}
 <p>Accepted means FCM accepted a request. Device display is unconfirmed.</p>
 {hist.rows.map(results)}{!hist.rows.length&&<p>No matching dispatches.</p>}
 {pages(ho,hist.more,25,setHo)}
 </>}
 {panel&&<Modal title={panel} close={close} key={panel}>
 {error&&<p role="alert">{error}</p>}
 {panel==="Reconcile Legacy Data"&&reconcilePlan&&<>
 <p>{reconcilePlan.alreadyMigrated?"Legacy migration is already complete.":"Review the non-destructive legacy import plan before committing. Automation stays paused & stopped until you explicitly resume."}</p>
 <ul>
  <li>Legacy files scanned: <strong>{reconcilePlan.filesProcessed}</strong> ({reconcilePlan.collectionsCreated} new collections)</li>
  <li>Messages to import: <strong>{reconcilePlan.messagesImported}</strong> ({reconcilePlan.messagesReused} existing reused)</li>
  <li>Schedules updated: <strong>{reconcilePlan.schedulesUpdated}</strong></li>
  <li>Rotation states preserved: <strong>{reconcilePlan.rotationsPreserved}</strong></li>
 </ul>
 {reconcilePlan.disabledConflicts.length>0&&<div className="nc-warn">
  <strong>Schedules to be disabled automatically (quiet hours / cap / overlap):</strong>
  {reconcilePlan.disabledConflicts.map(c=><p key={c.schedule_id}>{c.time_local} ({c.schedule_id}): {c.reason}</p>)}
 </div>}
 {reconcilePlan.corruptRotations.length>0&&<div className="nc-warn">
  <strong>Unreconstructable rotation states detected:</strong>
  {reconcilePlan.corruptRotations.map(c=><p key={c.schedule_id}>{c.schedule_id}: {c.reason}</p>)}
  <label><input type="checkbox" checked={approveRotationReset} onChange={e=>setApproveRotationReset(e.target.checked)}/> Approve resetting unreconstructable rotation cycles</label>
 </div>}
 <div className="nc-actions">
  <button onClick={close}>Cancel</button>
  {!reconcilePlan.alreadyMigrated&&<button className="nc-yellow" disabled={busy||(reconcilePlan.corruptRotations.length>0&&!approveRotationReset)} onClick={commitReconcile}>Confirm Reconciliation</button>}
 </div>
 </>}
 {panel==="Settings"&&<>{controls}<p>All times use Asia/Kolkata. Pause stops scheduled sends. Emergency stop also blocks manual and test sends. It cannot recall requests already sent.</p><p>Test device {data.testReady?"configured":"unconfigured"} · Announcement override {data.announcementReady?"configured":"unconfigured"}</p>
 <h3>Recent admin changes</h3>{data.log.map(l=><p key={l.id}>{l.created_at} UTC · {l.action} · {l.entity}</p>)}</>}
 {panel==="Collection"&&<><label>Name<input maxLength={64} value={editGroup.name} onChange={e=>setEditGroup({...editGroup,name:e.target.value})}/></label>
 <label><input type="checkbox" disabled={!!editGroup.id} checked={editGroup.manual} onChange={e=>setEditGroup({...editGroup,manual:e.target.checked})}/>Manual only</label>
 <div className="nc-actions"><button className="nc-yellow" onClick={()=>mutate("group",editGroup)}>{editGroup.id&&current?.archived?"Restore":"Save collection"}</button>
 {editGroup.id&&!current?.archived&&<button onClick={()=>{if(confirm("Archive this collection?"))mutate("archiveGroup",{id:editGroup.id,confirm:true})}}>Archive</button>}
 {editGroup.id&&<button className="nc-stop" onClick={()=>{if(confirm("Permanently delete this collection? Only empty, unreferenced collections can be deleted."))mutate("deleteGroup",{id:editGroup.id,confirm:true},()=>{if(group===editGroup.id)setGroup("")})}}>Delete collection</button>}</div></>}
 {panel==="Composer"&&<>
 <details><summary>Quick paste</summary><label>First line is the title<textarea value={paste} onChange={e=>setPaste(e.target.value)}/></label><button onClick={()=>{const [title,...body]=paste.split("\n");setDraft({...draft,title,body:body.join("\n")})}}>Use copy</button></details>
 <div className="nc-over"><div>
 <label>Title · {draft.title.length}/120<input maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
 <label>Body · {draft.body.length}/300<textarea maxLength={300} rows={4} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>
 {destination(draft.collection_id,v=>setDraft({...draft,collection_id:v}))}
 </div><div><Phone item={draft}/><small>Illustrative Android preview</small>
 <label>Android screen<select value={draft.screen||"drop"} onChange={e=>setDraft({...draft,screen:e.target.value})}>{screens.map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Deep link (HTTPS)<input type="url" value={draft.deep_link||""} onChange={e=>setDraft({...draft,deep_link:e.target.value})}/></label>
 <label>Expires (IST)<input type="datetime-local" value={draft.expires_at?local(draft.expires_at):""} onChange={e=>setDraft({...draft,expires_at:e.target.value?Date.parse(e.target.value+":00+05:30"):null})}/></label>
 </div></div>
 {invalid&&<p>{invalid}</p>}
 <div className="nc-actions"><button className="nc-yellow" disabled={!!invalid||!draft.collection_id} onClick={()=>save()}>Save message</button>
 <button disabled={!!invalid||!routine.some(g=>g.id===draft.collection_id)} onClick={()=>save(true)}>Save & schedule collection</button></div>
 <hr/><div className="nc-actions"><label>Dispatch<select value={kind} onChange={e=>setKind(e.target.value)}><option value="routine">Routine</option><option value="test">Test device</option><option value="announcement">Important announcement</option></select></label>
 {kind!=="test"&&<label>Audience<select value={audience} onChange={e=>setAudience(e.target.value)}><option value="all">All registered devices</option><option value="topic">FCM topic</option></select></label>}
 {kind!=="test"&&audience==="topic"&&<label>Topic<input value={topic} onChange={e=>setTopic(e.target.value)}/></label>}
 <button disabled={!!invalid} onClick={()=>task(async()=>{await refresh();open("Confirm dispatch")})}>Review send</button></div>
 </>}
 {panel==="Confirm dispatch"&&<><Phone item={draft}/><p>{kind} · {kind==="test"?"Designated test device":audience==="all"?"All registered devices":"Topic "+topic} · {draft.screen} {draft.deep_link}</p>
 <p>{data.count} / 2 routine broadcasts reserved · {quiet(local(data.now).slice(-5))?"Quiet hours active":"Outside quiet hours"} · {state.stopped?"Emergency stop active":"Manual dispatch available"}</p>
 {draft.id&&<p>Save any edits before sending a library message.</p>}
 {kind==="announcement"&&<label>Audited daily cap exception · authorization<input type="password" autoComplete="off" value={approval} onChange={e=>setApproval(e.target.value)}/></label>}
 <p>FCM acceptance cannot be recalled.</p><div className="nc-actions"><button onClick={()=>{setApproval("");open("Composer")}}>Back</button>
 <button className="nc-yellow" disabled={busy||!!state.stopped||quiet(local(data.now).slice(-5))||(kind==="routine"&&data.count>=2)||(kind==="test"&&!data.testReady)||(kind==="announcement"&&!approval)} onClick={broadcast}>Confirm & send now</button></div></>}
 {panel==="Dispatch details"&&detail&&<><Phone item={detail}/><p>{detail.kind} · {detail.status} · {detail.audience} {detail.topic}</p><p>Dispatch {detail.id}<br/>Schedule {detail.schedule_id||"—"}<br/>Message {detail.message_id||"—"}</p>
 <p>Scheduled {fmt(detail.scheduled_at)}<br/>Attempted {fmt(detail.attempted_at)} · {detail.attempts} attempt batches</p>
 <p>FCM accepted {detail.accepted} of {detail.attempted} requests. {detail.detail}</p><button onClick={()=>copyRun(detail)}>Copy to composer</button></>}
 {panel==="Rotation"&&preview&&<>
 <p>{plan.name} · Cycle {preview.cycle} · {plan.repeats?"Repeat":"Stop after cycle"}</p>
 <p>{preview.total} eligible · {preview.used} used · {preview.remaining} remaining · {preview.unknown} uncertain</p>
 <p>Next selection · {preview.source?label(preview.source):"Fallback"}</p>
 {preview.choice?<Phone item={preview.choice}/>:<p>No eligible messages.</p>}
 <button onClick={()=>{if(confirm("Reset rotation for this schedule? Previously used and uncertain messages may be selected again."))mutate("reset",{id:plan.id,confirm:true})}}>Reset rotation</button></>}
{panel==="Schedule"&&<>
 <div className="nc-grid">
 <label>Name<input value={plan.name||""} maxLength={80} onChange={e=>setPlan({...plan,name:e.target.value})}/></label>
 <label>Collection<select value={plan.collection_id||""} onChange={e=>setPlan({...plan,collection_id:e.target.value})}><option value="">Select collection</option>{groupChoices(routine)}</select></label>
 <label>Time · Asia/Kolkata<input type="time" value={plan.time_local} onChange={e=>setPlan({...plan,time_local:e.target.value,timezone:IST})}/></label>
 </div>
 <div className="nc-actions">{["11:00","16:00","21:30"].map(v=><button key={v} onClick={()=>setPlan({...plan,time_local:v,timezone:IST})}>{v}</button>)}</div>
 <fieldset><legend>Weekdays</legend><div className="nc-actions">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d,i)=>{
 const key=String((i+1)%7),days=plan.days_of_week.split(",").filter(Boolean),on=days.includes(key);
 return <button key={d} aria-pressed={on} onClick={()=>setPlan({...plan,days_of_week:(on?days.filter(x=>x!==key):[...days,key]).sort().join(",")})}>{d}</button>
 })}</div></fieldset>
 <div className="nc-grid">
 <label>Start<input type="date" value={plan.starts||""} onChange={e=>setPlan({...plan,starts:e.target.value})}/></label>
 <label>End<input type="date" value={plan.ends||""} onChange={e=>setPlan({...plan,ends:e.target.value})}/></label>
 <label>Fallback collection<select value={plan.fallback_collection||""} onChange={e=>setPlan({...plan,fallback_collection:e.target.value,fallback_message:null})}><option value="">None</option>{groupChoices(routine.filter(c=>c.id!==plan.collection_id))}</select></label>
 <label>Or fallback message ID<input value={plan.fallback_message||""} onChange={e=>setPlan({...plan,fallback_message:e.target.value,fallback_collection:null})}/></label>
 <label>Audience<select value={plan.target} onChange={e=>setPlan({...plan,target:e.target.value})}><option value="all">All registered devices</option><option value="topic">FCM topic</option></select></label>
 {plan.target==="topic"&&<label>Topic<input value={plan.topic||""} onChange={e=>setPlan({...plan,topic:e.target.value})}/></label>}
 </div>
 <label><input type="checkbox" checked={!!plan.repeats} onChange={e=>setPlan({...plan,repeats:+e.target.checked})}/>Repeat when exhausted</label>
 <label><input type="checkbox" checked={!!plan.is_enabled} onChange={e=>setPlan({...plan,is_enabled:+e.target.checked})}/>Enabled</label>
 <p>{planIssue||"Next window · "+fmt(nextRun(plan,Date.now()))}</p>
 <button className="nc-yellow" disabled={!!planIssue} onClick={()=>mutate("schedule",{schedule:plan,id:plan.id})}>Save schedule</button>
 </>}
 {panel==="Import"&&<>
 <div className="nc-actions">{destination(dest,setDest)}
 <label>Format<select value={format} onChange={e=>{setFormat(e.target.value);setImports([])}}>{["auto","json","csv","txt"].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Original file<input type="file" accept=".txt,.csv,.json" onChange={e=>{const file=e.target.files?.[0];if(file){if(file.size>2097152)return setError("Maximum 2 MiB.");file.text().then(v=>{setRaw(v);setImports([])}).catch(fail)}}}/></label></div>
 <label>Paste JSON, CSV or text · separate entries with a blank line<textarea rows={4} value={raw} onChange={e=>{setRaw(e.target.value);setImports([])}}/></label>
 <button onClick={processImport} disabled={!raw.trim()||busy}>Preview entries</button>
 {imports.length>0&&<>
 <p>{imports.length} detected · {valid.length} valid · {issues.filter(x=>x==="Invalid").length} invalid · {issues.filter(x=>x==="Duplicate").length} duplicate · {excluded.length} excluded</p>
 <p>Only valid rows will be saved. The original will be backed up in R2.</p>
 <button className="nc-yellow" disabled={!dest||!valid.length||busy} onClick={commitImport}>Import {valid.length} messages</button>
 {imports.map((r,i)=><article key={i}><label><input type="checkbox" checked={!excluded.includes(i)} onChange={()=>setExcluded(excluded.includes(i)?excluded.filter(n=>n!==i):[...excluded,i])}/>Row {i+1} · {issues[i]} {copyError(r)}</label>
 <label>Title<input value={r.title} onChange={e=>setImports(imports.map((x,k)=>k===i?{...x,title:e.target.value}:x))}/></label>
 <label>Body<textarea value={r.body} onChange={e=>setImports(imports.map((x,k)=>k===i?{...x,body:e.target.value}:x))}/></label>
 </article>)}</>}
 </>}
 </Modal>}
 </section>
}
