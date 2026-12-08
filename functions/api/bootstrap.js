import { json, getPublicSettings } from "../_lib.js";

async function handleRequest({ request, env }) {
  const settings = await getPublicSettings(env);
  const rows = await env.DB.prepare(
    "SELECT name, pin_hash = '' AS needs_pin FROM members WHERE active = 1 ORDER BY sort_order ASC, name ASC"
  ).all();

  return json({
    ok: true,
    settings,
    members: (rows.results || []).map(r => r.name),
    pinSetup: (rows.results || []).filter(r => Number(r.needs_pin) === 1).map(r => r.name)
  });
}

async function safeBootstrap(context) {
  try {
    return await handleRequest(context);
  } catch (e) {
    console.error("functions/api/bootstrap.js", e);
    return json({
      ok: false,
      error: "サーバーエラー",
      detail: e?.message || String(e)
    }, 500);
  }
}

export async function onRequestPost(context) {
  return safeBootstrap(context);
}

export async function onRequestGet(context) {
  return safeBootstrap(context);
}
