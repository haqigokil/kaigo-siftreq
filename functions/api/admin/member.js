import { json, readJson, requireAdmin, ADMIN_SESSION_ERROR, makeStaffPinHash, audit, setSetting, getSetting } from "../../_lib.js";

// Saves a member. With body.id the existing member is updated (including a rename);
// without it a new member is created. Matching by name alone made a rename insert a
// second member, so the list and the CSV showed the same person twice.
export async function onRequestPost({ request, env }) {
  const body = await readJson(request);
  if (!(await requireAdmin(env, body))) return json({ ok: false, error: ADMIN_SESSION_ERROR }, 401);

  if(body.allowedCodes !== undefined && (!Array.isArray(body.allowedCodes)||body.allowedCodes.some(c=>!["Y","U","F","S","K"].includes(c)))) return json({ok:false,error:"希望種別が正しくありません。"},400);
  const name = String(body.name || "").trim();
  const pin = String(body.pin || "").trim();
  const active = body.active === false ? 0 : 1;
  const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
  const resetPin = body.resetPin === true;
  if (!name) return json({ ok: false, error: "名前を入力してください。" }, 400);
  if (pin && pin.length < 4) return json({ ok: false, error: "PINは4桁以上にしてください。" }, 400);

  const hasId = body.id !== undefined && body.id !== null && body.id !== "";
  const id = hasId ? Number(body.id) : null;
  if (hasId && !Number.isInteger(id)) return json({ ok: false, error: "スタッフが正しくありません。" }, 400);

  const sameName = await env.DB.prepare("SELECT id FROM members WHERE name = ?").bind(name).first();
  let existing = null;
  if (hasId) {
    existing = await env.DB.prepare("SELECT id, name, pin_hash FROM members WHERE id = ?").bind(id).first();
    if (!existing) return json({ ok: false, error: "スタッフが見つかりません。画面を更新してください。" }, 404);
    if (sameName && sameName.id !== existing.id) return json({ ok: false, error: "同じ名前のスタッフがすでにいます。" }, 409);
  } else if (sameName) {
    // Older clients send no id: keep updating by name as before.
    existing = await env.DB.prepare("SELECT id, name, pin_hash FROM members WHERE id = ?").bind(sameName.id).first();
  }

  let memberId;
  if (existing) {
    memberId = existing.id;
    const identityKey = `member_pin_identity:${memberId}`;
    const renamed = existing.name !== name;
    if (pin) {
      const hash = await makeStaffPinHash(env, name, pin);
      await env.DB.prepare("UPDATE members SET name=?, pin_hash=?, active=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(name, hash, active, sortOrder, memberId).run();
      // The PIN is now hashed with the current name.
      await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(identityKey).run();
    } else if (resetPin) {
      // Empty PIN: the member chooses a new one at their next login.
      await env.DB.prepare("UPDATE members SET name=?, pin_hash='', active=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(name, active, sortOrder, memberId).run();
      await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(identityKey).run();
    } else {
      // A rename keeps the PIN: remember the name the current PIN was hashed with.
      if (renamed && existing.pin_hash && !(await getSetting(env, identityKey, ""))) await setSetting(env, identityKey, existing.name);
      await env.DB.prepare("UPDATE members SET name=?, active=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(name, active, sortOrder, memberId).run();
    }
  } else {
    // Without a PIN the member chooses one at their first login.
    const hash = pin ? await makeStaffPinHash(env, name, pin) : "";
    await env.DB.prepare("INSERT INTO members(name, pin_hash, active, sort_order) VALUES(?, ?, ?, ?)")
      .bind(name, hash, active, sortOrder).run();
    memberId = (await env.DB.prepare("SELECT id FROM members WHERE name = ?").bind(name).first()).id;
  }
  if(typeof body.capExempt === "boolean") await setSetting(env, `member_cap_exempt:${memberId}`, body.capExempt ? "1" : "0");
  if(body.allowedCodes !== undefined) await setSetting(env, `member_codes:${memberId}`, JSON.stringify([...new Set(body.allowedCodes)]));
  await audit(env, "ADMIN", "member_save", existing && existing.name !== name ? `${existing.name} → ${name}` : name);
  return json({ ok: true, id: memberId });
}
