/* Dashboard aggregation drafted with Local AI and reviewed for active-staff scope. */
(function(root){
  function summarize(members, requests){
    const active = new Set(members.filter(m=>Number(m.active)===1).map(m=>m.name));
    const byCode={Y:0,U:0,F:0,S:0,K:0}, submitted=new Set(), dates=new Map();
    let total=0, other=0;
    for(const r of requests){
      if(!active.has(r.name))continue;
      total++;submitted.add(r.name);
      if(Object.hasOwn(byCode,r.shift_code))byCode[r.shift_code]++;else other++;
      if(r.shift_code==='Y'||r.shift_code==='U'){
        if(!dates.has(r.request_date))dates.set(r.request_date,new Set());
        dates.get(r.request_date).add(r.name);
      }
    }
    return {registered:active.size,submitted:submitted.size,unsubmitted:active.size-submitted.size,total,byCode,other,
      topDates:[...dates].map(([date,names])=>({date,count:names.size})).sort((a,b)=>b.count-a.count||a.date.localeCompare(b.date)).slice(0,5)};
  }
  // Date-only formatting avoids UTC shifts; no reception start is inferred.
  function deadlineLabel(deadline,current=true){
    if(!current)return '締切日：対象月外';
    const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(deadline||'');
    if(!match)return '締切日：未設定';
    const [,year,month,day]=match;
    return `締切日：${year}年${Number(month)}月${Number(day)}日 23:59 JST`;
  }
  function topLeaveStaff(members,requests){
 const active=new Set(members.filter(m=>Number(m.active)===1).map(m=>m.name)),dates=new Map();
 for(const r of requests){if(!active.has(r.name)||!['Y','U'].includes(r.shift_code))continue;if(!dates.has(r.name))dates.set(r.name,new Set());dates.get(r.name).add(r.request_date);}
 return [...dates].map(([name,days])=>({name,count:days.size})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'ja'));
}
root.kaigoDashboardData={summarize,deadlineLabel,topLeaveStaff};
})(typeof window==='undefined'?globalThis:window);
