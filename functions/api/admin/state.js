import { requestPeriodBounds, requestPeriodDates, json, readJson, requireAdmin, ADMIN_SESSION_ERROR, getPublicSettings, validMonth, defaultMemberCodes } from "../../_lib.js";

async function handleRequest({ request, env }) {
  const body = await readJson(request);
  if (!(await requireAdmin(env, body))) return json({ ok: false, error: ADMIN_SESSION_ERROR }, 401);

  const settings = await getPublicSettings(env);
  const month = validMonth(body.month) ? body.month : settings.requestMonth;
  const [periodStart, periodEnd] = requestPeriodBounds(month);
  const members = await env.DB.prepare(
    "SELECT id, name, active, sort_order, created_at, updated_at, (pin_hash <> '') AS pin_set FROM members ORDER BY sort_order ASC, name ASC"
  ).all();
  const requests = await env.DB.prepare(
    `SELECT r.request_date, r.shift_code, m.name
       FROM requests r JOIN members m ON m.id = r.member_id
      WHERE r.request_date BETWEEN ? AND ?
      ORDER BY m.sort_order ASC, m.name ASC, r.request_date ASC`
  ).bind(periodStart, periodEnd).all();

  const codeRows=await env.DB.prepare("SELECT key,value FROM settings WHERE key LIKE 'member_codes:%' OR key LIKE 'member_cap_exempt:%'").all();
  const codeMap=new Map((codeRows.results||[]).map(row=>[row.key,row.value]));
  const memberList=(members.results||[]).map(m=>{let codes=defaultMemberCodes(m.name);try{const v=JSON.parse(codeMap.get(`member_codes:${m.id}`)||"null");if(Array.isArray(v))codes=v.filter(c=>["Y","U","F","S","K"].includes(c));}catch{}return {...m,allowedCodes:codes,capExempt:codeMap.get(`member_cap_exempt:${m.id}`)==="1"};});
  const historyRows = await env.DB.prepare(
    `SELECT id, actor, detail, created_at FROM audit_log
     WHERE action = 'staff_save' AND json_valid(detail)
       AND json_extract(detail, '$.month') = ?
     ORDER BY id DESC LIMIT 50`
  ).bind(month).all();
  const history = (historyRows.results || []).map(row => ({
    id: row.id, actor: row.actor, created_at: row.created_at, ...JSON.parse(row.detail)
  }));
  const savedMonths = await env.DB.prepare("SELECT DISTINCT substr(request_date, 1, 7) AS month FROM requests UNION SELECT json_extract(detail, '$.month') AS month FROM audit_log WHERE action = 'staff_save' AND json_valid(detail)").all();
  const months = [...new Set([settings.requestMonth, ...(savedMonths.results || []).map(row => row.month)])].filter(validMonth).sort().reverse();
  return json({ ok: true, settings, month, periodDates: requestPeriodDates(month), months, members: memberList, requests: requests.results || [], history });
}

export async function onRequestPost(context) {
  try {
    return await handleRequest(context);
  } catch (e) {
    console.error("functions/api/admin/state.js", e);
    return json({
      ok: false,
      error: "サーバーエラー",
      detail: e?.message || String(e)
    }, 500);
  }
}
