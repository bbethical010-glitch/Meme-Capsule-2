import type { PagesFunction } from "./_shared/pages";
import { json, requireAdmin, type Env } from "./_shared/d1r2";
import { invalidateCorpusCaches } from "./_shared/corpusCache";
import { blacklistStatements, hasReportBlacklist } from "./_shared/reportBlacklist";
import { hasReportMetadata, moderationReady } from "./_shared/moderationSchema";
import { runCleanup } from "./_shared/moderationCleanup";
import { DUPLICATE_WINDOW, reportReasons } from "./_shared/reportIngestion";
import { redactionEligible, reportQueue } from "./_shared/reportQueue";
import { canonicalUrl, openReview, verifyReview } from "./_shared/reportMedia";
import { purgeMeme } from "./_shared/corpus";

type ReportStatus = "pending" | "resolved" | "dismissed";
type ReportAction =
  ReportStatus | "archive_meme" | "blacklist_meme" | "mark_nsfw" | "quarantine" | "restore" | "retry_cleanup" | "redact";

const dashboardHtml = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Meme Capsule Reports</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Anton&family=Oswald:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style nonce="__DESK_NONCE__">
    :root {
      color-scheme: dark;
      --bg: #131313;
      --panel: #1c1b1b;
      --panel-2: #252525;
      --purple: #9b30ff;
      --gold: #f4c300;
      --pink: #dd0061;
      --green: #34c759;
      --text: #e5e2e1;
      --muted: #b8acbf;
      --black: #000;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-width: 320px;
      background-color: var(--bg);
      background-image: linear-gradient(rgba(155,48,255,.045) 1px, transparent 1px), linear-gradient(90deg, rgba(155,48,255,.045) 1px, transparent 1px);
      background-size: 28px 28px;
      color: var(--text);
      font: 16px/1.45 Oswald, Arial, sans-serif;
    }
    main { width: min(1320px, 100%); margin: 0 auto; padding: 28px 22px 70px; }
    h1, h2, h3, .brand, .stat strong { font-family: Anton, Arial, sans-serif; text-transform: uppercase; letter-spacing: .045em; }
    h1 { margin: 0; font-size: clamp(38px, 7vw, 74px); line-height: .95; }
    h2 { margin: 0; font-size: clamp(26px, 4vw, 42px); line-height: 1; }
    h3 { margin: 0; font-size: 25px; line-height: 1.05; }
    p { margin: 0; }
    button, input, select { font: inherit; }
    button { cursor: pointer; }
    .hidden { display: none !important; }
    .hero, .card, .stat {
      background: var(--panel);
      border: 2px solid var(--purple);
      box-shadow: 4px 4px 0 var(--black);
    }
    .hero { padding: 26px; margin-bottom: 22px; }
    .hero p { margin-top: 10px; color: var(--muted); font-size: 19px; }
    .eyebrow, .label, .badge, .meta, button, .copy-label {
      font-weight: 700;
      letter-spacing: .055em;
      text-transform: uppercase;
    }
    .eyebrow { margin-bottom: 10px; color: var(--gold); font-size: 14px; }
    .controls, .stats, .actions, .login-row { display: flex; gap: 12px; flex-wrap: wrap; }
    .controls { margin-bottom: 22px; }
    input, select {
      min-height: 46px;
      padding: 9px 12px;
      border: 2px solid #3b3540;
      background: var(--panel-2);
      color: var(--text);
      outline: none;
    }
    input:focus, select:focus { border-color: var(--purple); }
    #search { min-width: 260px; flex: 1; }
    button {
      min-height: 46px;
      padding: 9px 16px;
      border: 2px solid var(--black);
      background: var(--gold);
      color: #111;
      box-shadow: 3px 3px 0 var(--black);
      transition: transform 100ms ease, box-shadow 100ms ease, opacity 100ms ease;
    }
    button:hover { transform: translate(1px, 1px); box-shadow: 2px 2px 0 var(--black); }
    button:active { transform: translate(3px, 3px); box-shadow: none; }
    button:disabled { cursor: wait; opacity: .65; }
    button.secondary { background: var(--purple); color: #fff; }
    button.danger { background: var(--pink); color: #fff; }
    button.resolve { background: var(--green); color: #111; }
    .stats { border: 0; box-shadow: none; background: transparent; margin-bottom: 22px; }
    .stat { min-width: 145px; flex: 1; padding: 14px 17px; border-color: #2a2a2a; box-shadow: 4px 4px 0 var(--black); }
    .stat strong { display: block; margin-top: 3px; font-size: 36px; }
    .label { color: var(--muted); font-size: 13px; }
    .note { width:100%; margin-top:12px; }
    .history, .job { overflow-wrap:anywhere; }
    .history p, .job { padding:12px; margin-top:12px; border-left:4px solid var(--gold); background:var(--panel-2); }
    #reports { display: grid; gap: 20px; }
    .report { display: grid; grid-template-columns: 260px 1fr; gap: 22px; padding: 18px; border-color: #2a2a2a; }
    .preview-button { display: block; width: 100%; height: 240px; padding: 0; overflow: hidden; background: #090909; border: 2px solid var(--purple); box-shadow: 4px 4px 0 var(--gold); }
    .preview-button img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .preview-button:hover img { opacity: .8; }
    .report-main { min-width: 0; }
    .report-top, .meta, .copy-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .report-top { justify-content: space-between; gap: 18px; }
    .badge { display: inline-block; padding: 5px 9px; border: 2px solid var(--black); background: var(--gold); color: #111; font-size: 13px; }
    .report-number { margin-left:8px; }
    .report-main h3.report-title { margin-top:16px; }
    .actions .nsfw { background:var(--pink); color:#fff; }
    .badge.pending { background: var(--gold); }
    .badge.resolved { background: var(--green); color: #111; }
    .badge.dismissed { background: var(--pink); color: #fff; }
    .reason { margin-top: 18px; color: var(--gold); font-size: 17px; }
    .meta { margin-top: 12px; color: var(--muted); font-size: 14px; }
    .meta span { overflow-wrap: anywhere; }
    .id { color: var(--text); }
    .copy-row { margin-top: 10px; }
    .path { min-width: 0; max-width: 100%; color: var(--muted); overflow-wrap: anywhere; }
    .copy-button { min-height: 34px; padding: 5px 9px; font-size: 12px; }
    .details { margin-top: 17px; padding: 13px 15px; border-left: 5px solid var(--gold); background: var(--panel-2); }
    .details .label { color: var(--gold); margin-bottom: 5px; }
    .details p { white-space: pre-wrap; color: var(--text); }
    .actions { margin-top: 18px; }
    .empty { padding: 40px; text-align: center; color: var(--muted); }
    #login { width: min(500px, calc(100% - 30px)); margin: 14vh auto; }
    .login-row input { min-width: 0; flex: 1; }
    #login-error, #toast { color: #fff; }
    #login-error { min-height: 24px; margin-top: 12px; }
    #toast {
      position: fixed; z-index: 10; right: 22px; bottom: 22px; max-width: min(440px, calc(100% - 44px));
      padding: 14px 18px; border: 2px solid var(--black); background: var(--pink); box-shadow: 4px 4px 0 var(--black);
      font-weight: 700;
    }
    #decision { width: min(560px, 94vw); color: var(--text); padding: 20px; }
    #decision::backdrop { background: rgba(0,0,0,.85); }
    #decision-media > * { display: block; max-width: 100%; max-height: 48vh; margin: 14px auto; }
    #decision .actions { margin-top: 16px; }
    #lightbox { position: fixed; z-index: 20; inset: 0; display: grid; place-items: center; padding: 30px; background: rgba(0,0,0,.88); }
    #lightbox img { max-width: min(1100px, 94vw); max-height: 86vh; border: 3px solid var(--gold); box-shadow: 7px 7px 0 var(--purple); }
    #lightbox-close { position: absolute; right: 24px; top: 20px; }
    .desk-heading, .pager { display:flex; align-items:center; justify-content:space-between; gap:14px; flex-wrap:wrap; }
    .desk-heading h1 { font-size:clamp(36px,5vw,58px); }
    .desk-heading { border-width:0 0 3px; box-shadow:none; padding:10px 0 22px; background:transparent; }
    .controls > *, .report > * { min-width:0; max-width:100%; }
    .stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); }
    .stat { min-width:0; display:flex; align-items:center; justify-content:space-between; color:var(--text); gap:6px; }
    .stat strong { font-size:28px; margin:0; }
    .stat[aria-pressed="true"] { border-color:var(--gold); box-shadow:3px 3px var(--gold); }
    .stat[aria-pressed="true"] .label { color:var(--gold); }
    .case { grid-template-columns:168px minmax(0,1fr) auto; align-items:center; gap:20px; padding:14px; }
    .case .preview-button,.case video { width:100%; height:140px; box-shadow:none; background:#090909; }
    .case .empty { padding:22px 6px; border:2px dashed #53475b; font-size:14px; }
    .case h3,.report-main,.reason-list,.case-counts { overflow-wrap:anywhere; }
    .case h3 { margin-top:5px; }
    .reason-list { display:flex; gap:7px; flex-wrap:wrap; margin-top:12px; }
    .reason-list span { padding:4px 9px; border:1px solid #53475b; color:var(--text); background:var(--panel-2); }
    .reason-list b { color:var(--gold); margin-left:7px; }
    .case-counts { text-align:right; }
    .case-counts strong { font-size:24px; color:var(--gold); }
    .case-counts button { margin-top:12px; width:100%; }
    .case .meta { margin-top:6px; }
    .case .eyebrow { margin-bottom:4px; }
    .pager { margin-top:20px; }
    #back { margin-bottom:16px; }
    #notice { min-height:1.5em; color:var(--muted); }
    #reports { grid-template-columns:minmax(0,1fr); }
    .preview-button img { object-fit:contain; }
    .review { display:grid; grid-template-columns:minmax(260px,1fr) minmax(0,2fr); gap:20px; align-items:start; }
    .case-media { min-width:0; padding:16px; position:sticky; top:18px; overflow-wrap:anywhere; }
    .case-media video,.case-media .preview-button { width:100%; height:min(42vh,380px); }
    .case-media h3 { margin-top:20px; }
    .case-media .eyebrow { margin-top:12px; }
    .case-media .copy-row { flex-wrap:wrap; }
    .evidence { display:grid; gap:16px; min-width:0; }
    .evidence .report { grid-template-columns:minmax(0,1fr); }
    .evidence .actions { gap:8px; }
    .evidence .actions button { padding:8px 11px; font-size:14px; }
    button:focus-visible { outline:3px solid var(--gold); outline-offset:4px; }
    @media (max-width: 850px) {
      .review { grid-template-columns:minmax(0,1fr); }
      .case-media { position:static; }
      .case-media .preview-button,.case-media video { height:240px; }
      .stat { padding:10px; flex-direction:column; }
      .case { grid-template-columns:130px minmax(0,1fr); gap:12px; }
      .case-counts { grid-column:1/-1; display:flex; justify-content:space-between; gap:12px; align-items:center; text-align:left; }
      .case-counts button { width:auto; margin:0; }
      .case-counts strong { font-size:20px; }
    }
    @media (max-width: 720px) {
      main { padding: 18px 14px 50px; }
      .report { grid-template-columns:minmax(0,1fr); }
      .case { grid-template-columns:92px minmax(0,1fr); }
      .case .preview-button,.case video { height:108px; }
      .case .empty { font-size:12px; }
      .case h3 { font-size:19px; }
      .case .meta { font-size:12px; }
      .controls { gap:8px; }
      .controls > * { flex:1 1 44%; }
      #search { min-width:0; flex:1 1 100%; order:-1; }
      .stats { gap:8px; grid-template-columns:repeat(2,minmax(0,1fr)); }
      .stat { flex-direction:row; padding:6px 10px; }
      .stat strong { font-size:22px; }
      .desk-heading button { padding:8px; }
      .case-counts button { font-size:14px; padding:8px; }
      .actions button { flex:1 1 auto; }
      .copy-row { flex-wrap:wrap; }
      .preview-button { height: min(65vw, 300px); }
      .report-top { align-items: flex-start; flex-direction: column; }
    }
  </style>
</head>
<body>
  <main id="app">
    <section id="login" class="hero">
      <div class="eyebrow">Meme Capsule / Admin</div>
      <h1>Report Desk</h1>
      <p>Enter your admin API token. The desk locks on reload or after 15 minutes of inactivity.</p>
      <div class="login-row">
        <input id="token" type="password" autocomplete="off" placeholder="ADMIN API TOKEN">
        <button id="unlock" type="button">Open Desk</button>
      </div>
      <p id="login-error" role="alert"></p>
    </section>
    <section id="dashboard" class="hidden">
      <header class="hero desk-heading">
        <div><div class="eyebrow">Meme Capsule / Moderation</div><h1>Report Desk</h1></div>
        <div class="login-row">
          <button id="refresh" type="button">Refresh</button>
          <button id="logout" type="button" class="secondary">Log out</button>
        </div>
      </header>
      <button id="back" class="secondary hidden" type="button">← Back to cases</button>
      <section class="controls" aria-label="Report filters">
        <select id="view" aria-label="Queue">
          <option value="cases">Cases by meme</option>
          <option value="reports">Individual reports</option>
          <option value="quarantine">Quarantined</option>
          <option value="privacy">Redaction review</option>
          <option value="cleanup">Storage cleanup</option>
        </select>
        <input type="search" id="search" maxlength="150" aria-label="Search reports" placeholder="Search title, meme ID, #report or text">
        <select id="reason" aria-label="Reason">
          <option value="">All reasons</option>
          <option>NSFW</option>
          <option>Hate Speech</option>
          <option>Harassment</option>
          <option>Hate Speech / Harassment</option>
          <option>Violent or Dangerous Content</option>
          <option>Copyright</option>
          <option>Offensive Author / Username</option>
          <option>Other</option>
        </select>
        <select id="sort" aria-label="Order">
          <option id="priority" value="priority">Most devices</option>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </section>
      <p id="notice" class="eyebrow" role="status"></p>
      <p id="backlog" class="meta"></p>
      <section id="stats" class="stats" aria-label="Report counts"></section>
      <section id="reports" aria-live="polite"></section>
      <nav class="pager hidden" id="pager" aria-label="Queue pages">
        <button class="secondary" type="button" id="previous">← Previous</button>
        <span class="label" id="page"></span>
        <button type="button" id="more">Next →</button>
      </nav>
    </section>
  </main>
  <dialog id="decision" class="card" aria-labelledby="decision-title">
    <h3 id="decision-title">Review before removal</h3>
    <div id="decision-media"></div>
    <p id="decision-info" role="status"></p>
    <div class="actions">
      <button id="decision-cancel" class="secondary" type="button" autofocus>Cancel</button>
      <button id="decision-confirm" class="danger" type="button" disabled>Remove permanently</button>
    </div>
  </dialog>
  <div id="toast" class="hidden" role="status"></div>
  <div id="lightbox" class="hidden" role="dialog" aria-modal="true" aria-label="Meme preview">
    <button id="lightbox-close" type="button" class="danger">Close</button>
    <img id="lightbox-image" alt="">
  </div>
  <script nonce="__DESK_NONCE__">
    const state={cursor:null,pages:[null],status:"pending",caseId:null,parent:null,counts:null,cases:[],reports:[],jobs:[],readOnly:false,sequence:0,token:"",session:0};
    const $=id=>document.getElementById(id);
    const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
    const reportId=value=>String(value??"");
    const formatDate=value=>{const parsed=new Date(Number(value));return Number.isNaN(parsed.valueOf())?"UNKNOWN DATE":parsed.toLocaleString()};
    const storagePath=url=>{try{return new URL(url).pathname.split("/").filter(Boolean).pop()||url}catch{return url}};
    // Retire credentials left by older desk versions, even on shared machines.
    try{sessionStorage.removeItem("meme-capsule-report-token")}catch{}
    const deskFetch=async(path,options={})=>{
      if(lockIfExpired())throw new Error("Session expired.");
      const session=state.session;
      const response=await fetch(path,{...options,redirect:"error",cache:"no-store",
        headers:{...options.headers,Authorization:"Bearer "+state.token}});
      if(session===state.session&&response.status===401){
        logout();$("login-error").textContent="Unauthorized. Check the admin API token.";
      }
      return response;
    };
    const showDashboard=show=>{$("login").classList.toggle("hidden",show);$("dashboard").classList.toggle("hidden",!show)};
    let toastTimer;
    const showToast=(message,type="error")=>{const node=$("toast");node.textContent=message;node.style.background=type==="success"?"var(--green)":"var(--pink)";node.style.color=type==="success"?"#111":"#fff";node.classList.remove("hidden");clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.add("hidden"),4500)};
    const placeholder=report=>"data:image/svg+xml;charset=UTF-8,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="#252525"/><text x="50%" y="48%" fill="#f4c300" font-family="Arial" font-size="34" text-anchor="middle">IMAGE UNAVAILABLE</text><text x="50%" y="58%" fill="#988ca1" font-family="Arial" font-size="20" text-anchor="middle">'+String(report.meme_title||"UNTITLED").replace(/[<>&"]/g,"")+"</text></svg>");
    const preview=report=>{
      const url=String(report.meme_url||"");
      return (!url?'<div class="empty">NO VERIFIED PREVIEW</div>':report.media_type==="video"?
            '<video controls preload="none" width="250" src="'+escapeHtml(url)+'"></video>':
          '<button class="preview-button" type="button" data-preview="'+escapeHtml(url)+'" data-title="'+escapeHtml(report.meme_title||"UNTITLED")+'">'+
            '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="'+escapeHtml(url)+'" alt="'+escapeHtml(report.meme_title||"UNTITLED")+'" data-fallback="'+escapeHtml(placeholder(report))+'">'+
          '</button>');
    };
    const copyRow=url=>(url?'<div class="copy-row"><span class="path">FILE: '+escapeHtml(storagePath(url))+'</span><button class="copy-button secondary" type="button" data-copy="'+escapeHtml(url)+'">Copy URL</button></div>':'');
    const caseMedia=item=>'<aside class="card case-media">'+preview(item)+
      '<h3>'+escapeHtml(item.meme_title||(item.meme_id?"Media unavailable":"Unlinked report"))+'</h3>'+
      '<div class="meta"><span>'+escapeHtml(item.meme_id||"No meme ID")+'</span></div>'+
      (item.hold_id?'<p class="eyebrow">Quarantined</p>':"")+copyRow(item.meme_url)+'</aside>';
    const caseCard=item=>{
      const count=(n,word)=>escapeHtml(n)+" "+word+(n===1?"":"s");
      return '<article class="card report case">'+preview(item)+
        '<div class="report-main">'+
          '<div class="eyebrow">'+(item.hold_id?"Quarantined · ":"")+escapeHtml(item.pending_count)+' pending</div>'+
          '<h3>'+escapeHtml(item.meme_title||(item.meme_id?"Media unavailable":"Unlinked report #"+item.id))+'</h3>'+
          '<div class="meta"><span>'+escapeHtml(item.meme_id||"No meme ID")+'</span><span>First '+escapeHtml(formatDate(item.first_at))+'</span>'+
            (formatDate(item.first_at)!==formatDate(item.created_at)?'<span>Latest '+escapeHtml(formatDate(item.created_at))+'</span>':"")+'</div>'+
          '<div class="reason-list">'+item.reasons.map(r=>'<span>'+escapeHtml(r.reason)+'<b>'+escapeHtml(r.count)+'</b></span>').join("")+'</div>'+
        '</div>'+
        '<div class="case-counts"><div><strong>'+count(item.report_count,"report")+'</strong><p>'+count(item.device_count,"device")+'</p></div>'+
        '<button type="button" data-case="'+escapeHtml(item.id)+'">Review case →</button></div></article>';
    };
    const render=()=>{
      const ages=state.backlog;
      $("backlog").textContent=ages&&ages.oldest_pending_at!=null?
        "Oldest pending "+formatDate(ages.oldest_pending_at)+" · "+ages.pending_over_24h+" pending ≥24h · "+ages.pending_over_7d+" pending ≥7d":"";
      if($("view").value==="cleanup"){
        $("stats").innerHTML="";
        $("reports").innerHTML=state.jobs.map(job=>
          '<article class="job"><span class="badge">'+escapeHtml(job.status)+'</span> Receipt #'+escapeHtml(job.purge_id)+' · '+escapeHtml(job.meme_id)+
          '<p>Report #'+escapeHtml(job.report_id||"unknown")+' · Attempts '+escapeHtml(job.attempts)+' · '+escapeHtml(job.last_error||"Awaiting cleanup")+'</p>'+
          (job.status!=="blocked"?'<p>'+ (job.status==="running"?"Lease expires ":"Eligible after ")+escapeHtml(formatDate(job.next_attempt_at))+'</p>':"")+
          '<button type="button" data-action="retry_cleanup" data-id="'+escapeHtml(job.purge_id)+'">Retry cleanup</button></article>'
        ).join("")||'<div class="card empty">NO OUTSTANDING STORAGE CLEANUP.</div>';
        return;
      }
      const counts=state.counts||{};
      $("stats").innerHTML=Object.entries(counts).map(([label,value])=>{
        const status=label==="total"?"":label;
        return '<button type="button" class="stat" aria-pressed="'+(state.status===status)+'" data-status="'+escapeHtml(status)+'"><span class="label">'+(status||"All reports")+'</span><strong>'+escapeHtml(value)+'</strong></button>';
      }).join("");
      const reports=state.reports;
      const empty='<div class="card empty">NO REPORTS MATCH THE CURRENT FILTERS.</div>';
      if($("view").value==="cases"){
        $("reports").innerHTML=state.cases.map(caseCard).join("")||empty;
      } else {
      const review=state.caseId&&reports.length>0;
      const cards=reports.map(report=>{
        const id=reportId(report.id),url=String(report.meme_url||"");
        return '<article class="card report">'+
          (review?"":preview(report))+
          '<div class="report-main">'+
            '<div class="report-top"><div><span class="badge '+escapeHtml(report.status)+'">'+escapeHtml(report.status)+'</span><span class="badge report-number">#'+escapeHtml(id)+'</span></div><span class="meta">'+escapeHtml(formatDate(report.created_at))+'</span></div>'+
            (review?"":'<h3 class="report-title">'+escapeHtml(report.meme_title||"UNTITLED")+'</h3>')+
            '<div class="reason">WHAT\'S WRONG: <strong>'+escapeHtml(report.reason||"UNSPECIFIED")+'</strong></div>'+
            '<div class="meta">'+(review?"":'<span class="id">MEME ID: '+escapeHtml(report.meme_id||"N/A")+'</span>')+'</div>'+
            (report.redacted?'<div class="meta">Submission metadata redacted</div>':
              '<div class="meta"><span>AUTHOR: '+escapeHtml(report.author||"UNKNOWN")+'</span><span>DEVICE: '+escapeHtml(report.device_suffix?"…"+report.device_suffix:"UNKNOWN")+'</span></div>')+
            (!review?copyRow(url):"")+
            (report.details?'<div class="details"><div class="label">Reporter\'s comment</div><p>'+escapeHtml(report.details)+'</p></div>':"")+
            (report.hold_id?'<p class="eyebrow">Quarantined · Hidden from delivery until restored</p>':"")+
            (state.readOnly?"":$("view").value==="privacy"?
              '<div class="actions"><button class="secondary" data-history="'+escapeHtml(id)+'" type="button">History</button>'+
              '<button type="button" class="danger" data-id="'+escapeHtml(id)+'" data-action="redact">Redact metadata</button></div>'+
              '<div class="history" id="history-'+escapeHtml(id)+'" aria-live="polite"></div>':
              '<input class="note" aria-label="Moderation note" maxlength="500" id="note-'+escapeHtml(id)+'" placeholder="Optional note saved with the next decision">'+
            '<div class="actions">'+
              (report.meme_id&&url?'<button data-id="'+escapeHtml(id)+'" data-meme-id="'+escapeHtml(report.meme_id)+'" data-action="'+(report.hold_id?"restore":"quarantine")+'" type="button">'+(report.hold_id?"Restore":"Quarantine")+'</button>':"")+
              '<button class="secondary" data-history="'+escapeHtml(id)+'" type="button">History</button>'+
              (report.status!=="pending"?'<button class="secondary" data-id="'+escapeHtml(id)+'" data-action="pending" type="button">Reopen</button>':"")+
              (report.status!=="resolved"?'<button class="resolve" data-id="'+escapeHtml(id)+'" data-action="resolved" type="button">Resolve</button>':"")+
              (report.status!=="dismissed"?'<button class="danger" data-id="'+escapeHtml(id)+'" data-action="dismissed" type="button">Dismiss</button>':"")+
              (report.meme_id&&url?'<button class="danger" data-id="'+escapeHtml(id)+'" data-action="archive_meme" data-meme-id="'+escapeHtml(report.meme_id)+'" type="button">Permanently Remove</button><button class="danger" data-id="'+escapeHtml(id)+'" data-action="blacklist_meme" data-meme-id="'+escapeHtml(report.meme_id)+'" type="button">Blacklist + Remove</button>'+(["NSFW","INAPPROPRIATE / NSFW CONTENT"].includes(String(report.reason||'').toUpperCase())?'<button class="secondary nsfw" data-id="'+escapeHtml(id)+'" data-action="mark_nsfw" data-meme-id="'+escapeHtml(report.meme_id)+'" type="button">Mark NSFW</button>':''):"")+
            '</div><div class="history" id="history-'+escapeHtml(id)+'" aria-live="polite"></div>')+
          '</div>'+
        '</article>';
      }).join("")||empty;
      $("reports").innerHTML=review?'<div class="review">'+caseMedia(reports[0])+'<div class="evidence">'+cards+'</div></div>':cards;
      }
      document.querySelectorAll("img[data-fallback]").forEach(image=>image.addEventListener("error",()=>{image.src=image.dataset.fallback;image.removeAttribute("data-fallback")},{once:true}));
    };
    let searchTimer,idleTimer,expiresAt=0;
    const lockIfExpired=()=>{
      // Background tabs can suspend timers. Check elapsed time before renewing.
      if(!expiresAt||Date.now()<expiresAt)return false;
      logout();$("login-error").textContent="Session locked after 15 minutes of inactivity.";
      return true;
    };
    const touchSession=()=>{
      if(!state.token||lockIfExpired())return;
      expiresAt=Date.now()+900000;
      clearTimeout(idleTimer);
      idleTimer=setTimeout(lockIfExpired,900000);
    };
    const logout=()=>{
      if($("decision").open)$("decision").close();
      clearTimeout(searchTimer);
      Object.assign(state,{token:"",pages:[null],cursor:null,reports:[],cases:[],jobs:[],counts:null,parent:null,caseId:null,status:"pending"});
      state.sequence++;
      state.backlog=null;$("backlog").textContent="";
      state.session++;
      expiresAt=0;clearTimeout(idleTimer);clearTimeout(toastTimer);
      $("unlock").disabled=false;
      $("toast").textContent=$("notice").textContent=$("login-error").textContent="";
      $("toast").classList.add("hidden");
      $("lightbox-image").alt="";
      $("reports").innerHTML=$("stats").innerHTML="";
      $("token").value=$("search").value=$("reason").value="";
      $("view").value="cases";$("sort").value="priority";
      $("lightbox").classList.add("hidden");$("lightbox-image").removeAttribute("src");showDashboard(false);
    };
    const load=async(pages=state.pages,recount=true)=>{
      clearTimeout(searchTimer);
      const sequence=++state.sequence,view=$("view").value||"reports";
      const cleanup=view==="cleanup", grouped=view==="cases", held=view==="quarantine";
      $("priority").disabled=!grouped;
      $("sort").classList.toggle("hidden",cleanup||held);
      $("search").classList.toggle("hidden",cleanup);
      $("reason").classList.toggle("hidden",cleanup);
      $("back").classList.toggle("hidden",!state.caseId);
      const params={view,limit:25,before:pages[pages.length-1],summary:recount?1:null,
        case_id:state.caseId,status:state.status,q:$("search").value.trim(),reason:$("reason").value,
        sort:cleanup||held?null:$("sort").value};
      const query=Object.entries(params).filter(([,v])=>v!=null&&v!=="").map(([k,v])=>k+"="+encodeURIComponent(v)).join("&");
      $("notice").textContent="Loading queue…";
      $("pager").classList.add("hidden");
      $("reports").inert=true;
      const response=await deskFetch("/reports?format=json&"+query);
      if(sequence!==state.sequence)return;
      if(!response.ok)throw new Error("Unable to load queue ("+response.status+"). Try Refresh.");
      const data=await response.json();if(sequence!==state.sequence)return;
      state.reports=data.reports||[];state.jobs=data.jobs||[];state.cases=data.cases||[];
      state.cursor=data.next_cursor;state.pages=pages;
      if(recount){state.counts=data.counts;state.backlog=data.backlog}
      state.readOnly=!!data.read_only;
      $("pager").classList.toggle("hidden",pages.length===1&&!state.cursor);
      $("previous").disabled=pages.length===1;$("more").disabled=!state.cursor;
      $("page").textContent="Page "+pages.length;
      $("notice").textContent=state.readOnly?"Read-only · Verify migration 036 to enable decisions":
        cleanup?"Unfinished jobs · Retries check object identity before deleting":
        view==="privacy"?"Closed for at least 24 hours · No active hold · Redaction permanently clears submission metadata and preserves decision history":
        held?"One report per held meme · Restore lifts the hold without deleting media":
        state.caseId?"Case review · Decisions apply to one report. Permanent removal also resolves pending reports for this meme.":
        grouped?"Cases show matching reports · Review a case to see all submissions":
        "Individual reports · Filter by status below";
      $("reports").inert=false;
      showDashboard(true);render();
    };
    const reload=(pages=[null],recount=true)=>{
      const pending=load(pages,recount),sequence=state.sequence;
      return pending.catch(error=>{
        if(sequence!==state.sequence)return;
        $("reports").innerHTML=$("stats").innerHTML="";
        $("notice").textContent="Queue unavailable. Try Refresh.";
        showToast(error.message||"Unable to load queue.");
      });
    };
    const reviewCase=id=>{
      state.parent={pages:state.pages,status:state.status,query:$("search").value,reason:$("reason").value,sort:$("sort").value,scroll:window.scrollY};
      state.caseId=id;state.status="";
      $("view").value="reports";$("sort").value="newest";
      $("reason").value=$("search").value="";
      window.scrollTo(0,0);reload();
    };
    const historyFor=async(id)=>{
      const node=$("history-"+id),session=state.session;
      if(node.innerHTML){node.innerHTML="";return}
      const response=await deskFetch("/reports?format=json&history="+encodeURIComponent(id));
      if(session!==state.session)return;
      if(!response.ok)throw new Error("Unable to load history.");
      const data=await response.json();
      if(session!==state.session)return;
      node.innerHTML=data.actions.map(a=>'<p><strong>'+escapeHtml(a.action)+'</strong> · #'+escapeHtml(a.report_id)+' · '+escapeHtml(a.actor)+' · '+escapeHtml(formatDate(a.created_at))+
        (a.previous_status?'<br>'+escapeHtml(a.previous_status)+' → '+escapeHtml(a.next_status):"")+(a.note?'<br>'+escapeHtml(a.note):"")+'</p>').join("")||"<p>No decisions yet.</p>";
    };
    const confirmRemoval=async(report,action,session)=>{
      const dialog=$("decision"),confirm=$("decision-confirm"),info=$("decision-info");
      const response=await deskFetch("/reports?format=json&review="+encodeURIComponent(report.id));
      if(!response.ok)throw new Error((await response.json()).error||"Review unavailable.");
      const revision=response.headers.get("X-Report-Review");
      if(!revision)throw new Error("Review unavailable. Refresh the desk.");
      const external=response.status===204;
      const blob=external?null:await response.blob();
      if(session!==state.session||dialog.open||!state.reports.includes(report))return null;
      const video=report.media_type==="video";
      const media=document.createElement(video?"video":"img");
      if(video)media.controls=true;
      else media.alt=report.meme_title||"Reported image";
      const local=blob?URL.createObjectURL(blob):null;
      confirm.textContent=action==="blacklist_meme"?"Blacklist and remove":"Remove permanently";
      confirm.disabled=true;
      info.textContent="Loading the current media…";
      media.addEventListener(video?"loadeddata":"load",()=>{
        info.textContent=(external?"Only the catalog entry will be removed. ":"This stored media will be permanently removed. ")+
          "Pending reports for this meme will be resolved. This cannot be undone.";
        confirm.disabled=false;
      },{once:true});
      media.onerror=()=>{confirm.disabled=true;info.textContent="Preview failed. Cancel and check the media."};
      $("decision-media").replaceChildren(media);
      try{
        dialog.returnValue="";
        dialog.showModal();
        $("decision-cancel").onclick=()=>dialog.close();
        confirm.onclick=()=>dialog.close("confirmed");
        media.src=local||report.meme_url;
        await new Promise(resolve=>dialog.addEventListener("close",resolve,{once:true}));
        return dialog.returnValue==="confirmed"&&!confirm.disabled?revision:null;
      }finally{
        if(local)URL.revokeObjectURL(local);
        media.removeAttribute("src");$("decision-media").replaceChildren();
        confirm.onclick=$("decision-cancel").onclick=null;
      }
    };
    const updateReport=async(button)=>{
      const id=button.dataset.id,action=button.dataset.action,original=button.textContent;
      const report=state.reports.find(r=>reportId(r.id)===id);
      if(!report&&action!=="retry_cleanup")return;
      const session=state.session;
      if(action==="retry_cleanup"&&!window.confirm("Recheck this job and delete the stored object if its version matches?"))return;
      if(action==="redact"&&!window.confirm("Permanently clear the submitted URL, title, author, source, device ID, comment and legacy note on report #"+id+"? The report link, category, status and decision history remain. This cannot be undone."))return;
      const destructive=action==="archive_meme"||action==="blacklist_meme";
      const optimisticActions=new Set(["pending","resolved","dismissed","quarantine","restore","mark_nsfw"]);
      const canOptimisticallyUpdate=Boolean(report&&optimisticActions.has(action));
      let rollbackSnapshot=null;
      const messages={redact:"Report metadata redacted. Decision history retained.",quarantine:"Hidden from delivery. Report status unchanged.",restore:"Hold lifted. Normal delivery rules apply.",retry_cleanup:"Storage cleanup completed."};
      if(canOptimisticallyUpdate){
        rollbackSnapshot={
          reports:state.reports.map(r=>({...r})),
          counts:state.counts?{...state.counts}:null
        };
        if(action==="quarantine"||action==="restore"){
          report.hold_id=action==="quarantine"?1:null;
        }else{
          const nextStatus=action==="mark_nsfw"?"resolved":action;
          const prevStatus=report.status;
          report.status=nextStatus;
          if(state.counts&&prevStatus&&prevStatus!==nextStatus){
            if(typeof state.counts[prevStatus]==="number")state.counts[prevStatus]=Math.max(0,state.counts[prevStatus]-1);
            if(typeof state.counts[nextStatus]==="number")state.counts[nextStatus]=state.counts[nextStatus]+1;
          }
        }
        render();
      }else{
        button.disabled=true;button.textContent="Updating...";
      }
      try{
        const revision=destructive?await confirmRemoval(report,action,session):undefined;
        if(session!==state.session)return;
        if(destructive&&!revision){button.disabled=false;button.textContent=original;return}
        const response=await deskFetch("/reports",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,action,review_revision:revision,confirm_redaction:action==="redact"||undefined,meme_id:button.dataset.memeId,preview_url:report?.meme_url,expected_updated_at:report?.updated_at,expected_hold:report?.hold_id,note:$("note-"+id)?.value})});
        if(session!==state.session)return;
        if(!response.ok){const raw=await response.text();let message=raw;try{message=JSON.parse(raw).error||raw}catch{}throw new Error(message||"Update failed ("+response.status+").")}
        const result=await response.json();
        if(session!==state.session)return;
        if(result.cleanup_pending){if(rollbackSnapshot){state.reports=rollbackSnapshot.reports;state.counts=rollbackSnapshot.counts;render()}showToast("Storage cleanup is unfinished. See Storage cleanup for details.");await reload(state.pages);return}
        if(messages[action]){showToast(messages[action],"success");await reload(state.pages);return}
        showToast(action==="archive_meme"?"Meme removed and report resolved.":action==="blacklist_meme"?"Meme blacklisted, removed, and report resolved.":action==="mark_nsfw"?"Meme marked NSFW and report resolved.":"Report #"+id+" marked "+action+".","success");await reload(state.pages);
      }catch(error){
        if(session!==state.session)return;
        if(rollbackSnapshot){state.reports=rollbackSnapshot.reports;state.counts=rollbackSnapshot.counts;render()}
        else{button.disabled=false;button.textContent=original}
        showToast(error instanceof Error?error.message:"Unable to update report.");
      }
    };
    $("unlock").addEventListener("click",async()=>{
      if($("unlock").disabled)return;
      state.token=$("token").value.trim();$("token").value="";
      if(!state.token){$("login-error").textContent="Admin API token is required.";return}
      $("login-error").textContent="";$("unlock").disabled=true;
      const session=++state.session;
      touchSession();
      try{await load()}catch{
        if(session===state.session){logout();$("login-error").textContent="Unable to open report desk."}
      }finally{$("unlock").disabled=false}
    });
    $("token").addEventListener("keydown",event=>{if(event.key==="Enter")$("unlock").click()});
    $("refresh").addEventListener("click",()=>reload());
    $("more").addEventListener("click",()=>{if(state.cursor){window.scrollTo(0,0);reload([...state.pages,state.cursor],false)}});
    $("previous").addEventListener("click",()=>{if(state.pages.length>1){window.scrollTo(0,0);reload(state.pages.slice(0,-1),false)}});
    $("back").addEventListener("click",async()=>{
      const parent=state.parent;if(!parent)return;
      state.caseId=state.parent=null;state.status=parent.status;
      $("view").value="cases";$("sort").value=parent.sort;$("reason").value=parent.reason;$("search").value=parent.query;
      await reload(parent.pages);window.scrollTo(0,parent.scroll);
    });
    $("view").addEventListener("change",()=>{
      state.caseId=state.parent=null;
      const grouped=$("view").value==="cases";
      $("sort").value=grouped?"priority":"newest";state.status=grouped?"pending":"";
      $("search").value=$("reason").value="";reload();
    });
    $("logout").addEventListener("click",logout);
    $("search").addEventListener("input",()=>{
      clearTimeout(searchTimer);state.sequence++;$("reports").inert=true;$("pager").classList.add("hidden");
      searchTimer=setTimeout(()=>reload(),350);
    });
    $("search").addEventListener("keydown",e=>{if(e.key==="Enter")reload()});
    $("reason").addEventListener("change",()=>reload());
    $("sort").addEventListener("change",()=>reload());
    $("stats").addEventListener("click",event=>{
      const button=event.target.closest("button[data-status]");if(!button)return;
      state.status=button.dataset.status;reload();
    });
    $("reports").addEventListener("click",async event=>{
      const button=event.target.closest("button");if(!button)return;
      if(button.dataset.case){reviewCase(button.dataset.case);return}
      if(button.dataset.history){await historyFor(button.dataset.history).catch(error=>showToast(error.message));return}
      if(button.dataset.id&&button.dataset.action){await updateReport(button);return}
      if(button.dataset.copy){try{await navigator.clipboard.writeText(button.dataset.copy);showToast("Meme URL copied.","success")}catch{showToast("Clipboard access failed. Copy the URL manually.")};return}
      if(button.dataset.preview){$("lightbox-image").src=button.dataset.preview;$("lightbox-image").alt=button.dataset.title||"Meme preview";$("lightbox").classList.remove("hidden")}
    });
    $("lightbox-close").addEventListener("click",()=>$("lightbox").classList.add("hidden"));
    $("lightbox").addEventListener("click",event=>{if(event.target===$("lightbox"))$("lightbox").classList.add("hidden")});
    document.addEventListener("keydown",event=>{if(event.key==="Escape")$("lightbox").classList.add("hidden")});
    for(const event of ["keydown","pointerdown","scroll"])document.addEventListener(event,touchSession,{passive:true});
    document.addEventListener("visibilitychange",lockIfExpired);
    window.addEventListener("pagehide",logout);
  </script>
</body>
</html>`;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  if (url.searchParams.get("format") !== "json") {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return new Response(dashboardHtml.replaceAll("__DESK_NONCE__", nonce), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": [
          "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
          "script-src 'nonce-" + nonce + "'",
          "style-src 'nonce-" + nonce + "' https://fonts.googleapis.com",
          "font-src https://fonts.gstatic.com", "connect-src 'self'",
          "img-src 'self' https: data: blob:", "media-src 'self' https: blob:"
        ].join("; ")
      }
    });
  }

  const authError = requireAdmin(request, env);
  if (authError) return authError;

  const ready = await moderationReady(env.DB).catch(() => false);
  if (url.searchParams.has("review")) {
    if (request.headers.has("X-Report-Device-Hash")) {
      return json({ error: "Device lookup requires redaction review." }, { status: 400 });
    }
    if (!ready) return migrationRequired();
    return openReview(env, url.searchParams.get("review")!);
  }
  const history = url.searchParams.get("history");
  if (request.headers.has("X-Report-Device-Hash") && (history || url.searchParams.get("view") !== "privacy")) {
    return json({ error: "Device lookup requires redaction review." }, { status: 400 });
  }
  const view = url.searchParams.get("view");
  if (!ready && (history || view === "cleanup" || view === "quarantine")) return migrationRequired();
  if (history) {
    const actions = await env.DB.prepare(
      `
      SELECT id, report_id, action, actor, previous_status, next_status, note, created_at
      FROM moderation_actions
      WHERE report_id = ? OR meme_id = (SELECT meme_id FROM meme_reports WHERE id = ?)
      ORDER BY id DESC LIMIT 100
    `
    )
      .bind(history, history)
      .all();
    return json({ actions: actions.results }, { headers: { "Cache-Control": "no-store" } });
  }
  if (view === "cleanup") {
    const before = Number(url.searchParams.get("before") || Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1) return json({ error: "Invalid cursor." }, { status: 400 });
    const jobs = await env.DB.prepare(
      `
      SELECT j.purge_id, j.report_id, j.status, j.attempts, j.next_attempt_at, j.last_error, p.meme_id
      FROM moderation_jobs j JOIN meme_purge_log p ON p.id = j.purge_id
      WHERE j.status <> 'completed' AND j.purge_id < ? ORDER BY j.purge_id DESC LIMIT 101
    `
    )
      .bind(before)
      .all<{ purge_id: number }>();
    const next_cursor = jobs.results.length > 100 ? jobs.results[99].purge_id : null;
    return json({ jobs: jobs.results.slice(0, 100), next_cursor }, { headers: { "Cache-Control": "no-store" } });
  }

  return reportQueue(env, url.searchParams, ready, request.headers.get("X-Report-Device-Hash"));
};

const migrationRequired = () =>
  json({ error: "Moderation is read-only until migration 036 is verified." }, { status: 503 });
const conflict = () => json({ error: "Report or quarantine changed. Refresh the desk." }, { status: 409 });

export const onRequestPatch: PagesFunction<Env> = async (context) => {
  const authError = requireAdmin(context.request, context.env);
  if (authError) return authError;
  const response = await moderateReport(context);
  const status = response.status;
  const outcome = status === 202 ? "cleanup_pending" : status === 409 ? "conflict" :
    status >= 500 ? "failed" : response.ok ? "completed" : "rejected";
  console.info({ event: "report_moderation", outcome, status });
  return response;
};

const moderateReport: PagesFunction<Env> = async ({ request, env }) => {
  let payload: {
    id?: string | number;
    action?: ReportAction;
    confirm_redaction?: boolean;
    meme_id?: string;
    preview_url?: string;
    review_revision?: string;
    note?: string;
    expected_updated_at?: number;
    expected_hold?: number | null;
  };
  try {
    payload = (await request.json()) as typeof payload;
    if (!payload || typeof payload !== "object") throw new Error();
  } catch {
    return json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const id = typeof payload.id === "number" || typeof payload.id === "string" ? String(payload.id).trim() : "";
  const action = payload.action;
  if (
    !/^[1-9]\d*$/.test(id) ||
    !Number.isSafeInteger(Number(id)) ||
    !action ||
    ![
      "pending",
      "resolved",
      "dismissed",
      "archive_meme",
      "blacklist_meme",
      "mark_nsfw",
      "quarantine",
      "restore",
      "retry_cleanup",
      "redact"
    ].includes(action)
  ) {
    return json({ error: "A report id and valid moderation action are required." }, { status: 400 });
  }

  if (payload.note !== undefined && (typeof payload.note !== "string" || payload.note.length > 500)) {
    return json({ error: "Use a note of up to 500 characters." }, { status: 400 });
  }

  try {
    if (!(await moderationReady(env.DB).catch(() => false))) return migrationRequired();
    if (action === "redact") {
      if (payload.confirm_redaction !== true || !Number.isSafeInteger(payload.expected_updated_at) || payload.note) {
        return json({ error: "Confirm redaction with the displayed report version and no note." }, { status: 400 });
      }
      if (!(await hasReportMetadata(env.DB).catch(() => false))) {
        return json({ error: "Verify report metadata columns before redaction." }, { status: 503 });
      }
      const now = Date.now();
      const cutoff = now - DUPLICATE_WINDOW;
      const target = await env.DB.prepare(
        "SELECT reason, (device_id = '' AND meme_url = '') AS redacted FROM meme_reports WHERE id = ?"
      ).bind(id).first<{ reason: string; redacted: number }>();
      if (!target) return json({ error: "Report not found." }, { status: 404 });
      if (target.redacted) return json({ success: true, id, action, already_redacted: true });

      // Validate the version, closure, age and absence of a hold inside the write
      // transaction. A failed guard violates the ledger's NOT NULL constraint.
      const reason = reportReasons.get(target.reason.trim().toLowerCase()) ?? "Other";
      await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO moderation_actions(report_id, meme_id, action, actor, previous_status, next_status, created_at)
          SELECT CASE WHEN r.updated_at = ? AND ${redactionEligible} THEN r.id END,
                 r.meme_id, 'redact', 'admin_api_token', r.status, r.status, ?
          FROM (SELECT ? AS id) target LEFT JOIN meme_reports r ON r.id = target.id
        `).bind(payload.expected_updated_at!, cutoff, cutoff, now, id),
        env.DB.prepare(`
          UPDATE meme_reports SET device_id = '', meme_url = '', meme_title = '', author = '',
            source = '', reason = ?, details = NULL, moderator_notes = NULL, updated_at = ?
          WHERE id = ?
        `).bind(reason, now, id)
      ]);
      return json({ success: true, id, action });
    }
    if (action === "retry_cleanup") {
      // For this action id is the purge receipt, never a user-supplied object key.
      const status = await runCleanup(env, Number(id), true);
      if (status === "unavailable") return json({ error: "Job unavailable or already claimed." }, { status: 409 });
      return json(
        { status, cleanup_pending: status !== "completed" },
        { status: status === "completed" ? 200 : 202 }
      );
    }

    const report = await env.DB.prepare(
      `
      SELECT r.meme_id, r.status, r.updated_at, h.id AS hold_id
      FROM meme_reports r LEFT JOIN moderation_holds h ON h.meme_id = r.meme_id WHERE r.id = ?
    `
    )
      .bind(id)
      .first<{ meme_id: string | null; status: ReportStatus; updated_at: number; hold_id: number | null }>();
    if (!report) return json({ error: "Report not found." }, { status: 404 });
    if (
      (payload.expected_updated_at !== undefined && report.updated_at !== payload.expected_updated_at) ||
      (payload.expected_hold !== undefined && report.hold_id !== payload.expected_hold)
    )
      return conflict();

    const memeId = report.meme_id;
    const now = Date.now();
    // A stale read produces a NULL report_id, aborting the entire D1 batch.
    const audit = (
      next: ReportStatus,
      target?: { storage_path: string | null; image_url: string | null; content_hash: string | null }
    ) =>
      env.DB.prepare(
        `
        INSERT INTO moderation_actions(report_id, meme_id, action, actor, previous_status, next_status, note, created_at)
        VALUES ((
          SELECT r.id FROM meme_reports r LEFT JOIN moderation_holds h ON h.meme_id = r.meme_id
          WHERE r.id = ? AND r.meme_id IS ? AND r.updated_at = ? AND r.status IS ? AND h.id IS ?
          ${target ? "AND EXISTS (SELECT 1 FROM memes m WHERE m.id = r.meme_id AND m.storage_path IS ? AND m.image_url IS ? AND m.content_hash IS ?)" : ""}
        ), ?, ?, 'admin_api_token', ?, ?, ?, ?)
      `
      ).bind(
        id,
        memeId,
        report.updated_at,
        report.status,
        report.hold_id,
        ...(target ? [target.storage_path, target.image_url, target.content_hash] : []),
        memeId,
        action,
        report.status,
        next,
        payload.note?.trim() || null,
        now
      );
    const setStatus = (next: ReportStatus) =>
      env.DB.prepare("UPDATE meme_reports SET status = ?, updated_at = MAX(updated_at + 1, ?) WHERE id = ?").bind(
        next,
        now,
        id
      );

    if (action === "pending" || action === "resolved" || action === "dismissed") {
      await env.DB.batch([audit(action), setStatus(action)]);
      return json({ success: true, id, status: action, action });
    }
    if (!memeId?.trim()) return json({ error: "No linked meme to moderate." }, { status: 400 });
    if (payload.meme_id !== undefined && payload.meme_id !== memeId) {
      return json({ error: "Report target changed. Refresh the desk." }, { status: 409 });
    }
    const meme = await env.DB.prepare("SELECT image_url, storage_path, content_hash FROM memes WHERE id = ?")
      .bind(memeId)
      .first<{ image_url: string | null; storage_path: string | null; content_hash: string | null }>();
    if (!meme) return json({ error: "The reported meme no longer exists." }, { status: 404 });
    const preview = canonicalUrl(env, meme);
    if (!preview || (payload.preview_url !== undefined && payload.preview_url !== preview)) {
      return json({ error: "Preview unavailable or changed. Refresh the desk." }, { status: 409 });
    }

    if (action === "quarantine" || action === "restore") {
      const hold = action === "quarantine";
      if (hold === Boolean(report.hold_id)) return conflict();
      const change = hold
        ? env.DB.prepare("INSERT INTO moderation_holds (meme_id, report_id, created_at) VALUES (?, ?, ?)").bind(
            memeId,
            id,
            now
          )
        : env.DB.prepare("DELETE FROM moderation_holds WHERE id = ? AND meme_id = ?").bind(report.hold_id, memeId);
      await env.DB.batch([audit(report.status, meme), change, setStatus(report.status)]);
      await invalidateCorpusCaches(env, { moderation: true });
      return json({ success: true, id, status: report.status, action, quarantined: hold });
    }

    if (action === "mark_nsfw") {
      await env.DB.batch([
        audit("resolved", meme),
        env.DB.prepare("UPDATE memes SET is_nsfw = 1, nsfw_flagged_by = 'report' WHERE id = ?").bind(memeId),
        setStatus("resolved")
      ]);
      await invalidateCorpusCaches(env, { moderation: true });
      return json({ success: true, id, status: "resolved", action });
    }

    const ban = action === "blacklist_meme";
    if (ban && !(await hasReportBlacklist(env.DB))) {
      return json({ error: "Blacklist schema unavailable. No media removed." }, { status: 503 });
    }
    if (payload.meme_id !== memeId || payload.preview_url !== preview ||
        payload.expected_updated_at !== report.updated_at || payload.expected_hold !== report.hold_id) {
      return conflict();
    }
    const object = await verifyReview(env, id, { ...meme, ...report, meme_id: memeId }, payload.review_revision);
    if (object instanceof Response) return object;
    const purge = await purgeMeme(env, memeId, {
      actor: "moderation_report",
      reason: `report_action_${action}`,
      detail: JSON.stringify({ report_id: id }),
      moderation: {
        reportId: id,
        target: meme,
        object,
        audit: audit("resolved", meme),
        blacklist: ban ? blacklistStatements(env.DB, memeId, meme.content_hash, id) : []
      }
    });
    return json(
      {
        success: true,
        id,
        status: "resolved",
        action,
        cleanup_pending: Boolean(purge.cleanupPending)
      },
      { status: purge.cleanupPending ? 202 : 200 }
    );
  } catch (error) {
    if (/NOT NULL constraint failed: meme_purge_log\.meme_id/.test(String(error))) {
      return json({ error: "Media changed or a judge removal record protects this meme. Refresh before proceeding." }, { status: 409 });
    }
    if (/NOT NULL constraint failed: moderation_actions\.report_id/.test(String(error)))
      return conflict();
    return json({ error: "Moderation failed. Refresh the desk to verify the current state." }, { status: 500 });
  }
};
