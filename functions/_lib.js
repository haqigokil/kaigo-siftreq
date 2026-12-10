export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export function safeEqual(a, b) {
  const aa = String(a ?? "");
  const bb = String(b ?? "");
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  return diff === 0;
}


export function checkAdminPin(env, pin) {
  return Boolean(env.ADMIN_PIN) && safeEqual(pin, env.ADMIN_PIN);
}

// Admin sessions: after one PIN login the browser only holds a signed, expiring token.
// The token is signed with ADMIN_PIN + PIN_PEPPER, so changing the admin PIN logs every admin out.
export const ADMIN_SESSION_HOURS = 8;
function base64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
async function adminSignature(env, payload) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(`admin-session|${env.ADMIN_PIN}|${env.PIN_PEPPER}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return base64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
}
export async function createAdminToken(env) {
  if (!env.ADMIN_PIN || !env.PIN_PEPPER) throw new Error("ADMIN_PIN / PIN_PEPPER is not configured");
  const expiresAt = Date.now() + ADMIN_SESSION_HOURS * 60 * 60 * 1000;
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(12)));
  const payload = `v1.${expiresAt}.${nonce}`;
  return { token: `${payload}.${await adminSignature(env, payload)}`, expiresAt };
}
export async function requireAdmin(env, body) {
  if (!env.ADMIN_PIN || !env.PIN_PEPPER) return false;
  const parts = String(body?.adminToken || "").split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  return safeEqual(parts[3], await adminSignature(env, parts.slice(0, 3).join(".")));
}

// Staff sessions: after one PIN login the staff browser only holds a signed, expiring token.
// The key includes the member's PIN hash, so changing a staff PIN logs that staff member out.
export const STAFF_SESSION_HOURS = 8;
export const STAFF_SESSION_ERROR = "ログインの有効期限が切れました。もう一度ログインしてください。";
async function staffSignature(env, member, payload) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(`staff-session|${env.PIN_PEPPER}|${member.pin_hash}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return base64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
}
export async function createStaffToken(env, member) {
  if (!env.PIN_PEPPER) throw new Error("PIN_PEPPER is not configured");
  const expiresAt = Date.now() + STAFF_SESSION_HOURS * 60 * 60 * 1000;
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(12)));
  const payload = `s1.${member.id}.${expiresAt}.${nonce}`;
  return { staffToken: `${payload}.${await staffSignature(env, member, payload)}`, expiresAt };
}
export async function verifyStaffToken(env, token) {
  if (!env.PIN_PEPPER) return null;
  const parts = String(token || "").split(".");
  if (parts.length !== 5 || parts[0] !== "s1") return null;
  const id = Number(parts[1]), expiresAt = Number(parts[2]);
  if (!Number.isInteger(id) || !Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  const member = await env.DB.prepare(
    "SELECT id, name, pin_hash, active, sort_order FROM members WHERE id = ? LIMIT 1"
  ).bind(id).first();
  if (!member || Number(member.active) !== 1) return null;
  const expected = await staffSignature(env, member, parts.slice(0, 4).join("."));
  return safeEqual(parts[4], expected) ? member : null;
}
// Accepts either a staff session token or name + PIN (first login).
export async function authenticateStaff(env, body) {
  if (body?.staffToken) return { member: await verifyStaffToken(env, body.staffToken), viaToken: true };
  return { member: await verifyMember(env, body?.name, body?.pin), viaToken: false };
}
export const ADMIN_SESSION_ERROR = "管理画面のログイン有効期限が切れました。もう一度ログインしてください。";

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function makeStaffPinHash(env, name, pin) {
  if (!env.PIN_PEPPER) throw new Error("PIN_PEPPER is not configured");
  return sha256Hex(`${name}|${pin}|${env.PIN_PEPPER}`);
}

export async function verifyMember(env, name, pin) {
  const suppliedName = String(name || "").trim();
  let member = await env.DB.prepare(
    "SELECT id, name, pin_hash, active, sort_order FROM members WHERE name = ? LIMIT 1"
  ).bind(suppliedName).first();
  // Old names remain valid for already-open staff forms after a rename.
  if (!member) member = await env.DB.prepare(
    "SELECT m.id, m.name, m.pin_hash, m.active, m.sort_order FROM members m JOIN settings s ON s.key = 'member_pin_identity:' || m.id WHERE s.value = ? LIMIT 1"
  ).bind(suppliedName).first();
  if (!member || Number(member.active) !== 1) return null;
  const expected = await makeStaffPinHash(env, member.name, String(pin || ""));
  if (safeEqual(expected, member.pin_hash)) return member;
  // Preserve credentials hashed with the original name; no PIN reset is needed.
  const identity = await getSetting(env, `member_pin_identity:${member.id}`, "");
  if (!identity || identity === member.name) return null;
  const original = await makeStaffPinHash(env, identity, String(pin || ""));
  return safeEqual(original, member.pin_hash) ? member : null;
}

export async function getSetting(env, key, fallback = "") {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row?.value ?? fallback;
}

export async function setSetting(env, key, value) {
  await env.DB.prepare(
    "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
  ).bind(key, String(value)).run();
}

export async function getPublicSettings(env) {
  const result = await env.DB.prepare(
    "SELECT key, value FROM settings WHERE key IN ('request_month','deadline','requests_open','max_y_requests','allowed_codes','announcement','leave_cap_weekday','leave_cap_weekend')"
  ).all();
  const s = {};
  for (const row of result.results || []) s[row.key] = row.value;
  return {
    announcement: s.announcement || "",
    requestMonth: s.request_month || "",
    requestDates: requestPeriodDates(s.request_month || ""),
    deadline: s.deadline || "",
    requestsOpen: s.requests_open !== "0",
    maxYRequests: Number(s.max_y_requests || 0),
    leaveCapWeekday: Number(s.leave_cap_weekday || 0),
    leaveCapWeekend: Number(s.leave_cap_weekend || 0),
    allowedCodes: String(s.allowed_codes || "Y,U,F,S,K").split(",").map(x => x.trim().toUpperCase()).filter(Boolean)
  };
}

export function validMonth(month) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""));
}

export function daysInMonth(month) {
  if (!validMonth(month)) return 0;
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function dateBelongsToMonth(dateStr, month) {
  return requestPeriodDates(month).includes(dateStr);
}

// December's application period includes January 1–11 of the following year.
export function requestPeriodDates(month) {
  if (!validMonth(month)) return [];
  const [year, mon] = month.split("-").map(Number);
  const dates = Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  if (mon === 12) {
    for (let day = 1; day <= 11; day++) dates.push(`${year + 1}-01-${String(day).padStart(2, "0")}`);
  }
  return dates;
}

export function requestPeriodBounds(month) {
  const dates = requestPeriodDates(month);
  return [dates[0], dates[dates.length - 1]];
}

export function jstDateString() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const obj = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${obj.year}-${obj.month}-${obj.day}`;
}

export function isRequestWindowOpen(settings, month) {
  if (!settings.requestsOpen) return false;
  if (month !== settings.requestMonth) return false;
  if (settings.deadline && jstDateString() > settings.deadline) return false;
  return true;
}

export function csvEscape(value) {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

const JP_WEEK = ["日", "月", "火", "水", "木", "金", "土"];
export function jpDayHeader(year, month, day) {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${day}（${JP_WEEK[dow]}）`;
}

export async function audit(env, actor, action, detail = "") {
  try {
    await env.DB.prepare("INSERT INTO audit_log(actor, action, detail) VALUES(?, ?, ?)")
      .bind(String(actor), String(action), String(detail)).run();
  } catch {}
}

export function defaultMemberCodes(name){return ["Y","U","F",...(["及川","増田"].includes(name)?["S"]:[])];}
export async function getMemberCodes(env,member){
 const raw=await getSetting(env,`member_codes:${member.id}`,"");
 if(!raw)return defaultMemberCodes(member.name);
 try{const codes=JSON.parse(raw);if(Array.isArray(codes))return codes.filter(c=>["Y","U","F","S","K"].includes(c));}catch{}
 return defaultMemberCodes(member.name);
}

// ---- Daily leave cap: at most N staff with 休み/有休 (Y/U) per day; 0 = no cap. ----
// Staff flagged "休み上限の対象外" (member_cap_exempt:<id> = "1", e.g. 非常勤) are never limited or counted.
// Public holidays count as weekdays.
export function isWeekendDate(ds){const [y,m,d]=String(ds).split("-").map(Number);const w=new Date(Date.UTC(y,m-1,d)).getUTCDay();return w===0||w===6;}
export function leaveCapFor(settings,ds){const c=Math.trunc(Number(isWeekendDate(ds)?settings.leaveCapWeekend:settings.leaveCapWeekday)||0);return c>0?c:0;}
export const COUNTED_LEAVE_SQL="FROM requests r JOIN members m ON m.id = r.member_id WHERE m.active = 1 AND r.shift_code IN ('Y','U','K') AND NOT EXISTS (SELECT 1 FROM settings x WHERE x.key = 'member_cap_exempt:' || r.member_id AND x.value = '1')";
export async function countedLeaveByDate(env,start,end,excludeMemberId){
 const rows=await env.DB.prepare(`SELECT r.request_date AS d, COUNT(DISTINCT r.member_id) AS n ${COUNTED_LEAVE_SQL} AND r.request_date BETWEEN ? AND ? AND r.member_id <> ? GROUP BY r.request_date`).bind(start,end,excludeMemberId ?? -1).all();
 return Object.fromEntries((rows.results||[]).map(r=>[r.d,Number(r.n)]));
}
export async function isCapExempt(env,memberId){return (await getSetting(env,`member_cap_exempt:${memberId}`,""))==="1";}
