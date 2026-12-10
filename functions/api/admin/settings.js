import { json, readJson, requireAdmin, ADMIN_SESSION_ERROR, setSetting, validMonth, audit } from "../../_lib.js";

export async function onRequestPost({ request, env }) {
  const body = await readJson(request);
  if (!(await requireAdmin(env, body))) return json({ ok: false, error: ADMIN_SESSION_ERROR }, 401);
  if (body.scope === "request-window") {
    if (typeof body.requestsOpen !== "boolean") return json({ ok: false, error: "受付状態が正しくありません。" }, 400);
    await setSetting(env, "requests_open", body.requestsOpen ? "1" : "0");
    await audit(env, "ADMIN", "request_window_update", JSON.stringify({ requestsOpen: body.requestsOpen }));
    return json({ ok: true });
  }

  const announcement = body.announcement;
  if (announcement !== undefined && (typeof announcement !== "string" || announcement.length > 2000)) return json({ok:false,error:"お知らせは2000文字以内で入力してください。"},400);
  if(body.scope === "announcement"){
    if(announcement === undefined)return json({ok:false,error:"お知らせを入力してください。"},400);
    await setSetting(env,"announcement",announcement);await audit(env,"ADMIN","announcement_update");return json({ok:true});
  }
  const month = String(body.requestMonth || "");
  const deadline = String(body.deadline || "");
  const maxY = Number(body.maxYRequests ?? 0);
  const allowedCodes = ["Y","U","F","S","K"];
  const validCodes = allowedCodes.filter(x => ["Y","U","F","S","K"].includes(x));

  if (!validMonth(month)) return json({ ok: false, error: "対象月が正しくありません。" }, 400);
  if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return json({ ok: false, error: "締切日が正しくありません。" }, 400);
  if (!Number.isFinite(maxY) || maxY < 0 || maxY > 31) return json({ ok: false, error: "Y上限は0〜31で入力してください。" }, 400);
  if (!validCodes.length) return json({ ok: false, error: "受付コードを1つ以上選択してください。" }, 400);
  const capOk = v => v === undefined || (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 30);
  if (!capOk(body.leaveCapWeekday) || !capOk(body.leaveCapWeekend)) return json({ ok: false, error: "休み上限は0〜30人で入力してください。" }, 400);

  await Promise.all([
    setSetting(env, "request_month", month),
    setSetting(env, "deadline", deadline),
    setSetting(env, "requests_open", body.requestsOpen ? "1" : "0"),
    setSetting(env, "max_y_requests", String(Math.trunc(maxY))),
    setSetting(env, "allowed_codes", validCodes.join(",")),
    ...(body.leaveCapWeekday !== undefined ? [setSetting(env, "leave_cap_weekday", String(Number(body.leaveCapWeekday)))] : []),
    ...(body.leaveCapWeekend !== undefined ? [setSetting(env, "leave_cap_weekend", String(Number(body.leaveCapWeekend)))] : [])
  ]);
  if (announcement !== undefined) await setSetting(env, "announcement", announcement);
  await audit(env, "ADMIN", "settings_update", JSON.stringify({ month, deadline, leaveCapWeekday: body.leaveCapWeekday, leaveCapWeekend: body.leaveCapWeekend }));
  return json({ ok: true });
}
