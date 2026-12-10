import { requestPeriodBounds,
  json, readJson, authenticateStaff, STAFF_SESSION_ERROR, validMonth, dateBelongsToMonth,
  getPublicSettings, isRequestWindowOpen, getMemberCodes,
  leaveCapFor, countedLeaveByDate, isCapExempt, COUNTED_LEAVE_SQL
} from "../../_lib.js";

async function handleRequest({ request, env }) {
  const body = await readJson(request);
  const { member, viaToken } = await authenticateStaff(env, body);
  if (!member) return json({ ok: false, error: viaToken ? STAFF_SESSION_ERROR : "名前またはPINが違います。", sessionExpired: viaToken }, 401);

  const settings = await getPublicSettings(env);
  const month = String(body.month || "");
  if (!validMonth(month) || month !== settings.requestMonth) {
    return json({ ok: false, error: "現在受付中の月ではありません。" }, 400);
  }
  if (!isRequestWindowOpen(settings, month)) {
    return json({ ok: false, error: "現在、希望受付は終了しています。" }, 403);
  }

  const [periodStart, periodEnd] = requestPeriodBounds(month);
  const allowed = new Set(await getMemberCodes(env,member));
  const oldRows=await env.DB.prepare("SELECT request_date,shift_code FROM requests WHERE member_id = ? AND request_date BETWEEN ? AND ?").bind(member.id,periodStart, periodEnd).all();
  const old=new Map((oldRows.results||[]).map(r=>[r.request_date,r.shift_code]));
  const reqs = Array.isArray(body.requests) ? body.requests : [];

  if (reqs.some(item => {const c=String(item?.code||"").toUpperCase();return !allowed.has(c)&&old.get(item?.date)!==c;})) {
    return json({ ok: false, error: "許可されていない希望種別です。画面を再読み込みしてください。" }, 403);
  }

  const cleaned = [];
  const seenDates = new Set();

  for (const item of reqs) {
    const d = String(item?.date || "");
    const code = String(item?.code || "").toUpperCase();
    if (!dateBelongsToMonth(d, month) || (!allowed.has(code)&&old.get(d)!==code) || seenDates.has(d)) continue;
    seenDates.add(d);
    cleaned.push({ date: d, code });
  }

  if (settings.maxYRequests > 0) {
    const yCount = cleaned.filter(x => x.code === "Y").length;
    if (yCount > settings.maxYRequests) {
      return json({ ok: false, error: `希望休Yは最大${settings.maxYRequests}日までです。` }, 400);
    }
  }

  // Daily leave cap (休み/有休/研修). Only new days are checked; days already saved as Y/U/K stay as they are.
  const capExempt = await isCapExempt(env, member.id);
  const capFor = d => capExempt ? 0 : leaveCapFor(settings, d);
  const capped = cleaned.filter(x => ["Y","U","K"].includes(x.code) && !["Y","U","K"].includes(old.get(x.date)) && capFor(x.date) > 0);
  if (capped.length) {
    const others = await countedLeaveByDate(env, periodStart, periodEnd, member.id);
    const full = capped.filter(x => (others[x.date] || 0) >= capFor(x.date));
    if (full.length) {
      const label = full.map(x => `${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))}`).join("、");
      return json({ ok: false, error: `${label} は休み希望が上限に達しています。別の日を選んでください。`, fullDates: full.map(x => x.date) }, 409);
    }
  }
  const cappedDates = new Map(capped.map(x => [x.date, capFor(x.date)]));

  const statements = [
    env.DB.prepare("DELETE FROM requests WHERE member_id = ? AND request_date BETWEEN ? AND ?").bind(member.id, periodStart, periodEnd)
  ];
  const guarded = [];
  for (const item of cleaned) {
    const cap = cappedDates.get(item.date);
    if (cap) {
      // Same check inside the write, so two people saving at the same moment cannot both pass.
      guarded.push({ index: statements.length, date: item.date });
      statements.push(
        env.DB.prepare(`INSERT INTO requests(member_id, request_date, shift_code, updated_at) SELECT ?, ?, ?, CURRENT_TIMESTAMP WHERE (SELECT COUNT(DISTINCT r.member_id) ${COUNTED_LEAVE_SQL} AND r.request_date = ? AND r.member_id <> ?) < ?`)
          .bind(member.id, item.date, item.code, item.date, member.id, cap)
      );
      continue;
    }
    statements.push(
      env.DB.prepare("INSERT INTO requests(member_id, request_date, shift_code, updated_at) VALUES(?, ?, ?, CURRENT_TIMESTAMP)")
        .bind(member.id, item.date, item.code)
    );
  }
  const next = new Map(cleaned.map(item => [item.date, item.code]));
  const changes = [...new Set([...old.keys(), ...next.keys()])].sort()
    .filter(date => old.get(date) !== next.get(date))
    .map(date => ({ date, before: old.get(date) || null, after: next.get(date) || null }));
  // Keep the request changes and their history in the same transaction.
  if (changes.length) {
    statements.push(env.DB.prepare("INSERT INTO audit_log(actor, action, detail) VALUES(?, ?, ?)")
      .bind(member.name, "staff_save", JSON.stringify({ version: 2, memberId: member.id, month, count: cleaned.length, changes })));
  }
  const results = await env.DB.batch(statements);
  const skipped = guarded.filter(g => !(results[g.index]?.meta?.changes > 0)).map(g => g.date);
  if (skipped.length) {
    const label = skipped.map(d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`).join("、");
    return json({ ok: false, error: `他の方が同時に保存したため、${label} は上限に達し保存できませんでした。その他の日は保存済みです。`, fullDates: skipped, partial: true }, 409);
  }
  return json({ ok: true, saved: cleaned.length });
}

export async function onRequestPost(context) {
  try {
    return await handleRequest(context);
  } catch (e) {
    console.error("functions/api/staff/save.js", e);
    return json({
      ok: false,
      error: "サーバーエラー",
      detail: e?.message || String(e)
    }, 500);
  }
}
