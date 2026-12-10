import { json, readJson, requireAdmin, ADMIN_SESSION_ERROR, makeStaffPinHash, audit, setSetting } from "../../_lib.js";

export async function onRequestPost({ request, env }) {
  const body = await readJson(request);
  if (!(await requireAdmin(env, body))) return json({ ok: false, error: ADMIN_SESSION_ERROR }, 401);

  if(body.allowedCodes !== undefined && (!Array.isArray(body.allowedCodes)||body.allowedCodes.some(c=>!["Y","U","F","S","K"].includes(c)))) return json({ok:false,error:"希望種別が正しくありません。"},400);
  const name = String(body.name || "").trim();
  const pin = String(body.pin || "").trim();
  const active = body.active === false ? 0 : 1;
  const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
  if (!name) return json({ ok: false, error: "名前を入力してください。" }, 400);

  const existing = await env.DB.prepare("SELECT id, pin_hash FROM members WHERE name = ?").bind(name).first();
  const resetPin = body.resetPin === true;
  if (pin && pin.length < 4) return json({ ok: false, error: "PINは4桁以上にしてください。" }, 400);

  if (existing) {
    if (pin) {
      if (pin.length < 4) return json({ ok: false, error: "PINは4桁以上にしてください。" }, 400);
      const hash = await makeStaffPinHash(env, name, pin);
      await env.DB.prepare("UPDATE members SET pin_hash=?, active=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(hash, active, sortOrder, existing.id).run();
    } else if (resetPin) {
      // Empty PIN: the member chooses a new one at their next login.
      await env.DB.prepare("UPDATE members SET pin_hash='', active=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(active, sortOrder, existing.id).run();
    } else {
      await env.DB.prepare("UPDATE members SET active=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(active, sortOrder, existing.id).run();
    }
  } else {
    // Without a PIN the member chooses one at their first login.
    const hash = pin ? await makeStaffPinHash(env, name, pin) : "";
    await env.DB.prepare("INSERT INTO members(name, pin_hash, active, sort_order) VALUES(?, ?, ?, ?)")
      .bind(name, hash, active, sortOrder).run();
  }
  if(typeof body.capExempt === "boolean"){const row=await env.DB.prepare("SELECT id FROM members WHERE name = ?").bind(name).first();await setSetting(env, `member_cap_exempt:${row.id}`, body.capExempt ? "1" : "0");}
  if(body.allowedCodes !== undefined){const member=await env.DB.prepare("SELECT id FROM members WHERE name = ?").bind(name).first();await setSetting(env, `member_codes:${member.id}`, JSON.stringify([...new Set(body.allowedCodes)]));}
  await audit(env, "ADMIN", "member_save", name);
  return json({ ok: true });
}
