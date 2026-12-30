export type Copy = { title: string; body: string; screen?: string; deep_link?: string | null; expires_at?: number | null };
export type Message = Copy & { id: string; collection_id: string; archived: number; is_active: number; created_at: string; updated_at: string; uses: number };
export type Schedule = {
  id: string; name: string; collection_id: string; fallback_collection?: string | null; fallback_message?: string | null;
  days_of_week: string; time_local: string; timezone: string; starts?: string | null; ends?: string | null;
  target: string; topic?: string | null; is_enabled: number; repeats: number;
};
export const screens = ["drop","home","favorites","boards","settings","store"];
export const IST = "Asia/Kolkata";
export const dayMs = 86400000;
const shift = 330 * 60000;
export const local = (ms: number) => new Date(ms + shift).toISOString().slice(0,16);
export const dayOf = (ms: number) => local(ms).slice(0,10);
export const at = (day: string, time: string) => Date.parse(day + "T" + time + ":00+05:30");
export const quiet = (time: string) => time < "08:00" || time >= "22:00";
export const maxRows = 25;
export const capacity = 500;
export function copyError(row: Copy) {
  if (typeof row?.title !== "string" || !row.title.trim() || row.title.length > 120) return "Enter a title of 1–120 characters.";
  if (typeof row.body !== "string" || !row.body.trim() || row.body.length > 300) return "Enter a body of 1–300 characters.";
  if (row.screen !== undefined && !screens.includes(row.screen)) return "Invalid Android screen.";
  if (row.expires_at != null && (!Number.isSafeInteger(row.expires_at) || row.expires_at < 1 || row.expires_at > 253402300799000)) return "Invalid expiration.";
  if (row.deep_link) {
    try {
      const url = new URL(row.deep_link);
      if (typeof row.deep_link !== 'string' || row.deep_link.length > 500 || url.protocol !== "https:" || url.username || url.password) throw Error();
    } catch { return "Use a valid HTTPS deep link."; }
  }
  return "";
}
export const validDate = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(at(s,"12:00")) && dayOf(at(s,"12:00")) === s;
export function applies(s: Schedule, day: string) {
  return (!s.starts || day >= s.starts) && (!s.ends || day <= s.ends)
    && String(s.days_of_week || "").split(",").includes(String(new Date(day).getUTCDay()));
}
export function nextRun(s: Schedule, now: number) {
  const start = s.starts && s.starts > dayOf(now) ? s.starts : dayOf(now);
  if (!validDate(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time_local)) return null;
  for (let i=0;i<=7;i++) {
    const ms = at(start,s.time_local) + i*dayMs;
    if (ms >= now && applies(s, dayOf(ms))) return ms;
  }
  return null;
}
// A conflict can start only on a schedule's first active date. Check a week
// at each boundary, including disjoint date ranges, without iterating years.
export function scheduleError(s: Schedule, existing: Schedule[], today = dayOf(Date.now())) {
  if (typeof s.name !== "string" || !s.name.trim() || s.name.length > 80) return "Name the schedule (up to 80 characters).";
  if (!s.collection_id) return "Choose a collection.";
  if (![IST,"Asia/Calcutta"].includes(s.timezone)) return "Schedules must use IST.";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time_local) || quiet(s.time_local)) return "Choose a time between 08:00 and 21:59 IST.";
  if (typeof s.days_of_week !== "string" || !/^[0-6](,[0-6]){0,6}$/.test(s.days_of_week) || new Set(s.days_of_week.split(",")).size !== s.days_of_week.split(",").length) return "Choose at least one weekday, without duplicates.";
  if ((s.starts && !validDate(s.starts)) || (s.ends && !validDate(s.ends)) || (s.starts && s.ends && s.ends<s.starts)) return "Check start and end dates.";
  if (s.target !== "all" && !(s.target==="topic" && typeof s.topic==="string" && /^[\w.%-]{1,128}$/.test(s.topic))) return "Choose all registered devices or a valid FCM topic.";
  if (s.fallback_collection && (s.fallback_message || s.collection_id===s.fallback_collection)) return "Choose one distinct fallback.";
  if (!s.is_enabled) return "";
  const others = existing.filter(x=>x.id!==s.id && x.is_enabled);
  for (const first of new Set([today,...[s,...others].map(x=>x.starts || today).filter(x=>x>=today)])) {
    for(let n=0;n<7;n++) {
      const d=dayOf(at(first,"12:00")+n*dayMs);
      if (!applies(s,d)) continue;
      const overlap=others.filter(x=>applies(x,d));
      if (overlap.some(x=>x.time_local===s.time_local)) return "An enabled schedule already uses this time on "+d+".";
      if (overlap.length>=2) return "Two routine broadcasts already scheduled on "+d+".";
    }
  }
  return "";
}

function csv(text: string) {
  const rows:string[][]=[];
  let quoted=false, field="", row:string[]=[];
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') {
      if(quoted && text[i+1]==='"'){field+='"';i++;} else quoted=!quoted;
    } else if(!quoted && (c==="," || c==="\n")) {
      row.push(field.trim());field="";
      if(c==="\n"){rows.push(row);row=[];}
    } else field+=c;
  }
  if(quoted) throw Error("Unclosed CSV quote.");
  if(row.length || field) rows.push([...row,field.trim()]);
  const header=rows[0]?.map(x=>x.toLowerCase()) || [];
  const named=header.includes("title") || header.includes("body") || header.includes("message");
  return rows.slice(named?1:0).map(parts=>named
    ? Object.fromEntries(header.map((h,i)=>[h,parts[i] || ""]))
    : {title:parts[0],body:parts.slice(1).join(",")});
}

export function parseCopy(text:string, format="auto"):Copy[] {
  text=text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim();
  if (!text) return [];
  let rows:unknown[];
  if(format==="json" || (format==="auto" && /^[\[{]/.test(text))){
    const doc=JSON.parse(text);
    rows=Array.isArray(doc)?doc:Array.isArray(doc.entries)?doc.entries:
      Array.isArray(doc.sections)?doc.sections.flatMap((s:{name?:string;title?:string;entries:unknown[]})=>
        s.entries.map(it=>({...(typeof it==="string"?{body:it}:it as object),title:s.name || s.title}))):[doc];
  } else if(format==="csv" || (format==="auto" && (/^"?title"?,/i.test(text) || text.split("\n").every(line=>line.includes(","))))) {
    rows=csv(text);
  } else if(/^[ \t]*[0-9]{1,3}\s*$/m.test(text) && / [—-] /.test(text)) {
    rows=[];
    let title="", lines:string[] | null=null;
    const flush=()=>{ if(lines) rows.push({title,body:lines.join("\n")}); lines=null; };
    for(const line of text.split("\n").map(x=>x.trim()).filter(Boolean)){
      if (/^(#|main header|subtitle\s*\/\s*body copy)$/i.test(line)) continue;
      const match=line.match(/^.+?\s+[—-]\s+(.+)$/);
      if(match && (!lines || lines.length>=2 || /^(\d{1,2}:\d{2}|Different references)/i.test(line))){flush();title=match[1];}
      else if(/^\d{1,3}$/.test(line)){flush();lines=[];}
      else if(lines) lines.push(line);
    }
    flush();
  } else rows=text.split(/\n\s*\n/).map(block=>{const [title,...body]=block.split("\n");return {title,body:body.join("\n")};});
  return rows.map(it=>{
    const r=(typeof it==="string"?{body:it}:it || {}) as Record<string,unknown>;
    const clean=(v:unknown)=>typeof v==="string"?v.trim():"";
    return {title:clean(r.title),body:clean(r.body)||clean(r.message)||[clean(r.header),clean(r.subtitle)].filter(Boolean).join("\n"),
      screen:clean(r.screen)||"drop",deep_link:clean(r.deep_link)||null,expires_at:r.expires_at?Number(r.expires_at):null};
  });
}

export function exportCSV(rows:Message[]) {
  const keys=["title","body","screen","deep_link","expires_at","collection_id","is_active","archived"] as const;
  return [keys.join(","),...rows.map(r=>keys.map(k=>{
    const cell=String(r[k]??"");
    return '"'+(/^[=+@\-\t\r]/.test(cell)?"'":"")+cell.replace(/"/g,'""')+'"';
  }).join(","))].join("\r\n");
}
