import { requestPeriodBounds, json, readJson, authenticateStaff, createStaffToken, STAFF_SESSION_ERROR, validMonth, getPublicSettings, getMemberCodes, countedLeaveByDate, isCapExempt } from "../../_lib.js";

async function handleRequest({ request, env }) {
  const body = await readJson(request);
  const { member, viaToken } = await authenticateStaff(env, body);
  if (!member) return json({ ok: false, error: viaToken ? STAFF_SESSION_ERROR : "名前またはPINが違います。", sessionExpired: viaToken }, 401);
  const session = viaToken ? {} : await createStaffToken(env, member);

  const settings = await getPublicSettings(env);
  const month = validMonth(body.month) ? body.month : settings.requestMonth;
  const [periodStart, periodEnd] = requestPeriodBounds(month);
  const rows = await env.DB.prepare(
    "SELECT request_date, shift_code FROM requests WHERE member_id = ? AND request_date BETWEEN ? AND ? ORDER BY request_date"
  ).bind(member.id, periodStart, periodEnd).all();

  const counts = await env.DB.prepare(
    "SELECT r.request_date, COUNT(DISTINCT r.member_id) AS count FROM requests r JOIN members m ON m.id = r.member_id WHERE m.active = 1 AND r.request_date BETWEEN ? AND ? AND r.shift_code IN ('Y','U','K') GROUP BY r.request_date"
  ).bind(periodStart, periodEnd).all();
  const leaveCounts = Object.fromEntries((counts.results || []).map(r => [r.request_date, Number(r.count)]));
  const leaveOthers = await countedLeaveByDate(env, periodStart, periodEnd, member.id);
  const capExempt = await isCapExempt(env, member.id);
  return json({ ...session, allowedCodes:await getMemberCodes(env,member), leaveCounts, leaveOthers, capExempt, ok: true, member: member.name, month, settings, requests: rows.results || [] });
}

export async function onRequestPost(context) {
  try {
    return await handleRequest(context);
  } catch (e) {
    console.error("functions/api/staff/load.js", e);
    return json({
      ok: false,
      error: "サーバーエラー",
      detail: e?.message || String(e)
    }, 500);
  }
}
