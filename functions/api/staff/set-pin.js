import { json, readJson, makeStaffPinHash, audit } from "../../_lib.js";

// First login: a member who has no PIN yet chooses their own.
// Only works while pin_hash is empty; after that the PIN can only be changed by the admin.
async function handleRequest({ request, env }) {
  if (!env.PIN_PEPPER) return json({ ok: false, error: "PIN_PEPPER が設定されていません。" }, 503);
  const body = await readJson(request);
  const name = String(body?.name || "").trim();
  const pin = String(body?.pin || "").trim();
  if (!name) return json({ ok: false, error: "名前を選んでください。" }, 400);
  if (!/^\d{4,6}$/.test(pin)) return json({ ok: false, error: "PINは4〜6桁の数字で入力してください。" }, 400);

  const member = await env.DB.prepare("SELECT id, pin_hash, active FROM members WHERE name = ? LIMIT 1").bind(name).first();
  if (!member || Number(member.active) !== 1) return json({ ok: false, error: "名前が見つかりません。" }, 404);
  if (member.pin_hash) return json({ ok: false, error: "PINはすでに設定されています。ログインしてください。", pinAlreadySet: true }, 409);

  const hash = await makeStaffPinHash(env, name, pin);
  const result = await env.DB.prepare(
    "UPDATE members SET pin_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND pin_hash = ''"
  ).bind(hash, member.id).run();
  if (!result?.meta?.changes) return json({ ok: false, error: "PINはすでに設定されています。ログインしてください。", pinAlreadySet: true }, 409);

  // The new PIN is hashed with the current name, so the pre-rename name is no longer needed.
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`member_pin_identity:${member.id}`).run();
  await audit(env, name, "pin_first_setup", "");
  return json({ ok: true });
}

export async function onRequestPost(context) {
  try {
    return await handleRequest(context);
  } catch (e) {
    console.error("functions/api/staff/set-pin.js", e);
    return json({ ok: false, error: "サーバーエラー", detail: e?.message || String(e) }, 500);
  }
}
