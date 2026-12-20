(()=>{
const $ = s => document.querySelector(s); let adminToken=""; let state=null; let selectedMemberId=null; let requestView=null, requestViewLoading=0;
async function api(path,payload){const res=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});const data=await res.json().catch(()=>({ok:false,error:"通信エラー"}));if(res.status===401&&adminToken&&path!=="/api/admin/login"){sessionExpired(data.error);}if(!res.ok||data.ok===false)throw new Error(data.detail?`${data.error||"サーバーエラー"}：${data.detail}`:(data.error||`HTTP ${res.status}`));return data}
function sessionExpired(text){
 if(!adminToken)return;
 $("#adminExit").click();
 const m=$("#loginMsg");if(m){m.textContent=text||"管理画面のログイン有効期限が切れました。もう一度ログインしてください。";m.className="message error";}
}
function msg(el,text,ok=false){el.textContent=text||"";el.className=`message ${text?(ok?"ok":"error"):""}`}
function monthLabel(m){if(!m)return"-";const [y,mo]=m.split("-");return Number(mo)===12?`${y}年12月1日〜${Number(y)+1}年1月11日`:`${y}年${Number(mo)}月`}
async function loadState(){state=await api("/api/admin/state",{adminToken});render();renderDashboard(state);}

function render(){
  const s=state.settings; $("#setAnnouncement").value=s.announcement||""; $("#aMonthStat").textContent=monthLabel(s.requestMonth);$("#aMemberStat").textContent=String(state.members.filter(m=>Number(m.active)===1).length);$("#aRequestStat").textContent=String(state.requests.length);
  $("#setMonth").value=s.requestMonth;$("#setDeadline").value=s.deadline||"";$("#setCapWeekday").value=String(Number(s.leaveCapWeekday)||0);$("#setCapWeekend").value=String(Number(s.leaveCapWeekend)||0);$("#setOpen").checked=Boolean(s.requestsOpen);syncRequestSwitch();syncJPDateFields();
  
  const chips=$("#memberChips");chips.innerHTML="";
  const activeCount=state.members.filter(m=>Number(m.active)===1).length;
  $("#memberCount").textContent=`${state.members.length}名（有効 ${activeCount}名）`;
  for(const m of state.members){
    const on=Number(m.active)===1,codes=m.allowedCodes||["Y","U","F",...(["及川","増田"].includes(m.name)?["S"]:[])];
    const b=document.createElement("button");b.type="button";b.className=`sm-item ${on?"":"off"}`;b.setAttribute("role","listitem");b.dataset.name=m.name;
    b.classList.toggle("selected",m.id===selectedMemberId);b.setAttribute("aria-pressed",String(m.id===selectedMemberId));
    const av=document.createElement("span");av.className="sm-avatar";av.textContent=Array.from(m.name.trim())[0]||"?";av.dataset.tone=String(m.id%6);
    const body=document.createElement("span");body.className="sm-item-body";
    const nm=document.createElement("span");nm.className="sm-item-name";nm.textContent=m.name;
    const meta=document.createElement("span");meta.className="sm-item-meta";
    const ord=document.createElement("span");ord.className="sm-order";ord.textContent=`#${m.sort_order}`;meta.append(ord);
    for(const c of ["Y","U","F","S","K"]){if(codes.includes(c)){const t=document.createElement("span");t.className="sm-tag";t.dataset.code=c;t.textContent=({Y:"休",U:"有",F:"日",S:"半",K:"研"})[c];meta.append(t);}}
    if(m.capExempt){const t=document.createElement("span");t.className="sm-tag sm-tag-exempt";t.textContent="上限外";t.title="休み上限の対象外";meta.append(t);}
    body.append(nm,meta);
    const st=document.createElement("span");st.className=`sm-status ${on?"on":"off"}`;st.textContent=on?(Number(m.pin_set)===1?"有効":"PIN未設定"):"無効";
    b.append(av,body,st);
    b.onclick=()=>{selectedMemberId=m.id;chips.querySelectorAll("button").forEach(chip=>{const active=chip===b;chip.classList.toggle("selected",active);chip.setAttribute("aria-pressed",String(active))});$("#memberEditName").value=m.name;$("#memberPinState").textContent=Number(m.pin_set)===1?"PIN設定済み":"PIN未設定：本人が初回ログイン時に設定します。";$("#memberEditPin").value="";$("#memberEditResetPin").checked=false;$("#memberEditOrder").value=m.sort_order;$("#memberEditActive").checked=on;$("#memberEditCapExempt").checked=Boolean(m.capExempt);document.querySelectorAll(".member-code").forEach(cb=>cb.checked=codes.includes(cb.value));msg($("#memberMsg"),"");syncMemberDanger();if(matchMedia("(max-width:900px)").matches)$(".sm-editor").scrollIntoView({behavior:"smooth",block:"start"});};
    chips.appendChild(b);
  }
  filterMembers();
  syncMemberDanger();
  renderMatrix();
}
function weekendClass(ds){const [y,m,d]=ds.split("-").map(Number),day=new Date(y,m-1,d).getDay();return day===6?"weekend-sat":day===0?"weekend-sun":"";}
function currentRequestView(){return requestView||{month:state.settings.requestMonth,periodDates:state.settings.requestDates,requests:state.requests,members:state.members};}
function renderMatrix(){
  const view=currentRequestView(),table=$("#requestMatrix"),month=view.month,[y,m]=month.split("-").map(Number),dates=view.periodDates||[],jp=["日","月","火","水","木","金","土"];
  const map=new Map(view.requests.map(r=>[`${r.name}|${r.request_date}`,r.shift_code]));let html='<thead><tr><th>名前</th>';
  for(const ds of dates){const [year,mon,d]=ds.split("-").map(Number),dow=new Date(year,mon-1,d).getDay();html+=`<th class="${weekendClass(ds)}">${m===12?mon+"/":""}${d}（${jp[dow]}）</th>`}html+='</tr></thead><tbody>';
  for(const mem of view.members.filter(x=>Number(x.active)===1)){html+=`<tr><td>${escapeHtml(mem.name)}</td>`;for(const ds of dates){const code=map.get(`${mem.name}|${ds}`)||"";html+=`<td class="${weekendClass(ds)} ${code?`cell-${code}`:""}">${escapeHtml(({S:"半",K:"研",F:"日",Y:"休",U:"有"})[code]||code)}</td>`}html+='</tr>'}html+='</tbody>';
  // Daily leave count against the cap (休み・有休・研修; 休み上限の対象外 staff not counted).
  const s=state.settings||{},wd=Number(s.leaveCapWeekday)||0,we=Number(s.leaveCapWeekend)||0;
  if(wd>0||we>0){const activeNames=new Set(view.members.filter(x=>Number(x.active)===1&&!x.capExempt).map(x=>x.name));
   html+='<tfoot><tr class="cap-row"><td>休み/上限</td>';
   for(const ds of dates){const [yy,mm,dd]=ds.split("-").map(Number),w=new Date(yy,mm-1,dd).getDay(),weekend=w===0||w===6,cap=weekend?we:wd;
    const n=view.requests.filter(r=>r.request_date===ds&&["Y","U","K"].includes(r.shift_code)&&activeNames.has(r.name)).length;
    html+=cap>0?`<td class="${weekendClass(ds)} ${n>cap?"cap-over":n===cap?"cap-full":""}" title="休み・有休・研修 ${n}人 / 上限 ${cap}人">${n}/${cap}</td>`:`<td class="${weekendClass(ds)}">${n}</td>`;}
   html+='</tr></tfoot>';}
  table.innerHTML=html;
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function saveSettings(){try{const allowedCodes=["Y","U","F","S","K"];await api("/api/admin/settings",{adminToken,requestMonth:$("#setMonth").value,deadline:$("#setDeadline").value,maxYRequests:Number(state.settings.maxYRequests||0),requestsOpen:$("#setOpen").checked,allowedCodes,leaveCapWeekday:Number($("#setCapWeekday").value||0),leaveCapWeekend:Number($("#setCapWeekend").value||0)});msg($("#settingsMsg"),"保存しました。",true);const draft=$("#setAnnouncement").value;await loadState();$("#setAnnouncement").value=draft;}catch(e){msg($("#settingsMsg"),e.message)}}
async function saveMember(){try{const r=await api("/api/admin/member",{adminToken,id:selectedMemberId,allowedCodes:[...document.querySelectorAll(".member-code:checked")].map(cb=>cb.value),name:$("#memberEditName").value,pin:$("#memberEditPin").value,resetPin:$("#memberEditResetPin").checked&&!$("#memberEditPin").value,capExempt:$("#memberEditCapExempt").checked,sortOrder:Number($("#memberEditOrder").value||100),active:$("#memberEditActive").checked});if(r.id)selectedMemberId=r.id;msg($("#memberMsg"),"保存しました。",true);await loadState()}catch(e){msg($("#memberMsg"),e.message)}}
async function exportCsv(){try{const res=await fetch("/api/admin/export",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({adminToken,month:currentRequestView().month})});if(!res.ok){const t=await res.text();if(res.status===401)sessionExpired(t);throw new Error(t);}const blob=await res.blob(),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`request_template_${currentRequestView().month.replace('-','_')}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){if(adminToken)alert(e.message)}}
$("#saveSettingsBtn").addEventListener("click",saveSettings);$("#memberSaveBtn").addEventListener("click",saveMember);$("#exportBtn").addEventListener("click",exportCsv);


let dashboardMonth="",dashboardData=null,dashboardRequest=0,currentView="dashboard",dashboardLoading=false;
const views={dashboard:"ダッシュボード",history:"申請履歴",settings:"受付設定",members:"スタッフ管理",requests:"申請一覧"};
function showView(view){
 if(!views[view])view="dashboard";
 if(view==="requests"&&currentView!=="requests")loadRequestPeriod();
 if(["dashboard","history"].includes(view)&&!["dashboard","history"].includes(currentView)&&adminToken&&dashboardData&&!dashboardLoading)loadDashboard(dashboardMonth,true);
 currentView=view;$("#adminDashboard").classList.toggle("overview-view",["dashboard","history"].includes(view));
 document.querySelectorAll(".admin-panel").forEach(el=>el.classList.toggle("hidden",el.id!==`panel-${view}`));
 document.querySelectorAll("#adminNav button").forEach(b=>{const active=b.dataset.view===view||(view==="history"&&b.dataset.view==="dashboard");b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
 $("#adminPageTitle").textContent=views[view];
 $("#adminPageDescription").textContent=({dashboard:"勤務希望の受付状況と集計を確認できます。",history:"誰が・いつ・どの日付を変更したか確認できます。"})[view]||"受付設定・スタッフ管理・申請一覧";
}
document.querySelectorAll("#adminNav button").forEach(b=>b.addEventListener("click",()=>{history.replaceState(null,"",`#${b.dataset.view}`);showView(b.dataset.view);}));
showView(location.hash.slice(1));

function shortPeriodLabel(m){const [y,mo]=m.split("-").map(Number);return mo===12?`${y}/12/1〜${y+1}/1/11`:`${y}年${mo}月`;}
function fillRequestPeriods(selected){
 const select=$("#requestPeriod");if(!select||!state)return;
 const current=state.settings.requestMonth,months=[...new Set([current,...(state.months||[]).filter(m=>m<=current),selected].filter(Boolean))].sort().reverse();
 select.replaceChildren();
 for(const month of months){const o=document.createElement("option");o.value=month;o.textContent=shortPeriodLabel(month)+(month===state.settings.requestMonth?"（受付対象）":"");select.append(o);}
 select.value=selected||state.settings.requestMonth;
}
async function loadRequestPeriod(month){
 if(!adminToken||!state)return;
 month=month||requestView?.month||state.settings.requestMonth;
 const ticket=++requestViewLoading,select=$("#requestPeriod");
 fillRequestPeriods(month);select.disabled=true;$("#exportBtn").disabled=true;$("#panel-requests").setAttribute("aria-busy","true");
 msg($("#refreshMsg"),"");
 try{
  const data=await api("/api/admin/state",{adminToken,month});
  if(ticket!==requestViewLoading)return;
  state.months=data.months;state.settings=data.settings;state.members=data.members;
  requestView={month:data.month,periodDates:data.periodDates,requests:data.requests,members:data.members};
  fillRequestPeriods(data.month);renderMatrix();
  msg($("#refreshMsg"),"");
 }catch(e){if(ticket===requestViewLoading)msg($("#refreshMsg"),`読み込めませんでした：${e.message}`);}
 finally{if(ticket===requestViewLoading){select.disabled=false;$("#exportBtn").disabled=false;$("#panel-requests").removeAttribute("aria-busy");}}
}
$("#requestPeriod").addEventListener("change",e=>loadRequestPeriod(e.target.value));

function selectedMember(){return state?.members.find(m=>m.id===selectedMemberId)||null;}
function syncMemberDanger(){
 const m=selectedMember(),zone=$("#memberDangerZone");if(zone)zone.classList.toggle("hidden",!m);
 const label=$("#memberEditing");if(label){label.textContent=m?m.name:"新規スタッフを追加";label.classList.toggle("is-new",!m);}
 const sub=$("#memberEditingSub");if(sub)sub.textContent=m?`表示順 #${m.sort_order} ・ ${Number(m.active)===1?"ログイン可":"無効（ログイン不可）"}`:"名前とPINを入力して保存してください。";
 const av=$("#memberAvatar");if(av){av.textContent=m?(Array.from(m.name.trim())[0]||"?"):"＋";av.classList.toggle("is-new",!m);av.dataset.tone=m?String(m.id%6):"";}
 syncActiveLabel();
}
function syncActiveLabel(){const l=$("#memberActiveLabel");if(l)l.textContent=$("#memberEditActive").checked?"有効":"無効";}
$("#memberEditActive").addEventListener("change",syncActiveLabel);
function filterMembers(){const q=($("#memberSearch")?.value||"").trim().replace(/\s+/g,"").toLowerCase();let shown=0;document.querySelectorAll("#memberChips .sm-item").forEach(el=>{const hit=!q||el.dataset.name.replace(/\s+/g,"").toLowerCase().includes(q);el.hidden=!hit;if(hit)shown++;});const empty=$("#memberEmpty");if(empty)empty.remove();if(!shown){const d=document.createElement("div");d.id="memberEmpty";d.className="sm-empty";d.textContent="該当するスタッフはいません。";$("#memberChips").append(d);}}
$("#memberSearch").addEventListener("input",filterMembers);
$("#memberNewBtn").addEventListener("click",()=>{
 selectedMemberId=null;
 document.querySelectorAll("#memberChips button").forEach(chip=>{chip.classList.remove("selected");chip.setAttribute("aria-pressed","false");});
 $("#memberEditName").value="";$("#memberEditPin").value="";$("#memberEditResetPin").checked=false;$("#memberEditCapExempt").checked=false;$("#memberPinState").textContent="";$("#memberEditOrder").value=100;$("#memberEditActive").checked=true;
 document.querySelectorAll(".member-code").forEach(cb=>cb.checked=!["S","K"].includes(cb.value));
 msg($("#memberMsg"),"");syncMemberDanger();$("#memberEditName").focus();
});
$("#memberDeleteBtn").addEventListener("click",()=>{
 const m=selectedMember();if(!m)return;
 $("#memberDeleteName").textContent=m.name;$("#memberDeleteConfirm").value="";$("#memberDeleteOk").disabled=true;msg($("#memberDeleteMsg"),"");
 $("#memberDeleteDialog").showModal();$("#memberDeleteConfirm").focus();
});
$("#memberDeleteConfirm").addEventListener("input",()=>{const m=selectedMember();$("#memberDeleteOk").disabled=!m||$("#memberDeleteConfirm").value.trim()!==m.name;});
$("#memberDeleteCancel").addEventListener("click",()=>$("#memberDeleteDialog").close());
$("#memberEditResetPin").addEventListener("change",e=>{if(!e.target.checked)return;e.target.checked=false;$("#pinResetName").textContent=$("#memberEditName").value||"このスタッフ";$("#pinResetDialog").showModal();});
$("#pinResetYes").addEventListener("click",()=>{$("#memberEditResetPin").checked=true;$("#pinResetDialog").close();});
$("#pinResetNo").addEventListener("click",()=>$("#pinResetDialog").close());
$("#memberDeleteOk").addEventListener("click",async()=>{
 const m=selectedMember(),btn=$("#memberDeleteOk");if(!m||btn.disabled)return;
 btn.disabled=true;btn.textContent="削除中…";
 try{
  const res=await api("/api/admin/member-delete",{adminToken,id:m.id,confirmName:$("#memberDeleteConfirm").value.trim()});
  $("#memberDeleteDialog").close();
  selectedMemberId=null;requestView=null;
  $("#memberEditName").value="";$("#memberEditPin").value="";$("#memberEditResetPin").checked=false;$("#memberPinState").textContent="";$("#memberEditOrder").value=100;$("#memberEditActive").checked=true;
  await loadState();
  msg($("#memberMsg"),`${res.name} を削除しました（希望 ${res.deletedRequests}件も削除）。`,true);
 }catch(e){msg($("#memberDeleteMsg"),e.message);}
 finally{btn.textContent="削除する";}
});

$("#saveAnnouncementBtn").addEventListener("click",async()=>{
 const b=$("#saveAnnouncementBtn");b.disabled=true;
 try{await api("/api/admin/settings",{adminToken,scope:"announcement",announcement:$("#setAnnouncement").value});msg($("#announcementMsg"),"お知らせを保存しました。",true);}catch(e){msg($("#announcementMsg"),e.message);}finally{b.disabled=false;}
});

function syncRequestSwitch(){ $("#requestSwitchStatus").textContent=$("#setOpen").checked?"受付中":"受付停止中"; }
$("#setOpen").addEventListener("change",syncRequestSwitch);

const ADMIN_SESSION_KEY="kaigo_admin_session";
async function startAdmin(){await loadState();$("#adminArea").classList.remove("hidden");$("#adminNav").classList.remove("hidden");showView("dashboard");}
window.adminPortal={async open(pin){adminToken="";try{const session=await api("/api/admin/login",{adminPin:pin});adminToken=session.token;sessionStorage.setItem(ADMIN_SESSION_KEY,JSON.stringify({token:session.token,expiresAt:session.expiresAt}));await startAdmin();}catch(e){adminToken="";state=null;sessionStorage.removeItem(ADMIN_SESSION_KEY);throw e;}},
async resume(){let saved=null;try{saved=JSON.parse(sessionStorage.getItem(ADMIN_SESSION_KEY)||"null");}catch{}
 if(!saved?.token||!(Number(saved.expiresAt)>Date.now())){sessionStorage.removeItem(ADMIN_SESSION_KEY);return false;}
 adminToken=saved.token;try{await startAdmin();return true;}catch(e){adminToken="";state=null;sessionStorage.removeItem(ADMIN_SESSION_KEY);return false;}},
close(){sessionStorage.removeItem(ADMIN_SESSION_KEY);dashboardRequest++;dashboardLoading=false;document.querySelectorAll(".dashboard-panel").forEach(p=>p.removeAttribute("aria-busy"));dashboardData=null;dashboardMonth="";$("#dashboardActivity").replaceChildren();$("#historyActivity").replaceChildren();adminToken="";state=null;selectedMemberId=null;requestView=null;requestViewLoading++;$("#adminArea").classList.add("hidden");$("#adminNav").classList.add("hidden");$("#memberEditPin").value="";$("#memberEditResetPin").checked=false;$("#memberPinState").textContent="";}};

// Dashboard rendering. Aggregate data comes from the authenticated state endpoint.

const dashboardLabels={Y:"休み",U:"有休",F:"日勤",S:"半日",K:"研修"};
const dashboardColors={Y:"#ef9292",U:"#74c995",F:"#8dbdea",S:"#bd94e4",K:"#a99ee6"};
const kpiIcons={staff:'<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3"/>',done:'<path d="m5 12 4 4L19 6"/>',pending:'<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/>',total:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6m-6 4h6m-6 3h4"/>'};
function dashboardDate(ds){
  const date=new Date(`${ds}T00:00:00+09:00`);
  return Number.isNaN(date.getTime())?String(ds):new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'long',day:'numeric',weekday:'short'}).format(date);
}
function historyTime(raw){
  const date=new Date(String(raw).replace(' ','T')+'Z');
  return Number.isNaN(date.getTime())?String(raw):new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date);
}
function renderDashboard(data){
  dashboardData=data;dashboardMonth=data.month;
  const summary=window.kaigoDashboardData.summarize(data.members,data.requests);
  const rate=summary.registered?`${(summary.submitted/summary.registered*100).toFixed(1)}%`:"0.0%";
  const cards=[['登録スタッフ',summary.registered,'人','staff','#e9f3fd','#3079b3',''],['申請済み',summary.submitted,'人','done','#e9f7eb','#3b9b59',rate],['未申請',summary.unsubmitted,'人','pending','#fff2e2','#d78b29',''],['総申請数',summary.total,'件','total','#f2eafb','#9a6bbe','']];
  $('#dashboardKpis').innerHTML=cards.map(([label,n,unit,icon,bg,color,note])=>`<div class="dashboard-kpi" style="--kpi-bg:${bg};--kpi-color:${color}"><div><span class="kpi-label"><span class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${kpiIcons[icon]}</svg></span>${label}</span><strong>${n}</strong><small>${unit}</small><span class="kpi-rate">${note}</span></div></div>`).join('');
  const months=new Set(data.months||[]);months.add(data.month);months.add(data.settings.requestMonth);
  const [year,month]=data.settings.requestMonth.split('-').map(Number);
  for(let i=-12;i<=3;i++){const d=new Date(Date.UTC(year,month-1+i,1));months.add(d.toISOString().slice(0,7));}
  document.querySelectorAll('.dashboard-month').forEach(select=>{select.replaceChildren();for(const month of [...months].sort().reverse()){const o=document.createElement('option');o.value=month;o.textContent=`${month.slice(0,4)}年${Number(month.slice(5))}月`;select.append(o);}select.value=data.month;});
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo'}).format(new Date());
  const current=data.month===data.settings.requestMonth,expired=Boolean(data.settings.deadline&&today>data.settings.deadline),open=current&&data.settings.requestsOpen&&!expired;
  const status=!current?'受付対象月外':expired?'締切済み':open?'受付中':'受付停止中';
  const statusBox=$('#dashboardStatus');statusBox.classList.toggle('closed',!open);
  statusBox.textContent=status;statusBox.setAttribute('aria-label',`受付状況：${status}`);
  $('#dashboardDeadline').textContent=window.kaigoDashboardData.deadlineLabel(data.settings.deadline,current);
  $('#dashboardPeriod').textContent=`表示期間：${monthLabel(data.month)} ・ 集計は有効なスタッフのみ（申請済み＝1件以上の保存済み希望）`;
  $('#dashboardTopDates').innerHTML=summary.topDates.length?summary.topDates.map((d,i)=>`<li><span class="rank">${i+1}</span><span>${escapeHtml(dashboardDate(d.date))}</span><span class="rank-count">${d.count}人</span></li>`).join(''):'<li class="dashboard-empty">休み・有休の申請はまだありません。</li>';
  const staffRanking=window.kaigoDashboardData.topLeaveStaff(data.members,data.requests).slice(0,7);
  $('#dashboardTopStaff').innerHTML=staffRanking.length?staffRanking.map((s,i)=>`<li><span class="rank">${i+1}</span><span class="staff-ranking-person"><span class="history-avatar" aria-hidden="true">${escapeHtml(Array.from(s.name)[0]||'')}</span><b>${escapeHtml(s.name)}</b></span><span class="rank-count">${s.count}日</span></li>`).join(''):'<li class="dashboard-empty">休み・有休の申請はまだありません。</li>';
  const bars=Object.entries(summary.byCode);if(summary.other)bars.push(['other',summary.other]);
  const max=Math.max(1,...bars.map(([,n])=>n));
  $('#dashboardBars').innerHTML=bars.map(([code,n])=>`<div class="dashboard-bar-row"><span>${dashboardLabels[code]||'その他'}</span><div class="dashboard-bar-track" role="img" aria-label="${dashboardLabels[code]||'その他'} ${n}件"><div class="dashboard-bar-fill" style="width:${n/max*100}%;--bar-color:${dashboardColors[code]||'#a8a59e'}"></div></div><strong>${n}件</strong></div>`).join('');
  const filter=$('#historyStaff'),previous=filter.value,names=new Set(data.members.map(m=>m.name));for(const h of data.history||[])names.add(h.actor);
  filter.replaceChildren(new Option('すべてのスタッフ',''));for(const name of names)filter.append(new Option(name,name));filter.value=names.has(previous)?previous:'';
  renderActivities();
  const updated=`最終更新：${new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date())} JST ・ 表示中は30秒ごとに更新`;
  $('#dashboardUpdated').textContent=updated;$('#historyUpdated').textContent=updated;
}
function activityMarkup(h){
  const changes=Array.isArray(h.changes)?h.changes:[],labels=dashboardLabels;
  const added=changes.filter(c=>!c.before&&c.after).length,removed=changes.filter(c=>c.before&&!c.after).length,changed=changes.filter(c=>c.before&&c.after).length;
  const summary=changes.length?`追加 ${added}件 ・ 変更 ${changed}件 ・ 取消 ${removed}件`:`${Number(h.count)||0}件の希望を保存（過去の履歴には日付別の変更詳細がありません）`;
  const details=changes.length?`<details class="activity-detail"><summary>変更内容を見る（${changes.length}件）</summary><ul class="activity-changes">${changes.map(c=>`<li class="${!c.before?'added':!c.after?'removed':'changed'}">${escapeHtml(dashboardDate(c.date))}：${escapeHtml(labels[c.before]||c.before||'未選択')} → ${escapeHtml(labels[c.after]||c.after||'取消')}</li>`).join('')}</ul></details>`:'';
  const sentence=changes.length?changes.map(c=>{
    const code=c.after||c.before,kind=Object.hasOwn(dashboardLabels,code)?code:'other';
    return `<span class="activity-action"><span class="history-pill pill-${kind}">${escapeHtml(labels[code]||code||'その他')}</span> ${escapeHtml(dashboardDate(c.date))}${!c.after?' を取り消しました':c.before?' に変更しました':' を保存しました'}</span>`;
  }).join('、'):'が勤務希望を保存しました';
  return `<article class="activity-entry" data-history-id="${Number(h.id)}"><span class="history-avatar" aria-hidden="true">${escapeHtml(Array.from(String(h.actor||''))[0]||'')}</span><div class="history-content"><div class="activity-description"><b>${escapeHtml(h.actor)}</b> ${sentence}</div><div class="history-meta"><time>${escapeHtml(historyTime(h.created_at))} JST</time><p class="activity-summary">${summary}</p></div>${details}</div></article>`;

}
function renderActivities(){
  const expanded=new Set([...document.querySelectorAll(".activity-entry details[open]")].map(d=>d.closest(".activity-entry").dataset.historyId));
  const history=dashboardData?.history||[],actor=$('#historyStaff').value;
  const empty='<p class="dashboard-empty">この月の申請履歴はまだありません。</p>';
  $('#dashboardActivity').innerHTML=history.length?history.slice(0,5).map(activityMarkup).join(''):empty;
  const filtered=actor?history.filter(h=>h.actor===actor):history;
  $('#historyActivity').innerHTML=filtered.length?filtered.map(activityMarkup).join(''):'<p class="dashboard-empty">該当する申請履歴はありません。</p>';
  document.querySelectorAll('.activity-entry').forEach(entry=>{if(expanded.has(entry.dataset.historyId)&&entry.querySelector('details'))entry.querySelector('details').open=true;});
}
async function loadDashboard(month=dashboardMonth,quiet=false){
  if(!adminToken)return false;
  const token=++dashboardRequest,pin=adminToken;dashboardLoading=true;
  if(!quiet)document.querySelectorAll('.dashboard-panel').forEach(p=>p.setAttribute('aria-busy','true'));
  try{
    const data=await api('/api/admin/state',{adminToken:pin,month});
    if(token!==dashboardRequest||pin!==adminToken)return false;
    renderDashboard(data);msg($('#dashboardMsg'),'');msg($('#historyMsg'),'');return true;
  }catch(e){if(token===dashboardRequest&&pin===adminToken){msg($('#dashboardMsg'),`更新できませんでした：${e.message}`);msg($('#historyMsg'),`更新できませんでした：${e.message}`);document.querySelectorAll('.dashboard-month').forEach(s=>s.value=dashboardData?.month||'');}return false;}
  finally{if(token===dashboardRequest){dashboardLoading=false;document.querySelectorAll('.dashboard-panel').forEach(p=>p.removeAttribute('aria-busy'));}}
}
document.querySelectorAll('.dashboard-month').forEach(s=>s.addEventListener('change',()=>loadDashboard(s.value)));
document.querySelectorAll('.dashboard-refresh').forEach(b=>b.addEventListener('click',()=>{if(!dashboardLoading)loadDashboard();}));
$('#historyStaff').addEventListener('change',renderActivities);
$('.dashboard-history-link').addEventListener('click',()=>{history.replaceState(null,'','#history');showView('history');});
$('#historyCollapseBtn').addEventListener('click',()=>{history.replaceState(null,'','#dashboard');showView('dashboard');$('.dashboard-history-link').focus({preventScroll:true});});
setInterval(()=>{if(adminToken&&!dashboardLoading&&!document.hidden&&!document.activeElement?.matches('.dashboard-month,#historyStaff')&&['dashboard','history'].includes(currentView))loadDashboard(dashboardMonth,true);},30000);

})();

