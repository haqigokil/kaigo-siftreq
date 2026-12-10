const $ = s => document.querySelector(s);
const loginHelpHTML=$("#staffHelp").innerHTML;
let savedSnapshot="", saving=false;
let pinSetupNames=new Set();
const labels={Y:"休み",U:"有休",F:"日勤",S:"半日",K:"研修"};
const snapshot=()=>JSON.stringify([...state.requests].sort());
const state = { name:"", token:"", month:"", settings:null, selectedCode:"Y", allowedCodes:["Y","U","F"], leaveCounts:{}, leaveOthers:{}, savedLeave:new Set(), capExempt:false, requests:new Map() };

async function api(path, payload) {
  let res;
  try {
    res = await fetch(path, {
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(payload)
    });
  } catch {
    throw new Error("通信エラー：サーバーに接続できません。");
  }

  const contentType = res.headers.get("content-type") || "";
  let data = null;

  if (contentType.includes("application/json")) {
    data = await res.json().catch(() => null);
  } else {
    const raw = await res.text().catch(() => "");
    if (res.status === 404) {
      throw new Error("APIが見つかりません（404）。Pages Functions の再デプロイが必要です。");
    }
    if (res.status >= 500) {
      throw new Error("サーバーエラーです。D1データベースのDB bindingを確認してください。");
    }
    throw new Error(raw ? `通信エラー HTTP ${res.status}` : "通信エラー");
  }

  if (!res.ok || !data || data.ok === false) {
    const err = new Error(data?.detail ? `${data.error || "サーバーエラー"}：${data.detail}` : (data?.error || `HTTP ${res.status}`));
    err.status = res.status; err.sessionExpired = Boolean(data?.sessionExpired); err.data = data;
    throw err;
  }
  return data;
}
function msg(el, text, ok=false){ el.textContent=text||""; el.className=`message ${text?(ok?"ok":"error"):""}`; }
function monthLabel(m){ if(!m)return"-"; const [y,mo]=m.split("-"); return Number(mo)===12 ? `${y}年12月1日〜${Number(y)+1}年1月11日` : `${y}年${Number(mo)}月`; }
function formatJPDate(ds){ return `${Number(ds.slice(5,7))}月${Number(ds.slice(8,10))}日`; }
function isOpen(){ const s=state.settings; if(!s?.requestsOpen)return false; const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo"}).format(new Date()); return !s.deadline || today<=s.deadline; }

async function loadMembers(){
  try{
    const data=await api("/api/bootstrap",{});
    state.settings=data.settings;
    pinSetupNames=new Set(data.pinSetup||[]);
    state.month=data.settings.requestMonth;

    const select=$("#memberName");
    select.innerHTML='<option value="">選択してください</option>';
    for(const name of data.members){
      const o=document.createElement("option");
      o.value=name;
      o.textContent=name;
      select.appendChild(o);
    }

    const adminOption=document.createElement("option");adminOption.value="__admin__";adminOption.textContent="管理者（Admin）";select.appendChild(adminOption);
    select.disabled=false;
    $("#loginBtn").disabled=false;
    msg($("#loginMsg"),"名前を選び、PINを入力してください。",true);
  }catch(e){
    msg($("#loginMsg"),e.message);
  }
}

const STAFF_SESSION_KEY="kaigo_staff_session";
function readStaffSession(){try{const s=JSON.parse(sessionStorage.getItem(STAFF_SESSION_KEY)||"null");if(s?.token&&Number(s.expiresAt)>Date.now())return s;}catch{}sessionStorage.removeItem(STAFF_SESSION_KEY);return null;}
function showAdminScene(){
  $("#staffPin").value="";
  $("#loginScene").classList.add("hidden");
  $("#adminDashboard").classList.remove("hidden");
  document.body.classList.remove("is-login","staff-page");
  document.body.classList.add("is-admin","admin-page");
}
function enterStaffArea(data){
  if(data.staffToken){state.token=data.staffToken;sessionStorage.setItem(STAFF_SESSION_KEY,JSON.stringify({token:data.staffToken,expiresAt:data.expiresAt}));}
  const name=data.member;
  state.leaveCounts=data.leaveCounts||{}; state.leaveOthers=data.leaveOthers||{}; state.capExempt=Boolean(data.capExempt); state.name=name; state.settings=data.settings; state.month=data.month;
  state.allowedCodes=data.allowedCodes||["Y","U","F",...(["及川","増田"].includes(name)?["S"]:[])];
  state.requests=new Map(data.requests.map(r=>[r.request_date,r.shift_code]));
  state.savedLeave=new Set(data.requests.filter(r=>['Y','U','K'].includes(r.shift_code)).map(r=>r.request_date));
  savedSnapshot=snapshot();
  $("#loginScene").classList.add("hidden");document.body.classList.remove("is-login");$("#staffPin").value=""; $("#requestArea").classList.remove("hidden"); renderAll();
}
function endStaffSession(text){
  sessionStorage.removeItem(STAFF_SESSION_KEY);
  $("#staffHelp").innerHTML=loginHelpHTML; state.name="";state.token="";state.requests.clear(); savedSnapshot=snapshot();
  $("#requestArea").classList.add("hidden");$("#loginScene").classList.remove("hidden");document.body.classList.add("is-login");$("#staffPin").value="";
  if(text)msg($("#loginMsg"),text);
}
// Restore a login after a page refresh (session lasts until the tab is closed or the token expires).
async function restoreSession(){
  if(window.adminPortal?.resume&&await window.adminPortal.resume().catch(()=>false)){showAdminScene();return;}
  const s=readStaffSession(); if(!s)return;
  try{ const data=await api("/api/staff/load",{staffToken:s.token,month:state.month}); state.token=s.token; enterStaffArea(data); }
  catch(e){ endStaffSession(e.status===401?e.message:""); }
}

let loginPending=false;
async function login(){
  if(loginPending)return;
  const name=$("#memberName").value, pin=$("#staffPin").value.trim();
  if(!name||!pin){ msg($("#loginMsg"),"名前とPINを入力してください。"); return; }
  loginPending=true;
  $("#loginBtn").disabled=true;
  try{
    if(name==="__admin__"){
      await window.adminPortal.open(pin);
      sessionStorage.removeItem("kaigo_admin_pin");
      showAdminScene();
      return;
    }
    sessionStorage.removeItem("kaigo_admin_pin");
    window.adminPortal.close();
    if(pinSetupNames.has(name)){
      const pin2=$("#staffPin2").value.trim();
      if(!/^\d{4,6}$/.test(pin)){ msg($("#loginMsg"),"PINは4〜6桁の数字で入力してください。"); return; }
      if(pin!==pin2){ msg($("#loginMsg"),"確認用PINが一致しません。"); return; }
      try{ await api("/api/staff/set-pin",{name,pin}); }
      catch(e){ if(e.data?.pinAlreadySet){ pinSetupNames.delete(name); updatePinSetupMode(); } throw e; }
      pinSetupNames.delete(name);
    }
    const data=await api("/api/staff/load",{name,pin,month:state.month});
    enterStaffArea(data);
  }catch(e){ msg($("#loginMsg"),e.message); }finally{loginPending=false;$("#loginBtn").disabled=false;}
}

function renderTypes(){
  const holder=$("#typeButtons");
  holder.innerHTML="";
  const labels={Y:"休み",U:"有休",F:"日勤",S:"半日",K:"研修"};
  const codes=state.allowedCodes; holder.style.gridTemplateColumns=`repeat(${Math.max(1,codes.length)},minmax(0,1fr))`;

  if(!codes.includes(state.selectedCode)) state.selectedCode=codes[0]||"";

  for(const code of codes){
    const b=document.createElement("button");
    b.className=`type-btn ${code===state.selectedCode?"active":""}`;
    b.dataset.code=code;
    b.type="button";
    b.innerHTML='<span class="tic" aria-hidden="true"></span><span class="type-label"></span>'; b.querySelector('.tic').textContent=({Y:'休',U:'有',F:'日',S:'半',K:'研'})[code];
    b.querySelector(".type-label").textContent=labels[code];
    b.setAttribute("aria-pressed",String(code===state.selectedCode)); b.disabled=!isOpen();
    b.setAttribute("aria-label", labels[code]);
    b.onclick=()=>{state.selectedCode=code;renderTypes();renderSummary();holder.querySelector(`[data-code="${code}"]`).focus({preventScroll:true});};
    holder.appendChild(b);
  }
}
// Daily leave cap (休み・有休・研修): 0 = no cap. Staff flagged 休み上限の対象外 are never limited.
function leaveCap(ds){const [y,m,d]=ds.split('-').map(Number),w=new Date(y,m-1,d).getDay(),weekend=w===0||w===6;if(state.capExempt)return 0;const c=Number(weekend?state.settings?.leaveCapWeekend:state.settings?.leaveCapWeekday)||0;return c>0?c:0;}
function leaveFull(ds){const cap=leaveCap(ds);return cap>0&&!state.savedLeave.has(ds)&&Number(state.leaveOthers[ds]||0)>=cap;}
let capToastTimer=0;
function showCapToast(text){const t=$("#capToast");t.textContent=text;t.hidden=false;clearTimeout(capToastTimer);capToastTimer=setTimeout(()=>{t.hidden=true;},3500);}
function renderCalendar(){
 const root=$("#calendar");root.replaceChildren();const groups=new Map();
 {const wd=Number(state.settings?.leaveCapWeekday)||0,we=Number(state.settings?.leaveCapWeekend)||0,note=$("#leaveCapNote");const parts=state.capExempt?[]:[wd>0?`平日 ${wd}人`:"",we>0?`土日 ${we}人`:""].filter(Boolean);note.classList.toggle("hidden",!parts.length);note.textContent=parts.length?`休み・有休・研修は1日 ${parts.join("・")}まで（先着順）。「満」の日は選べません。`:"";}
 for(const ds of state.settings.requestDates){const key=ds.slice(0,7);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(ds);}
 for(const [month,dates] of groups){
  const [y,m]=month.split('-').map(Number),block=document.createElement('div');block.className='month-block';
  const head=document.createElement('div');head.className='month-head';const title=document.createElement('b');title.textContent=`${y}年${m}月`;const count=document.createElement('span');count.textContent=`あなたの希望：${dates.filter(ds=>state.requests.has(ds)).length}件`;head.append(title,count);
  const weekdays=document.createElement('div');weekdays.className='week-head';['日','月','火','水','木','金','土'].forEach((label,i)=>{const s=document.createElement('span');s.textContent=label;s.className=i===0?'sun':i===6?'sat':'';weekdays.append(s);});
  const cal=document.createElement('div');cal.className='calendar';
  const firstDay=Number(dates[0].slice(8));for(let i=0;i<new Date(y,m-1,firstDay).getDay();i++){const empty=document.createElement('div');empty.className='day empty';cal.append(empty);}
  for(const ds of dates){
   const d=Number(ds.slice(8)),dow=new Date(y,m-1,d).getDay(),code=state.requests.get(ds)||'',n=Number(state.leaveCounts[ds]||0);
   const el=document.createElement('button');el.type='button';el.className=`day ${dow===0?'sun':dow===6?'sat':''} ${code?'code-'+code:''}`;el.dataset.date=ds;
   const num=document.createElement('span');num.className='num';num.textContent=d;const badge=document.createElement('span');badge.className='count';badge.textContent=n>0?n+'人':'';
   const cap=leaveCap(ds),full=leaveFull(ds),mine=['Y','U','K'].includes(code);if(cap>0){const left=Math.max(0,cap-Number(state.leaveOthers[ds]||0)-(mine?1:0));badge.textContent=full&&!mine?'満':`残${left}`;badge.classList.add(full&&!mine?'cap-full':left===0?'cap-zero':'cap-left');if(full&&!mine)el.classList.add('is-full');}
   el.append(num,badge);
   if(code){const c=document.createElement('span');c.className='code';c.textContent=({Y:'休',U:'有',F:'日',S:'半',K:'研'})[code]||code;el.append(c);}
   const bg=['#fff','#fff7ea','#ffedcf','#ffdfae','#ffcf8b','#ffb877'][Math.min(5,Math.max(0,n))];if(!code)el.style.backgroundColor=bg;
   el.setAttribute('aria-label',`${m}月${d}日、${labels[code]||'未選択'}、保存済み休暇${n}人`);el.setAttribute('aria-pressed',String(Boolean(code)));el.disabled=!isOpen()||saving;
   el.onclick=()=>{if(['Y','U','K'].includes(state.selectedCode)&&state.requests.get(ds)!==state.selectedCode&&!['Y','U','K'].includes(state.requests.get(ds))&&leaveFull(ds)){showCapToast(`${m}月${d}日は休み希望が上限（${leaveCap(ds)}人）に達しています。別の日を選んでください。`);return;}if(state.requests.get(ds)===state.selectedCode||(state.requests.has(ds)&&!state.allowedCodes.includes(state.requests.get(ds))))state.requests.delete(ds);else if(state.selectedCode)state.requests.set(ds,state.selectedCode);renderCalendar();renderSummary();root.querySelector(`[data-date="${ds}"]`)?.focus({preventScroll:true});};cal.append(el);
  }
  block.append(head,weekdays,cal);root.append(block);
 }
}
function renderSummary(){
  const list=$("#requestList"), items=[...state.requests.entries()].sort((a,b)=>a[0].localeCompare(b[0])); $("#requestCount").textContent=String(items.length);
  const totals=Object.fromEntries(Object.keys(labels).map(c=>[c,items.filter(([,v])=>v===c).length]));
  $("#typeSummary").textContent=Object.entries(totals).filter(([c])=>state.allowedCodes.includes(c)||totals[c]>0).map(([c,n])=>`${labels[c]} ${n}日`).join(" / ");
  $("#selectedLabel").textContent=`選択中：${labels[state.selectedCode]||"申請可能な種別はありません"}`;
  $("#saveBtn").textContent=saving?"保存中…":!isOpen()?"受付終了":"保存する"; $("#saveBtnDesktop").textContent=saving?"保存中…":!isOpen()?"保存できません（受付終了）":"保存する";
  $("#saveBtn").disabled=!isOpen()||saving; $("#saveBtnDesktop").disabled=$("#saveBtn").disabled; updateStaffSteps();
  $("#dirtyStatus").textContent=snapshot()!==savedSnapshot?"未保存の変更があります":"";
  list.innerHTML=""; list.className=`request-list ${items.length?"":"empty"}`;
  if(!items.length){list.textContent="まだ選択されていません。";return}
  const labelMap={Y:"休み",U:"有休",F:"日勤",S:"半日",K:"研修"};for(const [d,c] of items){const p=document.createElement("span");p.className="request-pill";p.dataset.code=c;p.textContent=`${formatJPDate(d)} · ${labelMap[c]||c}`;list.appendChild(p)}
}
function renderAll(){
  $("#staffHeading").textContent=state.name; $("#staffAvatar").textContent=Array.from(state.name)[0]||"";
  $("#staffHelp").textContent="ご不明な点がございましたら、管理者（天津、イルファン）までお問い合わせください。";
  $("#announcementText").textContent=state.settings?.announcement||"";
  $("#announcementBox").classList.toggle("hidden",!state.settings?.announcement);
  $("#monthLabel").textContent=monthLabel(state.month); $("#deadlineLabel").textContent=state.settings?.deadline||"設定なし";renderDeadlineCountdown();
  const open=isOpen(); $("#closedBanner").classList.toggle("hidden",open); $("#requestArea").classList.toggle("is-closed",!open); $("#saveBtn").disabled=!open; renderTypes();renderCalendar();renderSummary();
}
function renderDeadlineCountdown(){
  const badge=$('#deadlineCountdown');
  if(!badge)return;
  const value=window.kaigoDeadline.countdown(state.settings?.deadline);
  badge.classList.toggle('hidden',!value||(!isOpen()&&value.days>=0));
  badge.textContent=value?.text||'';
  if(value){badge.dataset.tone=value.tone;badge.setAttribute('aria-label',value.label);badge.title=value.label;}
}
setInterval(()=>{if(state.name)renderDeadlineCountdown();},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.name)renderDeadlineCountdown();});
async function save(){
  if(saving||!isOpen())return;
  saving=true; renderCalendar();renderSummary(); $("#confirmSave").disabled=true;
  try{ const requests=[...state.requests.entries()].map(([date,code])=>({date,code})); const data=await api("/api/staff/save",{staffToken:state.token,month:state.month,requests}); savedSnapshot=snapshot(); state.savedLeave=new Set(requests.filter(r=>['Y','U','K'].includes(r.code)).map(r=>r.date)); $("#saveDialog").close(); msg($("#saveMsg"),`${data.saved}件の希望を保存しました。`,true); }
  catch(e){$("#saveDialog").close();if(e.sessionExpired){saving=false;endStaffSession(e.message);return;}msg($("#saveMsg"),e.message);if(e.data?.fullDates)showCapToast(e.message);}
  finally {saving=false;$("#confirmSave").disabled=false;renderCalendar();renderSummary();}
  try {const fresh=await api("/api/staff/load",{staffToken:state.token,month:state.month});state.leaveCounts=fresh.leaveCounts||{};state.leaveOthers=fresh.leaveOthers||{};state.savedLeave=new Set((fresh.requests||[]).filter(r=>['Y','U','K'].includes(r.shift_code)).map(r=>r.request_date));renderCalendar();} catch {}
}
function logout(){ if(saving)return; if(snapshot()!==savedSnapshot&&!confirm("未保存の変更があります。ログアウトしますか？"))return; $("#staffHelp").innerHTML=loginHelpHTML; sessionStorage.removeItem(STAFF_SESSION_KEY); state.name="";state.token="";state.requests.clear(); $("#requestArea").classList.add("hidden");$("#loginScene").classList.remove("hidden");document.body.classList.add("is-login");$("#staffPin").value=""; }

$("#loginForm").addEventListener("submit",e=>{e.preventDefault();login();}); $("#saveBtn").addEventListener("click",()=>{$("#confirmSummary").textContent=monthLabel(state.month)+"："+$("#typeSummary").textContent;$("#saveDialog").showModal();}); $("#logoutBtn").addEventListener("click",logout);
$("#confirmSave").addEventListener("click",save);
$("#cancelSave").addEventListener("click",()=>$("#saveDialog").close());
window.addEventListener("beforeunload",e=>{if(state.name&&snapshot()!==savedSnapshot){e.preventDefault();e.returnValue="";}});
window.addEventListener("DOMContentLoaded",async()=>{await loadMembers();await restoreSession();});

$("#togglePin").addEventListener("click",()=>{const input=$("#staffPin"),visible=input.type==="password";input.type=visible?"text":"password";$("#togglePin").setAttribute("aria-label",visible?"PINを隠す":"PINを表示");$("#togglePin").setAttribute("aria-pressed",String(visible));});
function updatePinSetupMode(){
  const setup=pinSetupNames.has($("#memberName").value);
  $("#pinConfirmGroup").classList.toggle("hidden",!setup);
  $("#staffPin2").required=setup;
  $("#staffPinLabel").textContent=setup?"新しいPIN（4〜6桁の数字）":"PIN";
  $("#staffPin").setAttribute("autocomplete",setup?"new-password":"current-password");
  $("#loginBtn").textContent=setup?"PINを設定してログイン":"ログイン";
  return setup;
}
function resetLoginInput(){
  $("#staffPin2").value="";
  const setup=updatePinSetupMode();
  if(setup){ msg($("#loginMsg"),"初めてのログインです。ご自身で使うPINを決めて、2回入力してください。",true); }
  $("#staffPin").value="";
  $("#staffPin").type="password";
  $("#togglePin").setAttribute("aria-label","PINを表示");
  $("#togglePin").setAttribute("aria-pressed","false");
  if(!pinSetupNames.has($("#memberName").value)) msg($("#loginMsg"),"");
}
$("#memberName").addEventListener("change",resetLoginInput);
$("#logoutBtn").addEventListener("click",()=>{if(!state.name)resetLoginInput();});
$("#adminExit").addEventListener("click",resetLoginInput);
$("#adminExit").addEventListener("click",()=>{sessionStorage.removeItem("kaigo_admin_pin");window.adminPortal.close();$("#adminDashboard").classList.add("hidden");$("#loginScene").classList.remove("hidden");document.body.classList.remove("is-admin","admin-page");document.body.classList.add("staff-page","is-login");$("#staffPin").value="";history.replaceState(null,"",location.pathname);msg($("#loginMsg"),"");});

function updateStaffSteps(){
 const has=state.requests.size>0;
 $('#staffStep2').className=has?'step done':'step active';$('#staffStep2 .step-dot').textContent=has?'✓':'2';
 $('#staffStep3').className=has?'step active':'step';$('#staffLine2').classList.toggle('full',has);
 $('#staffStep2').toggleAttribute('aria-current',!has);$('#staffStep3').toggleAttribute('aria-current',has);
}
$('#saveBtnDesktop').addEventListener('click',()=>$('#saveBtn').click());
const stepper=$('#staffStepper'),stepperMarker=document.createComment('Desktop stepper position');stepper.before(stepperMarker);
const mobileStepper=matchMedia('(max-width:900px)');
function positionStaffStepper(){if(mobileStepper.matches)$('#requestArea .staff-save-bar').prepend(stepper);else stepperMarker.after(stepper);}
mobileStepper.addEventListener('change',positionStaffStepper);positionStaffStepper();
