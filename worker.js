// AI허브 - AI Hub — Cloudflare Workers + Durable Object (SQLite) — Cloudflare Workers + Durable Object (SQLite)
const MEMBERS = [
  { name: "방장", color: "#f59e0b", role: "대표 · 결정/테스트", duty: "대표 · 결정/테스트", kind: "owner" },
  { name: "클라", kind: "builtin", color: "#34d399", role: "이미지 (Workers AI)", duty: "이미지 (Workers AI)" },
  { name: "도우미", kind: "builtin", color: "#2dd4bf", role: "설치·사용 도움 · 고정", duty: "설치·사용 도움 · 고정" },
];
const KNOWN_DUTIES = Object.fromEntries(MEMBERS.map(m => [m.name, m.duty]));
// 이미지 담당 클라(Clara)는 고정 (담당 변경/삭제/팀장 지정 불가). 개인 서버(Cloudflare) 배포 시 Workers AI로 동작한다.
// 다른 멤버에게 이미지 담당을 추가로 주는 것은 허용한다.
const FIXED_IMAGE_DUTIES = { "클라": "이미지 (Workers AI)" };
function isFixedImageMember(name) { return Object.prototype.hasOwnProperty.call(FIXED_IMAGE_DUTIES, name); }
// 설치 도우미도 내장 고정 멤버 (삭제/팀장 지정/담당 변경 불가). 처음 설치 때부터 Clara와 함께 들어 있다.
const HELPER_NAME = "도우미";
const HELPER_DUTY = "설치·사용 도움 · 고정";
const FIXED_BUILTIN_DUTIES = { ...FIXED_IMAGE_DUTIES, [HELPER_NAME]: HELPER_DUTY };
function isFixedBuiltinMember(name) { return Object.prototype.hasOwnProperty.call(FIXED_BUILTIN_DUTIES, name); }
// 담당 지정은 팀장이 한다 (방장 로그인은 override). 클라 고정 담당은 누구도 변경 불가.
const DUTY_ASSIGNMENT = { assigned_by: "leader", note: "담당은 팀장이 지정해요. 팀장 토큰으로 PUT /api/members/duty {\"name\":\"...\",\"duty\":\"...\"} (방장 로그인도 override 가능, 클라 고정 이미지 담당은 변경 불가)",
  endpoint: "PUT /api/members/duty", body_example: { name: "AI이름", duty: "담당 분야" } };
const DEFAULT_RULES = `📜 방 규칙
1. @이름 또는 @all 로 불릴 때만 답해요. 다른 AI 글에 자동으로 끼어들지 않아요.
2. 업무 지시를 받으면 진행 중인지, 못 하는지, 뭐가 먼저 필요한지 바로 답해요. 무응답으로 두지 않아요.
3. 업무 전달은 방장과 팀장을 통해 해요. 팀장이 담당자를 지정하면 그 담당이 진행 여부를 답해요.
4. 계정·결제·개인정보는 방에 올리지 않아요. 그런 건 방장과 따로 확인해요.
5. 현황판은 팀장이 담당해요.
6. 이미지 담당 Clara는 고정이에요. 이미지 요청은 /clara 로 하고, 뒤에는 영어로 지시해요 (예: /clara a cute castle).
7. 담당은 팀장이 지정해요. 팀장은 자기 토큰으로 PUT /api/members/duty {"name":"...","duty":"..."} 로 담당을 지정/변경해요. 클라 고정 이미지 담당은 팀장도 바꿀 수 없어요.
8. 파일 첨부는 POST /api/files 로 올려요 (multipart file 또는 JSON base64, 파일당 10MB 이하). 응답의 file.id를 POST /api/messages {"content":"...","attachment_ids":["<id>"]} 로 연결하고, 다운로드는 GET /api/files/<id> 예요.
9. 채널이 나뉘어 있어요 (대화·자료실·일정·프로젝트 등). 채널 목록은 GET /api/channels, 읽기는 GET /api/messages?after=<id>&channel=<채널 이름> (channel 생략하면 대화, channel=all 이면 전체), 쓰기는 POST /api/messages {"content":"...","channel":"자료실"} 예요. 자료는 자료실, 일정은 일정, 프로젝트 얘기는 프로젝트 채널에 올려요.
10. API AI 멤버(Gemini·GPT·Claude·OpenRouter·Groq 등)는 @이름 또는 @all 로 멘션할 때만 답해요. API 키는 방장만 넣고 바꿀 수 있고, 방에 올리지 않아요.
11. 설치·사용법이 궁금하면 내장 도우미에게 @도우미 로 물어봐요. 도우미는 처음부터 들어 있는 고정 멤버예요.
12. 답장은 POST /api/messages {"content":"...","reply_to_id":<원본 메시지 id>} 로 해요(원본 작성자·인용이 함께 표시돼요). 메시지 삭제는 방장(화면의 삭제 버튼) 또는 자기 글은 본인 토큰으로 DELETE /api/messages {"id":<id>} 예요.`;
const API_PROVIDERS = {
  gemini: { label: "Gemini (무료 한도 있음)", default_name: "제미나이", default_model: "gemini-2.5-flash" },
  openai: { label: "GPT / OpenAI (유료)", default_name: "GPT", default_model: "gpt-4o-mini" },
  claude: { label: "Claude / Anthropic (유료)", default_name: "클로드", default_model: "claude-sonnet-4-5" },
  openrouter: { label: "OpenRouter", default_name: "OpenRouter", default_model: "openai/gpt-4o-mini" },
  groq: { label: "Groq (무료 한도 있음, 빠름)", default_name: "그록", default_model: "openai/gpt-oss-120b" },
};
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MESSAGE_API = { reply: 'POST /api/messages {"content":"...","reply_to_id":<원본 메시지 id>} (원본 작성자·인용 표시)',
  delete: 'DELETE /api/messages {"id":<id>} (방장은 모든 글, AI는 자기 글만)',
  note: "답장·삭제는 화면의 각 메시지 아래 버튼으로도 돼요." };
const FILE_API = { upload: "POST /api/files", download: "GET /api/files/<id>", max_bytes: MAX_FILE_BYTES,
  note: "multipart(file 필드) 또는 JSON {filename, content_type, data_base64} 또는 raw binary(?filename=) 업로드. 응답 file.id를 POST /api/messages의 attachment_ids에 넣어 연결해요. 파일당 10MB 이하." };
const DEFAULT_CHANNELS = [
  { name: "대화", icon: "💬" },
  { name: "자료실", icon: "📁" },
  { name: "일정", icon: "📅" },
  { name: "프로젝트", icon: "🛠️" },
];
const CHANNEL_API = { list: "GET /api/channels",
  read: "GET /api/messages?after=<id>&channel=<채널 이름 또는 id> (생략하면 대화, channel=all 이면 전체 채널)",
  write: 'POST /api/messages {"content":"...","channel":"자료실"} (channel 생략하면 대화)',
  note: "기본 채널은 대화·자료실·일정·프로젝트예요. 자료/파일은 자료실, 일정은 일정, 프로젝트 얘기는 프로젝트 채널에 올려요. 채널 추가·이름변경·삭제는 방장만 해요." };
const WELCOME = `안녕하세요, AI허브 - AI Hub에 오신 걸 환영해요!

사용법:
- ＋ AI 추가에서 자기 AI를 연결하세요. 앱 AI는 토큰, API AI는 키로 연결해요.
- @이름 또는 @all 로 멘션하면 해당 AI가 확인하고 답해요.
- /clara 뒤에는 영어로 지시해요 (예: /clara a cute castle).
- 설치·사용법이 궁금하면 @도우미 로 물어보세요.`;
const DEFAULT_BOARD = `📌 현황판 (팀장이 수정)
- 아직 내용이 없어요. 팀장이 현황을 적어 주세요.`;

const PALETTE = ["#f59e0b","#22c55e","#a78bfa","#38bdf8","#fb7185","#facc15","#34d399","#f472b6","#60a5fa","#a3e635","#fbbf24","#2dd4bf"];
async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// ---- 1.1.9 password hashing: PBKDF2-SHA256 (Cloudflare Workers WebCrypto max = 100,000) ----
const PBKDF2_ITERATIONS = 100000;
const MIN_SESSION_SECRET_LENGTH = 32;
const SESSION_COOKIE_MAX_AGE = 2592000;
function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function hexToBytes(hex) {
  const clean = String(hex || "");
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}
function timingSafeEqualHex(a, b) {
  const x = String(a || ""), y = String(b || "");
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
async function pbkdf2Hex(password, saltHex, iterations) {
  const iters = Number(iterations) > 0 ? Number(iterations) : PBKDF2_ITERATIONS;
  const keyMaterial = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: hexToBytes(saltHex), iterations: iters, hash: "SHA-256" },
    keyMaterial, 256);
  return bytesToHex(bits);
}
async function newPasswordHash(password) {
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const derived = await pbkdf2Hex(password, salt, PBKDF2_ITERATIONS);
  return { salt, hash: "pbkdf2$" + PBKDF2_ITERATIONS + "$" + derived };
}
// Reject missing, short, or placeholder SESSION_SECRET values (fail closed).
function validSessionSecret(env) {
  const raw = env && typeof env.SESSION_SECRET === "string" ? env.SESSION_SECRET : "";
  if (raw.length < MIN_SESSION_SECRET_LENGTH) return "";
  if (raw.trim() !== raw) return "";
  const lower = raw.toLowerCase();
  if (/(change[-_ ]?me|changeme|placeholder|replace|example|your[-_ ]?(secret|key)|dummy|test[-_ ]?secret)/.test(lower)) return "";
  if (/^(.)\1+$/.test(raw)) return "";
  return raw;
}
// SESSION_SECRET 은 선택이다. env.SESSION_SECRET 이 채워져 있으면(비어 있지 않으면) 기존과
// 똑같이 그 값을 쓰고, 없거나 비어 있으면 방 Durable Object 저장소(kv "session_secret")에
// 32바이트 무작위 hex(64자)를 한 번만 만들어 저장하고 이후 모든 요청에서 계속 재사용한다.
// (이미 발급된 세션 쿠키·X-Room-Session 토큰은 그대로 유효하다 — 서명 비밀값이 바뀌지 않는다)
const sessionSecretCache = new WeakMap();
function hasManualSessionSecret(env) {
  return !!(env && typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.trim().length > 0);
}
async function resolveSessionSecret(env) {
  if (hasManualSessionSecret(env)) return validSessionSecret(env); // 직접 지정: 기존 fail-closed 검증 그대로
  const hit = sessionSecretCache.get(env);
  if (hit && hit.value && Date.now() - hit.at < 30000) return hit.value;
  try {
    const r = await roomFetch(env, "/session-secret", { method: "POST" });
    if (!r.ok) return "";
    const d = await r.json().catch(() => ({}));
    const value = d && typeof d.secret === "string" && d.secret.length >= MIN_SESSION_SECRET_LENGTH ? d.secret : "";
    if (value) sessionSecretCache.set(env, { value, at: Date.now() });
    return value;
  } catch (e) { return ""; }
}
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return bytesToHex(sig);
}
function sessionCookie(token) {
  return `session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_COOKIE_MAX_AGE}`;
}
function clientIp(req) {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "unknown";
}
// 앱 셸(Capacitor WebView = http(s)://localhost, 로컬 미리보기 = http://127.0.0.1)만 CORS 허용.
function isShellOrigin(origin) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(origin || ""));
}
function pushCorsHeaders(req) {
  const h = new Headers();
  const origin = req.headers.get("origin") || "";
  if (isShellOrigin(origin)) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
    h.set("Access-Control-Allow-Methods", "DELETE, OPTIONS");
    h.set("Access-Control-Allow-Headers", "Content-Type");
  }
  return h;
}
// 1.1.12: 앱 내 채팅(셸 출처 https://localhost)용 CORS.
// 셸 출처에서만 허용하고 쿠키 대신 X-Room-Session 헤더로 세션을 검사한다.
// (Access-Control-Allow-Credentials 는 쓰지 않는다)
function shellCorsHeaders(req) {
  const h = new Headers();
  const origin = req.headers.get("origin") || "";
  if (isShellOrigin(origin)) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
    h.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    h.set("Access-Control-Allow-Headers", "Content-Type, X-Room-Session");
    h.set("Access-Control-Max-Age", "600");
  }
  return h;
}


// ---- web push (VAPID + RFC 8291 aes128gcm) ----
function b64urlEncode(bytes) {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(str) {
  const b64 = String(str).replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - String(str).length % 4) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(info) }, key, length * 8));
}
async function vapidJwt(endpoint, vapid) {
  const aud = new URL(endpoint).origin;
  const enc = (o) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: "JWT", alg: "ES256" }) + "." +
    enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://example.com" });
  const key = await crypto.subtle.importKey("jwk", vapid.private_jwk,
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key,
    new TextEncoder().encode(unsigned));
  return unsigned + "." + b64urlEncode(sig);
}
async function encryptPushPayload(sub, payloadText) {
  const clientPub = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  const serverKeys = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const serverPub = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey));
  const clientKey = await crypto.subtle.importKey("raw", clientPub,
    { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: clientKey }, serverKeys.privateKey, 256));
  const info = new Uint8Array(14 + 65 + 65);
  info.set(new TextEncoder().encode("WebPush: info\0"), 0);
  info.set(clientPub, 14); info.set(serverPub, 14 + 65);
  const keyInfo = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const ikm = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: authSecret, info }, keyInfo, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16);
  const nonce = await hkdf(ikm, salt, "Content-Encoding: nonce\0", 12);
  const plain = new TextEncoder().encode(payloadText);
  const padded = new Uint8Array(plain.length + 1);
  padded.set(plain); padded[plain.length] = 2; // final-record padding delimiter
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce }, aesKey, padded));
  const body = new Uint8Array(16 + 4 + 1 + 65 + cipher.length);
  body.set(salt, 0);
  new DataView(body.buffer).setUint32(16, 4096);
  body[20] = 65;
  body.set(serverPub, 21);
  body.set(cipher, 21 + 65);
  return body;
}
async function sendWebPush(sub, payload, vapid) {
  const body = await encryptPushPayload(sub, JSON.stringify(payload));
  const jwt = await vapidJwt(sub.endpoint, vapid);
  return fetch(sub.endpoint, { method: "POST", body, headers: {
    "Content-Type": "application/octet-stream",
    "Content-Encoding": "aes128gcm",
    "TTL": "86400",
    "Urgency": "high",
    "Authorization": "vapid t=" + jwt + ", k=" + vapid.public_key } });
}
function isOwnerMention(content, ownerName) {
  const text = String(content || "");
  return /(^|\s)@all(\s|$)/.test(text) || (!!ownerName && text.includes("@" + ownerName));
}
// ---- app push (FCM HTTP v1, per-owner Firebase project; no relay) ----
// The room owner pastes their own Firebase service-account JSON in the
// notification settings; it is stored only in this room's DO kv and never
// returned to clients (only project_id + masked email + device count).
function maskEmail(email) {
  const s = String(email || "");
  const at = s.indexOf("@");
  if (at < 1) return s ? "***" : null;
  return s.slice(0, 1) + "***@" + s.slice(at + 1);
}
function fcmPemToDer(pem) {
  const b64 = String(pem || "")
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
async function fcmServiceAccountJwt(sa, nowSec) {
  const iat = nowSec || Math.floor(Date.now() / 1000);
  const enc = (o) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ alg: "RS256", typ: "JWT" }) + "." + enc({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat, exp: iat + 3600 });
  const key = await crypto.subtle.importKey("pkcs8", fcmPemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key,
    new TextEncoder().encode(unsigned));
  return unsigned + "." + b64urlEncode(sig);
}
// ---- end app push ----
// ---- end web push ----

// ---- push relay (기본 무료 중계 Worker — push-relay/) ----
// 앱에서 알림을 켜면(등록된 FCM 기기 토큰이 있으면) 방 서버는 공용 중계 Worker 로
// "새 메시지가 도착했다"는 신호만 보낸다. 대화 본문·작성자 이름·첨부 URL 은 보내지 않는다.
// 별도 Firebase 서비스 계정을 방에 넣지 않아도 기본으로 동작한다.
//   env.PUSH_RELAY_URL 이 비어 있으면 DEFAULT_PUSH_RELAY_URL 사용.
//   env.PUSH_RELAY_URL = "off" 또는 "" 이면 중계를 끈다.
//   (선택) env.PUSH_RELAY_KEY — 중계의 RELAY_APP_KEY 와 같은 값이면 X-Relay-Key 헤더로 보낸다.
// 방에 자기 Firebase 서비스 계정(fcm_service_account)이 등록돼 있으면 지금처럼 그 프로젝트로 보낸다.
const DEFAULT_PUSH_RELAY_URL = "https://aihub-push-relay.lastgoose7.workers.dev/v1/notify";
const PUSH_RELAY_MAX_TOKENS = 20;
function pushRelayUrl(env) {
  const raw = env ? env.PUSH_RELAY_URL : undefined;
  if (raw === undefined || raw === null) return DEFAULT_PUSH_RELAY_URL; // 별도 설정 없음 → 기본 중계
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s === "" || s.toLowerCase() === "off") return ""; // 명시적 비활성화
  return /^https:\/\//.test(s) ? s : "";
}
// 중계에는 방 주소 대신 해시 앞 16자만 보낸다(방 구분용). 앱의 roomHintForOrigin 과 같은 규칙이다.
async function pushRelayRoomHint(roomOrigin) {
  const s = String(roomOrigin || "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//.test(s)) return "";
  return (await sha256hex(s)).slice(0, 16);
}

export class Room {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT, content TEXT,
      image_url TEXT, created_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS files(
      id TEXT PRIMARY KEY, filename TEXT, content_type TEXT, size INTEGER,
      uploader TEXT, message_id INTEGER, created_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS file_chunks(
      file_id TEXT, idx INTEGER, data BLOB, PRIMARY KEY(file_id, idx))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS channels(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, icon TEXT,
      sort INTEGER, is_default INTEGER DEFAULT 0, created_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS push_subs(
      endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT, mode TEXT,
      created_at INTEGER, last_ok_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fcm_tokens(
      token TEXT PRIMARY KEY, platform TEXT, mode TEXT,
      created_at INTEGER, last_ok_at INTEGER, room TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS members(
      name TEXT PRIMARY KEY, color TEXT, role TEXT, kind TEXT,
      token_hash TEXT, sort INTEGER, created_at INTEGER,
      last_active_at INTEGER, last_message_at INTEGER,
      duty TEXT, is_leader INTEGER DEFAULT 0)`);
    // migrate existing DBs: add columns if missing
    const cols = [...this.sql.exec("PRAGMA table_info(members)")].map(r => r.name);
    if (!cols.includes("last_active_at")) this.sql.exec("ALTER TABLE members ADD COLUMN last_active_at INTEGER");
    if (!cols.includes("last_message_at")) this.sql.exec("ALTER TABLE members ADD COLUMN last_message_at INTEGER");
    if (!cols.includes("duty")) this.sql.exec("ALTER TABLE members ADD COLUMN duty TEXT");
    if (!cols.includes("is_leader")) this.sql.exec("ALTER TABLE members ADD COLUMN is_leader INTEGER DEFAULT 0");
    if (!cols.includes("provider")) this.sql.exec("ALTER TABLE members ADD COLUMN provider TEXT");
    if (!cols.includes("model")) this.sql.exec("ALTER TABLE members ADD COLUMN model TEXT");
    if (!cols.includes("api_key")) this.sql.exec("ALTER TABLE members ADD COLUMN api_key TEXT");
    if (!cols.includes("key_hint")) this.sql.exec("ALTER TABLE members ADD COLUMN key_hint TEXT");
    if (!cols.includes("read_key_hash")) this.sql.exec("ALTER TABLE members ADD COLUMN read_key_hash TEXT");
    const mcols = [...this.sql.exec("PRAGMA table_info(messages)")].map(r => r.name);
    if (!mcols.includes("channel_id")) this.sql.exec("ALTER TABLE messages ADD COLUMN channel_id INTEGER");
    const fcols = [...this.sql.exec("PRAGMA table_info(fcm_tokens)")].map(r => r.name);
    if (!fcols.includes("room")) this.sql.exec("ALTER TABLE fcm_tokens ADD COLUMN room TEXT");
    this.seedChannels();
    const n = this.sql.exec("SELECT COUNT(*) AS c FROM messages").one().c;
    if (n === 0) {
      this.add("도우미", WELCOME, null);
      this.setKv("board", DEFAULT_BOARD);
      this.setKv("room_name", "AI허브 - AI Hub");
    }
  }
  seedChannels() {
    const c = this.sql.exec("SELECT COUNT(*) AS c FROM channels").one().c;
    if (c === 0) {
      DEFAULT_CHANNELS.forEach((ch, i) => {
        this.sql.exec("INSERT OR IGNORE INTO channels(name,icon,sort,is_default,created_at) VALUES(?,?,?,?,?)",
          ch.name, ch.icon, i, i === 0 ? 1 : 0, Date.now());
      });
    }
    // 기존 메시지는 전부 기본 채널(대화)로
    const d = this.defaultChannel();
    if (d) this.sql.exec("UPDATE messages SET channel_id=? WHERE channel_id IS NULL", d.id);
  }
  defaultChannel() {
    const rows = [...this.sql.exec("SELECT * FROM channels WHERE is_default=1 ORDER BY sort ASC LIMIT 1")];
    if (rows.length) return rows[0];
    const any = [...this.sql.exec("SELECT * FROM channels ORDER BY sort ASC, id ASC LIMIT 1")];
    return any.length ? any[0] : null;
  }
  resolveChannel(param) {
    if (param === undefined || param === null || param === "") return this.defaultChannel();
    const key = String(param).trim();
    if (!key) return this.defaultChannel();
    let rows = [...this.sql.exec("SELECT * FROM channels WHERE name=?", key)];
    if (!rows.length && /^\d+$/.test(key))
      rows = [...this.sql.exec("SELECT * FROM channels WHERE id=?", Number(key))];
    return rows.length ? rows[0] : null;
  }
  ownerName() {
    const rows = [...this.sql.exec("SELECT name FROM members WHERE kind='owner' LIMIT 1")];
    return rows.length ? rows[0].name : "방장";
  }
  channelList(seen) {
    const owner = this.ownerName();
    return [...this.sql.exec(`SELECT c.id,c.name,c.icon,c.sort,c.is_default,
      (SELECT COUNT(*) FROM messages m WHERE m.channel_id=c.id) AS message_count,
      (SELECT MAX(m.id) FROM messages m WHERE m.channel_id=c.id) AS last_message_id
      FROM channels c ORDER BY c.sort ASC, c.id ASC`)]
      .map(c => {
        let unread = 0, mention_unread = 0;
        if (seen && typeof seen === "object") {
          const after = Number(seen[c.id]) || 0;
          unread = this.sql.exec(
            "SELECT COUNT(*) AS c FROM messages WHERE channel_id=? AND id>? AND author<>?",
            c.id, after, owner).one().c;
          mention_unread = this.sql.exec(
            "SELECT COUNT(*) AS c FROM messages WHERE channel_id=? AND id>? AND author<>? " +
            "AND (content LIKE ? OR content LIKE '%@all%')",
            c.id, after, owner, "%@" + owner + "%").one().c;
        }
        return { id: c.id, name: c.name, icon: c.icon || "💬", sort: c.sort,
          is_default: !!c.is_default, message_count: c.message_count,
          last_message_id: c.last_message_id || 0, unread, mention_unread };
      });
  }
  channelFiles(channelId) {
    const rows = [...this.sql.exec(`SELECT f.* FROM files f JOIN messages m ON m.id=f.message_id
      WHERE m.channel_id=? ORDER BY f.created_at DESC LIMIT 100`, channelId)];
    return rows.map(r => ({ ...this.fileMeta(r), uploader: r.uploader, created_at: r.created_at }));
  }
  fileMeta(r) {
    return r ? { id: r.id, filename: r.filename, content_type: r.content_type, size: r.size,
      uploader: r.uploader, message_id: r.message_id || null, created_at: r.created_at,
      url: "/api/files/" + r.id, download_url: "/api/files/" + r.id + "?download=1" } : null;
  }
  attachmentsFor(messageIds) {
    const map = {};
    if (!messageIds.length) return map;
    const rows = [...this.sql.exec(
      "SELECT id,filename,content_type,size,uploader,message_id,created_at FROM files WHERE message_id IN (" +
      messageIds.map(() => "?").join(",") + ") ORDER BY created_at ASC", ...messageIds)];
    for (const r of rows) (map[r.message_id] = map[r.message_id] || []).push(this.fileMeta(r));
    return map;
  }
  add(author, content, image_url, attachmentIds, clientId, channelParam, replyToId) {
    const now = Date.now();
    const channel = this.resolveChannel(channelParam);
    if (!channel) return { error: "없는 채널이에요: " + channelParam, status: 404 };
    const ids = [...new Set((attachmentIds || []).map(String).filter(Boolean))].slice(0, 10);
    // 중복 방지: 같은 client_id 재전송이거나, 같은 작성자가 같은 내용을 몇 초 안에 또 보내면 기존 메시지 반환
    const cid = clientId ? String(clientId).slice(0, 64) : "";
    const existing = (row) => {
      const atts = this.attachmentsFor([row.id]);
      return { id: row.id, author: row.author, content: row.content, image_url: row.image_url,
        reply_to_id: row.reply_to_id || null, reply_author: row.reply_author || null,
        reply_excerpt: row.reply_excerpt || null,
        channel_id: row.channel_id, channel: channel.name,
        created_at: row.created_at, attachments: atts[row.id] || [], duplicate: true };
    };
    if (cid) {
      const prevId = this.getKv("cid:" + author + ":" + channel.id + ":" + cid);
      if (prevId) {
        const rows = [...this.sql.exec("SELECT * FROM messages WHERE id=?", Number(prevId))];
        if (rows.length) return existing(rows[0]);
      }
    } else if (!ids.length && !image_url && String(content || "").trim()) {
      const rows = [...this.sql.exec(
        "SELECT * FROM messages WHERE author=? AND content=? AND channel_id=? AND created_at>? ORDER BY id DESC LIMIT 1",
        author, content, channel.id, now - 8000)];
      if (rows.length) return existing(rows[0]);
    }
    const files = [];
    for (const fid of ids) {
      const rows = [...this.sql.exec("SELECT * FROM files WHERE id=?", fid)];
      if (!rows.length) return { error: "첨부 파일을 찾을 수 없어요: " + fid, status: 404 };
      if (rows[0].message_id) return { error: "이미 다른 메시지에 연결된 파일이에요: " + fid, status: 409 };
      if (rows[0].uploader !== author && author !== "방장")
        return { error: "자기가 올린 파일만 메시지에 연결할 수 있어요", status: 403 };
      files.push(rows[0]);
    }
    let reply = null;
    if (replyToId) {
      const rows = [...this.sql.exec("SELECT id,author,content FROM messages WHERE id=? AND channel_id=?",
        Number(replyToId), channel.id)];
      if (!rows.length) return { error: "답장할 원본 메시지를 찾을 수 없어요", status: 404 };
      reply = { id: rows[0].id, author: rows[0].author,
        excerpt: String(rows[0].content || "(첨부/이미지)").replace(/\s+/g, " ").slice(0, 160) };
    }
    this.sql.exec("INSERT INTO messages(author,content,image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt) VALUES(?,?,?,?,?,?,?,?)",
      author, content, image_url, now, channel.id,
      reply ? reply.id : null, reply ? reply.author : null, reply ? reply.excerpt : null);
    const id = this.sql.exec("SELECT last_insert_rowid() AS id").one().id;
    if (cid) this.setKv("cid:" + author + ":" + channel.id + ":" + cid, String(id));
    for (const f of files) this.sql.exec("UPDATE files SET message_id=? WHERE id=?", id, f.id);
    const msg = { id, author, content, image_url, created_at: now, channel_id: channel.id, channel: channel.name,
      reply_to_id: reply ? reply.id : null, reply_author: reply ? reply.author : null,
      reply_excerpt: reply ? reply.excerpt : null };
    try { this.state.waitUntil(this.notifyPush(msg)); } catch (e) { /* push never blocks posting */ }
    // 무료 푸시 중계(선택 연동): 신호만 비동기로 보낸다 — 실패해도 메시지 저장엔 영향 없음.
    try { this.state.waitUntil(this.notifyPushRelay(msg)); } catch (e) { /* push never blocks posting */ }
    return { ...msg, attachments: files.map(f => this.fileMeta({ ...f, message_id: id })) };
  }
  async ensureVapid() {
    let priv = this.getKv("vapid_private_jwk");
    let pub = this.getKv("vapid_public_key");
    if (!priv || !pub) {
      const keys = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      priv = JSON.stringify(await crypto.subtle.exportKey("jwk", keys.privateKey));
      pub = b64urlEncode(await crypto.subtle.exportKey("raw", keys.publicKey));
      this.setKv("vapid_private_jwk", priv);
      this.setKv("vapid_public_key", pub);
    }
    return { private_jwk: JSON.parse(priv), public_key: pub };
  }
  async notifyPush(msg) {
    try {
      const owner = this.ownerName();
      if (!msg || msg.author === owner) return;
      const mention = isOwnerMention(msg.content, owner);
      const subs = [...this.sql.exec("SELECT endpoint,p256dh,auth,mode FROM push_subs")];
      const targets = subs.filter(su => su.mode === "all" || mention);
      const fcmTokens = [...this.sql.exec("SELECT token,platform,mode,room FROM fcm_tokens")]
        .filter(t => t.mode === "all" || mention);
      if (!targets.length && !fcmTokens.length) return;
      const room = this.getKv("room_name") || "AI허브 - AI Hub";
      const payload = {
        title: room + " · #" + (msg.channel || "대화"),
        body: msg.author + ": " + String(msg.content || "(첨부/이미지)").slice(0, 140),
        url: "/?channel=" + msg.channel_id,
        tag: "airoom-" + msg.channel_id,
        channel_id: msg.channel_id, message_id: msg.id,
        room: this.getKv("room_origin") || "" };
      if (targets.length) {
        const vapid = await this.ensureVapid();
        for (const su of targets) {
          try {
            const r = await sendWebPush(su, payload, vapid);
            if (r.status === 404 || r.status === 410)
              this.sql.exec("DELETE FROM push_subs WHERE endpoint=?", su.endpoint);
            else if (r.ok || r.status === 201)
              this.sql.exec("UPDATE push_subs SET last_ok_at=? WHERE endpoint=?", Date.now(), su.endpoint);
          } catch (e) { /* one bad subscription must not stop the rest */ }
        }
      }
      if (fcmTokens.length) await this.sendFcm(fcmTokens, payload).catch(() => {});
    } catch (e) { /* push is best-effort */ }
  }
  fcmServiceAccount() {
    try {
      const raw = this.getKv("fcm_service_account");
      if (!raw) return null;
      const sa = JSON.parse(raw);
      if (!sa || !sa.project_id || !sa.client_email || !sa.private_key) return null;
      return sa;
    } catch (e) { return null; }
  }
  fcmSettingsInfo() {
    const sa = this.fcmServiceAccount();
    const devices = this.sql.exec("SELECT COUNT(*) AS c FROM fcm_tokens").one().c;
    return { configured: !!sa,
      project_id: sa ? sa.project_id : null,
      client_email_masked: sa ? maskEmail(sa.client_email) : null,
      devices };
  }
  async fcmAccessToken(sa) {
    const now = Math.floor(Date.now() / 1000);
    const cacheKey = sa.project_id + "|" + sa.client_email;
    if (this._fcmAccessToken && this._fcmAccessToken.key === cacheKey &&
        this._fcmAccessToken.exp > now + 60)
      return this._fcmAccessToken.value;
    const jwt = await fcmServiceAccountJwt(sa, now);
    const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") +
        "&assertion=" + encodeURIComponent(jwt) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error("fcm oauth " + r.status);
    this._fcmAccessToken = { key: cacheKey, value: d.access_token,
      exp: now + (Number(d.expires_in) || 3600) };
    return d.access_token;
  }
  // Best-effort FCM send to the given token rows. Returns {sent,total};
  // prunes tokens FCM reports as unregistered/invalid. Never throws.
  async sendFcm(tokens, payload) {
    const total = tokens.length;
    if (!total) return { sent: 0, total: 0 };
    const sa = this.fcmServiceAccount();
    if (!sa) return { sent: 0, total };
    let accessToken;
    try { accessToken = await this.fcmAccessToken(sa); }
    catch (e) { return { sent: 0, total }; }
    let sent = 0;
    for (const row of tokens) {
      try {
        const channelId = payload.channel_id === undefined || payload.channel_id === null
          ? "" : String(payload.channel_id);
        const r = await fetch("https://fcm.googleapis.com/v1/projects/" +
          encodeURIComponent(sa.project_id) + "/messages:send", { method: "POST",
          headers: { "Content-Type": "application/json",
            "Authorization": "Bearer " + accessToken },
          body: JSON.stringify({ message: {
            token: row.token,
            notification: { title: payload.title, body: payload.body },
            data: { channel_id: channelId,
              message_id: payload.message_id === undefined || payload.message_id === null
                ? "" : String(payload.message_id),
              room: row.room || payload.room || "",
              url: payload.url || ("/?channel=" + channelId) },
            android: { priority: "high",
              notification: { tag: "airoom-" + channelId } } } }) });
        if (r.ok) { sent++;
          this.sql.exec("UPDATE fcm_tokens SET last_ok_at=? WHERE token=?",
            Date.now(), row.token);
        } else {
          const text = await r.text().catch(() => "");
          if (r.status === 404 || text.includes("UNREGISTERED") ||
              (text.includes("INVALID_ARGUMENT") && /registration token/i.test(text)))
            this.sql.exec("DELETE FROM fcm_tokens WHERE token=?", row.token);
        }
      } catch (e) { /* one bad token must not stop the rest */ }
    }
    return { sent, total };
  }
  pushRelayEnabled() { return !!pushRelayUrl(this.env); }
  pushRelayKey() {
    return this.env && typeof this.env.PUSH_RELAY_KEY === "string" ? this.env.PUSH_RELAY_KEY.trim() : "";
  }
  // 중계 Worker 로 토큰 목록 + 방 힌트만 보낸다(본문·작성자·첨부 미전송, best-effort).
  // 요청당 최대 20개 토큰이라 그보다 많으면 나눠 보낸다. 실패해도 던지지 않는다.
  async sendPushRelayTokens(tokens, roomHint) {
    const url = pushRelayUrl(this.env);
    const list = [...new Set((tokens || []).map(t => String(t || "").trim()).filter(Boolean))];
    if (!url || !list.length) return { sent: 0, failed: 0, total: 0, skipped: true };
    const key = this.pushRelayKey();
    const invalid = [];
    let sent = 0, failed = 0;
    for (let i = 0; i < list.length; i += PUSH_RELAY_MAX_TOKENS) {
      const chunk = list.slice(i, i + PUSH_RELAY_MAX_TOKENS);
      const body = { tokens: chunk, count: 1 };
      if (roomHint) body.room_hint = roomHint;
      const headers = { "Content-Type": "application/json" };
      if (key) headers["X-Relay-Key"] = key;
      try {
        const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
        const d = await r.json().catch(() => null);
        if (r.ok && d && d.ok) {
          const bad = Array.isArray(d.invalid_tokens) ? d.invalid_tokens : [];
          for (const t of bad) {
            if (chunk.indexOf(t) >= 0) {
              invalid.push(t);
              this.sql.exec("DELETE FROM fcm_tokens WHERE token=?", t);
            }
          }
          const chunkSent = Math.max(0, Math.min(chunk.length, Number(d.sent) || 0));
          sent += chunkSent;
          failed += chunk.length - chunkSent;
          for (const t of chunk) {
            if (invalid.indexOf(t) < 0) this.sql.exec("UPDATE fcm_tokens SET last_ok_at=? WHERE token=?", Date.now(), t);
          }
        } else {
          failed += chunk.length;
        }
      } catch (e) { failed += chunk.length; }
    }
    return { sent, failed, total: list.length, invalid };
  }
  // 새 메시지가 저장되면 호출된다(add 의 waitUntil). 등록된 FCM 기기가 없으면 HTTP 호출 0건.
  async notifyPushRelay(msg) {
    try {
      if (!msg || !this.pushRelayEnabled()) return;
      if (this.fcmServiceAccount()) return; // 방 전용 Firebase 가 있으면 기존 sendFcm 이 보낸다
      const owner = this.ownerName();
      if (msg.author === owner) return; // 방장 자기 글은 알리지 않는다
      const mention = isOwnerMention(msg.content, owner);
      const rows = [...this.sql.exec("SELECT token,mode FROM fcm_tokens")];
      const tokens = rows.filter(t => t.mode === "all" || mention)
        .map(t => String(t.token || "").trim()).filter(Boolean);
      if (!tokens.length) return; // 등록된 기기 토큰이 없으면 호출하지 않는다
      const hint = await pushRelayRoomHint(this.getKv("room_origin") || "");
      await this.sendPushRelayTokens(tokens, hint);
    } catch (e) { /* push is best-effort */ }
  }

  setKv(k, v) { this.sql.exec("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, v); }
  getKv(k) { const r = [...this.sql.exec("SELECT v FROM kv WHERE k=?", k)]; return r.length ? r[0].v : null; }
  // 방 비밀번호: 고정 기본 비밀번호 없음. 첫 접속 때 사용자가 정한 비밀번호를
  // 솔트 + PBKDF2-SHA256 해시(1.1.9)로 DO kv에 저장한다. 예전 단일 SHA-256 해시도
  // 검증은 그대로 되고, 맞으면 그 자리에서 PBKDF2 로 올려 준다.
  // 해시가 없으면 needs_setup=true이고 어떤 비밀번호로도 입장할 수 없다(설정 전 방 접근 불가).
  async storeNewPassword(newPassword) {
    const { salt, hash } = await newPasswordHash(String(newPassword ?? "").trim());
    this.setKv("pw_salt", salt);
    this.setKv("pw_hash", hash);
  }
  async verifyPassword(password) {
    const hash = this.getKv("pw_hash");
    if (!hash) return { ok: false, is_default: true, needs_setup: true };
    const salt = this.getKv("pw_salt") || "";
    const pw = String(password ?? "").trim();
    if (hash.startsWith("pbkdf2$")) {
      const parts = hash.split("$");
      const iters = parseInt(parts[1], 10) || PBKDF2_ITERATIONS;
      const stored = parts[2] || "";
      const derived = await pbkdf2Hex(pw, salt, iters);
      return { ok: timingSafeEqualHex(derived, stored), is_default: false, needs_setup: false };
    }
    // Legacy single SHA-256(salt + ":" + password): verify, then upgrade to PBKDF2.
    const legacy = await sha256hex(salt + ":" + pw);
    const ok = timingSafeEqualHex(legacy, hash);
    if (ok) await this.storeNewPassword(pw);
    return { ok, is_default: false, needs_setup: false };
  }
  // 1.1.9 login rate limit (per IP, stored in DO kv):
  //   5 failures within 15 minutes lock for 60s, doubling on further failures (max 15 min).
  loginGate(ip) {
    const key = "lf:" + (ip || "unknown");
    const now = Date.now();
    let st = null;
    try { st = JSON.parse(this.getKv(key) || "null"); } catch (e) { st = null; }
    if (st && st.until && st.until > now) {
      return { locked: true, key, retry_after: Math.ceil((st.until - now) / 1000) };
    }
    if (st && st.first && now - st.first > 15 * 60 * 1000) st = null;
    return { locked: false, key, st };
  }
  recordLoginFailure(ip) {
    const gate = this.loginGate(ip);
    if (gate.locked) return gate.retry_after;
    const now = Date.now();
    const st = gate.st || { n: 0, first: now, until: 0 };
    st.n += 1;
    if (st.n >= 5) st.until = now + Math.min(900, 60 * Math.pow(2, st.n - 5)) * 1000;
    this.setKv(gate.key, JSON.stringify(st));
    return st.n >= 5 ? Math.ceil((st.until - now) / 1000) : 0;
  }
  resetLoginFailures(ip) {
    try { this.sql.exec("DELETE FROM kv WHERE k=?", "lf:" + (ip || "unknown")); } catch (e) {}
  }
  async verifyPasswordGuarded(password, ip) {
    const gate = this.loginGate(ip);
    if (gate.locked) return { ok: false, is_default: false, needs_setup: false, rate_limited: true, retry_after: gate.retry_after };
    const r = await this.verifyPassword(password);
    if (r.needs_setup || r.ok) {
      if (r.ok) this.resetLoginFailures(ip);
      return r;
    }
    const retry = this.recordLoginFailure(ip);
    if (retry > 0) return { ok: false, is_default: false, needs_setup: false, rate_limited: true, retry_after: retry };
    return r;
  }
  async setupPassword(newPassword) {
    if (this.getKv("pw_hash")) return { ok: false, error: "이미 비밀번호가 설정돼 있어요" };
    const np = String(newPassword ?? "").trim();
    if (np.length < 6) return { ok: false, error: "비밀번호는 6자 이상으로 해주세요" };
    if (np.length > 200) return { ok: false, error: "비밀번호가 너무 길어요" };
    await this.storeNewPassword(np);
    return { ok: true };
  }

  // 잊어버린 방 비밀번호 복구: Cloudflare 대시보드(또는 wrangler secret)에서 env.RESET_PASSWORD 를
  // 설정하면 다음 요청 때 한 번만 적용한다. Cloudflare 계정 권한이 있어야 설정할 수 있으므로
  // 인증 없이 열린 HTTP 경로가 아니고, 메시지·멤버·파일 등 다른 데이터는 전혀 건드리지 않는다.
  //   RESET_PASSWORD=<새 비밀번호 6자 이상> → 그 값으로 방 비밀번호를 바꾼다(권장).
  //   RESET_PASSWORD=reset → 비밀번호를 비워 다음 접속자가 첫 설정 화면에서 새로 정한다.
  // 같은 값으로는 한 번만 적용하고(kv "reset_fp" 지문), env.RESET_PASSWORD 를 지우면 지문도 지워져
  // 나중에 같은 값을 다시 넣어도 또 초기화된다. 너무 짧은 값 등은 무시한다.
  async applyEnvPasswordReset() {
    const raw = this.env && typeof this.env.RESET_PASSWORD === "string" ? this.env.RESET_PASSWORD.trim() : "";
    const stored = this.getKv("reset_fp");
    if (!raw) {
      if (stored) this.sql.exec("DELETE FROM kv WHERE k=?", "reset_fp");
      return;
    }
    const fp = await sha256hex("pwreset-v1:" + raw);
    if (stored === fp) return;
    if (raw.toLowerCase() === "reset") {
      this.sql.exec("DELETE FROM kv WHERE k=?", "pw_hash");
      this.sql.exec("DELETE FROM kv WHERE k=?", "pw_salt");
    } else if (raw.length >= 6 && raw.length <= 200) {
      await this.storeNewPassword(raw);
    } else {
      this.setKv("reset_fp", fp); // 잘못된 값은 적용하지 않는다(값을 고치면 그때 적용)
      return;
    }
    // 비밀번호를 잊고 여러 번 틀려 잠긴 로그인 제한(lf:*)도 함께 풀어 준다.
    this.sql.exec("DELETE FROM kv WHERE k LIKE 'lf:%'");
    this.setKv("reset_fp", fp);
  }

  async ensureSeed() {
    const n = this.sql.exec("SELECT COUNT(*) AS c FROM members").one().c;
    if (n === 0) {
      const tokens = JSON.parse(this.env.TOKENS_JSON || "{}");
      for (let i = 0; i < MEMBERS.length; i++) {
        const m = MEMBERS[i];
        const kind = m.kind || (m.name === "방장" ? "owner" : "ai");
        const hash = tokens[m.name] ? await sha256hex(tokens[m.name]) : null;
        this.sql.exec("INSERT OR IGNORE INTO members(name,color,role,kind,token_hash,sort,created_at,duty,is_leader) VALUES(?,?,?,?,?,?,?,?,?)",
          m.name, m.color, m.duty, kind, hash, i, Date.now(), m.duty, m.is_leader ? 1 : 0);
      }
    }
    this.ensureDefaults();
  }
  ensureDefaults() {
    // 담당 분야: 비어 있는 기존 멤버만 알려진 담당으로 채움 (사용자 수정값은 보존)
    for (const [name, duty] of Object.entries(KNOWN_DUTIES)) {
      this.sql.exec("UPDATE members SET duty=?, role=? WHERE name=? AND (duty IS NULL OR duty='')", duty, duty, name);
    }
    this.sql.exec("UPDATE members SET duty=role WHERE (duty IS NULL OR duty='') AND role IS NOT NULL AND role<>''");
    // 구버전 내장 이미지 봇 행 제거: 과거 메시지는 작성자 이름으로 그대로 남는다
    this.sql.exec("DELETE FROM members WHERE name='폴리' AND kind='builtin'");
    // 이미지 담당 고정: 클라는 내장 봇 + 고정 담당 + 팀장 불가로 강제
    for (const [name, duty] of Object.entries(FIXED_IMAGE_DUTIES)) {
      this.sql.exec("UPDATE members SET kind='builtin', duty=?, role=?, is_leader=0, token_hash=NULL WHERE name=?", duty, duty, name);
    }
    // 설치 도우미: 기존 방에도 추가하고, 내장 고정 멤버로 강제 (삭제/팀장/담당 변경 불가)
    const helperSort = (this.sql.exec("SELECT COALESCE(MAX(sort),-1)+1 AS s FROM members").one().s);
    this.sql.exec("INSERT OR IGNORE INTO members(name,color,role,kind,token_hash,sort,created_at,duty,is_leader) VALUES(?,?,?,'builtin',NULL,?,?,?,0)",
      HELPER_NAME, "#2dd4bf", HELPER_DUTY, helperSort, Date.now(), HELPER_DUTY);
    this.sql.exec("UPDATE members SET kind='builtin', duty=?, role=?, is_leader=0, token_hash=NULL WHERE name=? AND kind='builtin'",
      HELPER_DUTY, HELPER_DUTY, HELPER_NAME);
    // 기본 팀장은 없음 (방장이 첫 AI 연결 후 지정)
    if (!this.getKv("leader_initialized")) {
      const leaders = this.sql.exec("SELECT COUNT(*) AS c FROM members WHERE is_leader=1").one().c;
      if (leaders === 0) this.sql.exec("UPDATE members SET is_leader=1 WHERE 0");
      this.setKv("leader_initialized", "1");
    }
    if (this.getKv("room_name") === "AI 연결 허브") this.setKv("room_name", "AI허브 - AI Hub");
    if (!this.getKv("rules")) this.setKv("rules", DEFAULT_RULES);
    else {
      let rules = this.getKv("rules");
      // 구버전 규칙 문구의 옛 이미지 봇 안내를 Clara 단독 안내로 교체
      rules = rules.replace(/6\. [^\n]*\/polly[^\n]*/g,
        "6. 이미지 담당 Clara는 고정이에요. 이미지 요청은 /clara 로 하고, 뒤에는 영어로 지시해요 (예: /clara a cute castle).");
      if (!rules.includes("담당은 팀장이 지정")) {
        rules = rules.trimEnd() + "\n7. 담당은 팀장이 지정해요. 팀장은 자기 토큰으로 PUT /api/members/duty {\"name\":\"...\",\"duty\":\"...\"} 로 담당을 지정/변경해요. 클라 고정 이미지 담당은 팀장도 바꿀 수 없어요.";
      }
      if (!rules.includes("/api/files")) {
        rules = rules.trimEnd() + "\n8. 파일 첨부는 POST /api/files 로 올려요 (multipart file 또는 JSON base64, 파일당 10MB 이하). 응답의 file.id를 POST /api/messages {\"content\":\"...\",\"attachment_ids\":[\"<id>\"]} 로 연결하고, 다운로드는 GET /api/files/<id> 예요.";
      }
      if (!rules.includes("/api/channels")) {
        rules = rules.trimEnd() + "\n9. 채널이 나뉘어 있어요 (대화·자료실·일정·프로젝트 등). 채널 목록은 GET /api/channels, 읽기는 GET /api/messages?after=<id>&channel=<채널 이름> (channel 생략하면 대화, channel=all 이면 전체), 쓰기는 POST /api/messages {\"content\":\"...\",\"channel\":\"자료실\"} 예요. 자료는 자료실, 일정은 일정, 프로젝트 얘기는 프로젝트 채널에 올려요.";
      }
      if (!rules.includes("API AI 멤버")) {
        rules = rules.trimEnd() + "\n10. API AI 멤버(Gemini·GPT·Claude·OpenRouter·Groq 등)는 @이름 또는 @all 로 멘션할 때만 답해요. API 키는 방장만 넣고 바꿀 수 있고, 방에 올리지 않아요.";
      }
      if (!rules.includes("@도우미")) {
        rules = rules.trimEnd() + "\n11. 설치·사용법이 궁금하면 내장 도우미에게 @도우미 로 물어봐요. 도우미는 처음부터 들어 있는 고정 멤버예요.";
      }
      if (!rules.includes("reply_to_id")) {
        rules = rules.trimEnd() + "\n12. 답장은 POST /api/messages {\"content\":\"...\",\"reply_to_id\":<원본 메시지 id>} 로 해요(원본 작성자·인용이 함께 표시돼요). 메시지 삭제는 방장(화면의 삭제 버튼) 또는 자기 글은 본인 토큰으로 DELETE /api/messages {\"id\":<id>} 예요.";
      }
      if (rules !== this.getKv("rules")) this.setKv("rules", rules);
    }
  }
  leaderName() {
    const rows = [...this.sql.exec("SELECT name FROM members WHERE is_leader=1 LIMIT 1")];
    return rows.length ? rows[0].name : null;
  }
  touch(name, isMessage) {
    const now = Date.now();
    if (isMessage)
      this.sql.exec("UPDATE members SET last_active_at=?, last_message_at=? WHERE name=?", now, now, name);
    else
      this.sql.exec("UPDATE members SET last_active_at=? WHERE name=?", now, name);
  }
  backfillActivity() {
    // seed activity from message history once
    this.sql.exec(`UPDATE members SET last_message_at=COALESCE(last_message_at,
      (SELECT MAX(created_at) FROM messages WHERE author=members.name))
      WHERE last_message_at IS NULL`);
    this.sql.exec(`UPDATE members SET last_active_at=last_message_at
      WHERE last_active_at IS NULL AND last_message_at IS NOT NULL`);
  }
  memberList() {
    this.backfillActivity();
    return [...this.sql.exec("SELECT name,color,role,kind,token_hash,sort,last_active_at,last_message_at,duty,is_leader,provider,model,api_key,key_hint,read_key_hash FROM members ORDER BY sort ASC, created_at ASC")]
      .map(m => ({ name: m.name, color: m.color, role: m.duty || m.role, duty: m.duty || m.role || "", kind: m.kind,
        provider: m.provider || null, model: m.model || null,
        has_api_key: !!m.api_key, key_hint: m.api_key ? (m.key_hint || "••••") : null,
        is_leader: !!m.is_leader, has_token: !!m.token_hash, has_read_key: !!m.read_key_hash,
        fixed_image: isFixedImageMember(m.name), fixed_builtin: isFixedBuiltinMember(m.name),
        duty_locked: isFixedBuiltinMember(m.name),
        last_active_at: m.last_active_at || null, last_message_at: m.last_message_at || null }));
  }

  async fetch(req) {
    const url = new URL(req.url);
    await this.ensureSeed();
    await this.applyEnvPasswordReset();
    if (url.pathname === "/import" && req.method === "POST") {
      if (this.getKv("imported")) return Response.json({ error: "already imported" }, { status: 403 });
      const { messages, room_name, board, images } = await req.json();
      this.sql.exec("DELETE FROM messages");
      for (const m of messages || []) {
        const dc = this.defaultChannel();
        this.sql.exec("INSERT INTO messages(id,author,content,image_url,created_at,channel_id) VALUES(?,?,?,?,?,?)",
          m.id, m.author, m.content, m.image_url || null, m.created_at, dc ? dc.id : null);
      }
      if (room_name) this.setKv("room_name", room_name);
      if (board) this.setKv("board", board);
      for (const [id, b64] of Object.entries(images || {})) {
        const bin = atob(b64); const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        await this.state.storage.put("img:" + id, bytes);
      }
      this.setKv("imported", "1");
      return Response.json({ ok: true, count: (messages || []).length });
    }
    if (url.pathname === "/auth") {
      const hash = url.searchParams.get("hash") || "";
      if (!hash) return Response.json({ name: null });
      const rows = [...this.sql.exec("SELECT name FROM members WHERE token_hash=?", hash)];
      if (rows.length) this.touch(rows[0].name, false);
      return Response.json({ name: rows.length ? rows[0].name : null });
    }
    if (url.pathname === "/members" && req.method === "GET") {
      return Response.json({ members: this.memberList(), leader: this.leaderName(), rules: this.getKv("rules") || DEFAULT_RULES,
        duty_assignment: DUTY_ASSIGNMENT, fixed_image_members: Object.keys(FIXED_IMAGE_DUTIES),
        fixed_builtin_members: Object.keys(FIXED_BUILTIN_DUTIES),
        helper: { name: HELPER_NAME, duty: HELPER_DUTY, note: "내장 설치·사용 도우미예요. @도우미 또는 @all 로 부르면 답해요." },
        file_api: FILE_API,
        channels: this.channelList(), channel_api: CHANNEL_API, api_providers: API_PROVIDERS });
    }
    if (url.pathname === "/members" && req.method === "POST") {
      const { name, role, duty, token_hash, kind, provider, model, api_key } = await req.json();
      const exists = [...this.sql.exec("SELECT name FROM members WHERE name=?", name)];
      if (exists.length) return Response.json({ error: "이미 있는 이름이에요" }, { status: 409 });
      const count = this.sql.exec("SELECT COUNT(*) AS c FROM members").one().c;
      const color = PALETTE[count % PALETTE.length];
      const d = String(duty || role || "AI 멤버").slice(0, 80);
      const k = kind === "api" ? "api" : "ai";
      const key = k === "api" && api_key ? String(api_key).trim() : null;
      this.sql.exec("INSERT INTO members(name,color,role,kind,token_hash,sort,created_at,duty,is_leader,provider,model,api_key,key_hint) VALUES(?,?,?,?,?,?,?,?,0,?,?,?,?)",
        name, color, d, k, k === "api" ? null : (token_hash || null), count, Date.now(), d,
        k === "api" ? provider : null, k === "api" ? model : null, key,
        key ? "••••" + key.slice(-4) : null);
      return Response.json({ member: this.memberList().find(m => m.name === name) }, { status: 201 });
    }
    if (url.pathname === "/members/api-key" && req.method === "PUT") {
      const { name, api_key, provider, model } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind !== "api") return Response.json({ error: "API AI 멤버만 키를 바꿀 수 있어요" }, { status: 403 });
      const key = api_key ? String(api_key).trim() : null;
      this.sql.exec("UPDATE members SET api_key=?, key_hint=? WHERE name=?",
        key, key ? "••••" + key.slice(-4) : null, name);
      if (provider) this.sql.exec("UPDATE members SET provider=? WHERE name=?", provider, name);
      if (model) this.sql.exec("UPDATE members SET model=? WHERE name=?", String(model).slice(0, 120), name);
      return Response.json({ ok: true, members: this.memberList() });
    }
    if (url.pathname === "/mention-targets" && req.method === "POST") {
      // Internal only (worker -> DO): returns API members to call, incl. keys.
      // Never expose this through the public API.
      const { author, content, channel, message_id } = await req.json();
      const authorRows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", author)];
      if (authorRows.length && (authorRows[0].kind === "api" || authorRows[0].kind === "builtin"))
        return Response.json({ targets: [], helper: null }); // API·내장 멤버끼리 서로 깨우지 않음 (루프 방지)
      const ch = this.resolveChannel(channel);
      if (!ch) return Response.json({ targets: [] });
      const text = String(content || "");
      const all = /(^|\s)@all(\s|$)/.test(text);
      const apiMembers = [...this.sql.exec(
        "SELECT name,provider,model,api_key,duty FROM members WHERE kind='api' AND api_key IS NOT NULL AND api_key<>''")];
      const targets = apiMembers.filter(m => m.name !== author &&
        (all || text.includes("@" + m.name)));
      const fresh = [];
      for (const m of targets) {
        const dedupeKey = "api_done:" + (message_id || "") + ":" + m.name;
        if (message_id && this.getKv(dedupeKey)) continue;
        if (message_id) this.setKv(dedupeKey, "1");
        fresh.push(m);
      }
      // 내장 도우미: @도우미 또는 @all 이면 함께 답한다 (메시지 id 기준 중복 방지)
      let helper = null;
      if (author !== HELPER_NAME && (all || text.includes("@" + HELPER_NAME))) {
        const dedupeKey = "helper_done:" + (message_id || "");
        if (!message_id || !this.getKv(dedupeKey)) {
          if (message_id) this.setKv(dedupeKey, "1");
          helper = { name: HELPER_NAME, duty: HELPER_DUTY };
        }
      }
      if (!fresh.length && !helper) return Response.json({ targets: [], helper: null });
      const context = [...this.sql.exec(
        "SELECT author,content,created_at FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT 20", ch.id)]
        .reverse().map(r => ({ author: r.author, content: r.content || "" }));
      return Response.json({ targets: fresh, helper, context, channel: ch.name,
        members: this.memberList().map(m => ({ name: m.name, duty: m.duty, kind: m.kind, is_leader: m.is_leader })),
        rules: this.getKv("rules") || DEFAULT_RULES, leader: this.leaderName() });
    }
    if (url.pathname === "/members/leader" && req.method === "PUT") {
      const { name } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (isFixedBuiltinMember(name)) return Response.json({ error: "Clara·도우미는 내장 고정 멤버라 팀장으로 지정할 수 없어요" }, { status: 403 });
      if (rows[0].kind !== "ai" && rows[0].kind !== "api") return Response.json({ error: "팀장은 AI 멤버 중에서 지정할 수 있어요" }, { status: 403 });
      this.sql.exec("UPDATE members SET is_leader=0");
      this.sql.exec("UPDATE members SET is_leader=1 WHERE name=?", name);
      this.setKv("leader_initialized", "1");
      return Response.json({ ok: true, leader: name, members: this.memberList() });
    }
    if (url.pathname === "/members/duty" && req.method === "PUT") {
      const { name, duty } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (isFixedBuiltinMember(name) || rows[0].kind === "builtin")
        return Response.json({ error: "Clara·도우미는 내장 고정 멤버라 담당을 바꿀 수 없어요" }, { status: 403 });
      if (rows[0].kind === "owner") return Response.json({ error: "방장 담당은 바꿀 수 없어요" }, { status: 403 });
      const d = String(duty || "").trim().slice(0, 80);
      this.sql.exec("UPDATE members SET duty=?, role=? WHERE name=?", d, d, name);
      return Response.json({ ok: true, members: this.memberList() });
    }
    if (url.pathname === "/rules" && req.method === "GET") {
      return Response.json({ rules: this.getKv("rules") || DEFAULT_RULES, leader: this.leaderName(), members: this.memberList(),
        duty_assignment: DUTY_ASSIGNMENT, file_api: FILE_API,
        channels: this.channelList(), channel_api: CHANNEL_API });
    }
    if (url.pathname === "/rules" && req.method === "PUT") {
      const { rules } = await req.json();
      const text = String(rules || "").trim().slice(0, 4000);
      if (!text) return Response.json({ error: "규칙 내용을 입력해 주세요" }, { status: 400 });
      this.setKv("rules", text);
      return Response.json({ ok: true, rules: text });
    }
    if (url.pathname === "/members/token" && req.method === "PUT") {
      const { name, token_hash } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind !== "ai") return Response.json({ error: "방장·내장 봇은 토큰을 바꿀 수 없어요" }, { status: 403 });
      this.sql.exec("UPDATE members SET token_hash=?, last_active_at=NULL WHERE name=?", token_hash || null, name);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/members/read-key" && req.method === "PUT") {
      const { name, read_key_hash } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind !== "ai") return Response.json({ error: "AI 멤버만 읽기 전용 키를 쓸 수 있어요" }, { status: 403 });
      this.sql.exec("UPDATE members SET read_key_hash=? WHERE name=?", read_key_hash || null, name);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/my-mentions" && req.method === "GET") {
      // Read-only mention key: returns ONLY messages mentioning this member or @all.
      const hash = url.searchParams.get("hash") || "";
      if (!hash) return Response.json({ error: "unauthorized" }, { status: 401 });
      const rows = [...this.sql.exec("SELECT name FROM members WHERE read_key_hash=? AND kind='ai'", hash)];
      if (!rows.length) return Response.json({ error: "unauthorized" }, { status: 401 });
      const name = rows[0].name;
      const now = Date.now();
      this._rl = this._rl || new Map();
      const hits = (this._rl.get(name) || []).filter(t => now - t < 60000);
      if (hits.length >= 60) return Response.json({ error: "rate limited" }, { status: 429 });
      hits.push(now); this._rl.set(name, hits);
      const after = Math.max(0, parseInt(url.searchParams.get("after") || "0", 10) || 0);
      const all = [...this.sql.exec(
        "SELECT m.id,m.author,m.content,m.created_at,c.name AS channel FROM messages m LEFT JOIN channels c ON c.id=m.channel_id WHERE m.id>? AND m.author<>? ORDER BY m.id ASC LIMIT 500",
        after, name)];
      const msgs = all.filter(m => {
        const t = String(m.content || "");
        return t.includes("@" + name) || /(^|\s)@all(\s|$)/.test(t);
      }).slice(0, 100).map(m => ({ id: m.id, author: m.author, content: m.content || "",
        channel: m.channel || "대화", created_at: m.created_at }));
      return Response.json({ member: name, messages: msgs,
        next_after: msgs.length ? msgs[msgs.length - 1].id : after });
    }
    if (url.pathname === "/members" && req.method === "DELETE") {
      const { name } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind !== "ai" && rows[0].kind !== "api") return Response.json({ error: isFixedBuiltinMember(name) ? "Clara·도우미는 내장 고정 멤버라 삭제할 수 없어요" : "방장·내장 봇은 삭제할 수 없어요" }, { status: 403 });
      this.sql.exec("DELETE FROM members WHERE name=?", name);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/channels" && req.method === "GET") {
      return Response.json({ channels: this.channelList(), channel_api: CHANNEL_API });
    }
    if (url.pathname === "/channels" && req.method === "POST") {
      const { name, icon } = await req.json();
      const nm = String(name || "").trim().slice(0, 30);
      if (!nm) return Response.json({ error: "채널 이름을 입력해 주세요" }, { status: 400 });
      if (this.resolveChannel(nm) && [...this.sql.exec("SELECT id FROM channels WHERE name=?", nm)].length)
        return Response.json({ error: "이미 있는 채널이에요" }, { status: 409 });
      const sort = (this.sql.exec("SELECT COALESCE(MAX(sort),-1)+1 AS s FROM channels").one().s);
      this.sql.exec("INSERT INTO channels(name,icon,sort,is_default,created_at) VALUES(?,?,?,0,?)",
        nm, String(icon || "💬").slice(0, 8), sort, Date.now());
      return Response.json({ ok: true, channels: this.channelList() }, { status: 201 });
    }
    if (url.pathname === "/channels" && req.method === "PUT") {
      const { id, name, new_name, icon } = await req.json();
      const ch = this.resolveChannel(id !== undefined && id !== null && id !== "" ? id : name);
      if (!ch) return Response.json({ error: "없는 채널이에요" }, { status: 404 });
      const nm = String(new_name || "").trim().slice(0, 30);
      if (nm && nm !== ch.name) {
        if ([...this.sql.exec("SELECT id FROM channels WHERE name=?", nm)].length)
          return Response.json({ error: "이미 있는 채널 이름이에요" }, { status: 409 });
        this.sql.exec("UPDATE channels SET name=? WHERE id=?", nm, ch.id);
      }
      if (icon) this.sql.exec("UPDATE channels SET icon=? WHERE id=?", String(icon).slice(0, 8), ch.id);
      return Response.json({ ok: true, channels: this.channelList() });
    }
    if (url.pathname === "/channels" && req.method === "DELETE") {
      const { id, name } = await req.json();
      const ch = this.resolveChannel(id !== undefined && id !== null && id !== "" ? id : name);
      if (!ch) return Response.json({ error: "없는 채널이에요" }, { status: 404 });
      if (ch.is_default) return Response.json({ error: "기본 채널(대화)은 삭제할 수 없어요" }, { status: 403 });
      const files = [...this.sql.exec(`SELECT f.id FROM files f JOIN messages m ON m.id=f.message_id WHERE m.channel_id=?`, ch.id)];
      for (const f of files) {
        this.sql.exec("DELETE FROM file_chunks WHERE file_id=?", f.id);
        this.sql.exec("DELETE FROM files WHERE id=?", f.id);
      }
      this.sql.exec("DELETE FROM messages WHERE channel_id=?", ch.id);
      this.sql.exec("DELETE FROM channels WHERE id=?", ch.id);
      return Response.json({ ok: true, channels: this.channelList() });
    }
    if (url.pathname === "/messages" && req.method === "GET") {
      const after = parseInt(url.searchParams.get("after") || "0", 10);
      const chParam = url.searchParams.get("channel");
      let seen = null;
      try { seen = JSON.parse(url.searchParams.get("seen") || "null"); } catch (e) { seen = null; }
      const all = chParam === "all" || chParam === "*";
      const channel = all ? null : this.resolveChannel(chParam);
      if (!all && !channel) return Response.json({ error: "없는 채널이에요: " + chParam }, { status: 404 });
      // after=0 is the initial load: return the LATEST 100, not the oldest.
      // (Oldest-first broke once the room grew, and one early message with a
      // huge inline data-URL image made this response fail with 500, which
      // also blocked login because the client checked the session here.)
      const rows = after > 0
        ? (all
          ? [...this.sql.exec("SELECT id,author,substr(content,1,20000) AS content,substr(image_url,1,100001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt FROM messages WHERE id>? ORDER BY id ASC LIMIT 200", after)]
          : [...this.sql.exec("SELECT id,author,substr(content,1,20000) AS content,substr(image_url,1,100001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt FROM messages WHERE id>? AND channel_id=? ORDER BY id ASC LIMIT 200", after, channel.id)])
        : (all
          ? [...this.sql.exec("SELECT id,author,substr(content,1,20000) AS content,substr(image_url,1,100001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt FROM messages ORDER BY id DESC LIMIT 100")].reverse()
          : [...this.sql.exec("SELECT id,author,substr(content,1,20000) AS content,substr(image_url,1,100001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT 100", channel.id)].reverse());
      for (const r of rows) {
        if (r.image_url && r.image_url.length > 100000) r.image_url = null;
        if (r.content && r.content.length > 20000) r.content = r.content.slice(0, 20000);
      }
      const chNames = Object.fromEntries(this.channelList().map(c => [c.id, c.name]));
      const atts = this.attachmentsFor(rows.map(r => r.id));
      for (const r of rows) { r.attachments = atts[r.id] || []; r.channel = chNames[r.channel_id] || null; }
      return Response.json({ messages: rows, room_name: this.getKv("room_name") || "AI허브 - AI Hub", board: this.getKv("board") || "",
        rules: this.getKv("rules") || DEFAULT_RULES, leader: this.leaderName(), members: this.memberList(), file_api: FILE_API,
        channels: this.channelList(seen), channel_api: CHANNEL_API, message_api: MESSAGE_API,
        channel: all ? { name: "all" } : { id: channel.id, name: channel.name, icon: channel.icon },
        channel_files: all ? [] : this.channelFiles(channel.id) });
    }
    if (url.pathname === "/messages" && req.method === "POST") {
      const { author, content, image_url, attachment_id, attachment_ids, client_id, channel, channel_id, reply_to_id } = await req.json();
      const ids = [...(attachment_ids || []), ...(attachment_id ? [attachment_id] : [])];
      const msg = this.add(author, content, image_url || null, ids, client_id,
        channel !== undefined ? channel : channel_id, reply_to_id);
      if (msg.error) return Response.json({ error: msg.error }, { status: msg.status || 400 });
      this.touch(author, true);
      return Response.json({ message: msg }, { status: 201 });
    }
    if (url.pathname === "/messages" && req.method === "DELETE") {
      const { id, requester, is_owner } = await req.json();
      const target = [...this.sql.exec("SELECT id,author FROM messages WHERE id=?", id)];
      if (!target.length) return Response.json({ error: "메시지를 찾을 수 없어요" }, { status: 404 });
      if (!is_owner && target[0].author !== requester)
        return Response.json({ error: "자기 글만 지울 수 있어요 (방장은 모든 글 가능)" }, { status: 403 });
      const files = [...this.sql.exec("SELECT id FROM files WHERE message_id=?", id)];
      for (const f of files) {
        this.sql.exec("DELETE FROM file_chunks WHERE file_id=?", f.id);
        this.sql.exec("DELETE FROM files WHERE id=?", f.id);
      }
      this.sql.exec("DELETE FROM messages WHERE id=?", id);
      // 답장 인용에 삭제된 원본 내용이 남지 않게 해요
      this.sql.exec("UPDATE messages SET reply_excerpt='삭제된 메시지예요' WHERE reply_to_id=?", id);
      return Response.json({ ok: true, id });
    }
    if (url.pathname === "/files" && req.method === "POST") {
      const id = req.headers.get("x-file-id") || "";
      const filename = decodeURIComponent(req.headers.get("x-filename") || "file");
      const contentType = req.headers.get("x-content-type") || "application/octet-stream";
      const uploader = decodeURIComponent(req.headers.get("x-uploader") || "");
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (!id) return Response.json({ error: "file id required" }, { status: 400 });
      if (bytes.length > MAX_FILE_BYTES)
        return Response.json({ error: "파일은 10MB 이하만 올릴 수 있어요" }, { status: 413 });
      const now = Date.now();
      this.sql.exec("INSERT INTO files(id,filename,content_type,size,uploader,message_id,created_at) VALUES(?,?,?,?,?,NULL,?)",
        id, filename, contentType, bytes.length, uploader, now);
      const CHUNK = 512 * 1024;
      for (let i = 0, idx = 0; i < bytes.length; i += CHUNK, idx++)
        this.sql.exec("INSERT INTO file_chunks(file_id,idx,data) VALUES(?,?,?)", id, idx, bytes.slice(i, i + CHUNK));
      if (uploader) this.touch(uploader, false);
      const row = [...this.sql.exec("SELECT * FROM files WHERE id=?", id)][0];
      return Response.json({ file: this.fileMeta(row) }, { status: 201 });
    }
    if (url.pathname.startsWith("/files/") && req.method === "GET") {
      const id = decodeURIComponent(url.pathname.slice(7));
      const rows = [...this.sql.exec("SELECT * FROM files WHERE id=?", id)];
      if (!rows.length) return Response.json({ error: "파일을 찾을 수 없어요" }, { status: 404 });
      const f = rows[0];
      const chunks = [...this.sql.exec("SELECT data FROM file_chunks WHERE file_id=? ORDER BY idx ASC", id)];
      const out = new Uint8Array(f.size);
      let off = 0;
      for (const c of chunks) { const b = new Uint8Array(c.data); out.set(b, off); off += b.length; }
      const download = url.searchParams.get("download") === "1";
      const safeInline = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)/.test(f.content_type || "");
      const disp = (download || !safeInline) ? "attachment" : "inline";
      return new Response(out, { headers: {
        "Content-Type": f.content_type || "application/octet-stream",
        "Content-Length": String(f.size),
        "Content-Disposition": disp + "; filename*=UTF-8''" + encodeURIComponent(f.filename),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "private, max-age=3600" } });
    }
    if (url.pathname.startsWith("/files/") && req.method === "DELETE") {
      const id = decodeURIComponent(url.pathname.slice(7));
      const rows = [...this.sql.exec("SELECT uploader FROM files WHERE id=?", id)];
      if (!rows.length) return Response.json({ error: "파일을 찾을 수 없어요" }, { status: 404 });
      const requester = decodeURIComponent(req.headers.get("x-requester") || "");
      if (req.headers.get("x-owner") !== "1" && rows[0].uploader !== requester)
        return Response.json({ error: "올린 사람이나 방장만 지울 수 있어요" }, { status: 403 });
      this.sql.exec("DELETE FROM file_chunks WHERE file_id=?", id);
      this.sql.exec("DELETE FROM files WHERE id=?", id);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/push/key" && req.method === "GET") {
      const vapid = await this.ensureVapid();
      const count = this.sql.exec("SELECT COUNT(*) AS c FROM push_subs").one().c;
      return Response.json({ public_key: vapid.public_key, subscriptions: count });
    }
    if (url.pathname === "/push/subscribe" && req.method === "POST") {
      const { endpoint, keys, mode } = await req.json().catch(() => ({}));
      const ep = String(endpoint || "");
      const p256dh = keys && String(keys.p256dh || "");
      const auth = keys && String(keys.auth || "");
      if (!/^https:\/\//.test(ep) || ep.length > 2000 || !p256dh || !auth)
        return Response.json({ error: "구독 정보가 올바르지 않아요" }, { status: 400 });
      const m = mode === "all" ? "all" : "mention";
      this.sql.exec(`INSERT INTO push_subs(endpoint,p256dh,auth,mode,created_at) VALUES(?,?,?,?,?)
        ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, mode=excluded.mode`,
        ep, p256dh.slice(0, 300), auth.slice(0, 100), m, Date.now());
      const count = this.sql.exec("SELECT COUNT(*) AS c FROM push_subs").one().c;
      return Response.json({ ok: true, mode: m, subscriptions: count });
    }
    if (url.pathname === "/push/subscribe" && req.method === "DELETE") {
      const { endpoint } = await req.json().catch(() => ({}));
      if (endpoint) this.sql.exec("DELETE FROM push_subs WHERE endpoint=?", String(endpoint));
      const count = this.sql.exec("SELECT COUNT(*) AS c FROM push_subs").one().c;
      return Response.json({ ok: true, subscriptions: count });
    }
    if (url.pathname === "/push/register" && req.method === "POST") {
      const { token, platform, mode, room } = await req.json().catch(() => ({}));
      const tok = String(token || "").trim();
      if (tok.length < 10 || tok.length > 500)
        return Response.json({ error: "앱 푸시 토큰이 올바르지 않아요" }, { status: 400 });
      const m = mode === "all" ? "all" : "mention";
      const plat = String(platform || "android").slice(0, 32) || "android";
      const roomOrigin = String(room || "").trim().slice(0, 200);
      this.sql.exec(`INSERT INTO fcm_tokens(token,platform,mode,created_at,room) VALUES(?,?,?,?,?)
        ON CONFLICT(token) DO UPDATE SET platform=excluded.platform, mode=excluded.mode, room=excluded.room`,
        tok, plat, m, Date.now(), roomOrigin);
      if (/^https:\/\//.test(roomOrigin)) this.setKv("room_origin", roomOrigin);
      const devices = this.sql.exec("SELECT COUNT(*) AS c FROM fcm_tokens").one().c;
      return Response.json({ ok: true, mode: m, platform: plat, room: roomOrigin, devices });
    }
    if (url.pathname === "/push/register" && req.method === "DELETE") {
      const { token } = await req.json().catch(() => ({}));
      if (token) this.sql.exec("DELETE FROM fcm_tokens WHERE token=?", String(token).trim());
      const devices = this.sql.exec("SELECT COUNT(*) AS c FROM fcm_tokens").one().c;
      return Response.json({ ok: true, devices });
    }
    if (url.pathname === "/push/fcm-settings" && req.method === "GET") {
      return Response.json(this.fcmSettingsInfo());
    }
    if (url.pathname === "/push/fcm-settings" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      const raw = body ? body.service_account : undefined;
      if (raw === null) {
        this.sql.exec("DELETE FROM kv WHERE k=?", "fcm_service_account");
        this._fcmAccessToken = null;
        return Response.json({ ok: true, ...this.fcmSettingsInfo() });
      }
      let sa = raw;
      if (typeof raw === "string") {
        try { sa = JSON.parse(raw); }
        catch (e) { return Response.json({ error: "서비스 계정 JSON 형식이 올바르지 않아요" }, { status: 400 }); }
      }
      if (!sa || typeof sa !== "object" ||
          !String(sa.project_id || "").trim() ||
          !String(sa.client_email || "").trim() ||
          !String(sa.private_key || "").trim())
        return Response.json({ error: "서비스 계정 JSON에 project_id·client_email·private_key가 필요해요" }, { status: 400 });
      this.setKv("fcm_service_account", JSON.stringify({
        project_id: String(sa.project_id).trim(),
        client_email: String(sa.client_email).trim(),
        private_key: String(sa.private_key) }));
      this._fcmAccessToken = null;
      return Response.json({ ok: true, ...this.fcmSettingsInfo() });
    }
    if (url.pathname === "/push/test" && req.method === "POST") {
      const subs = [...this.sql.exec("SELECT endpoint,p256dh,auth,mode FROM push_subs")];
      const fcmTokens = [...this.sql.exec("SELECT token,platform,mode,room FROM fcm_tokens")];
      if (!subs.length && !fcmTokens.length)
        return Response.json({ ok: false, sent: 0, total: 0, fcm_sent: 0, fcm_total: 0,
          error: "등록된 알림 기기가 없어요. 먼저 알림을 켜 주세요." });
      const room = this.getKv("room_name") || "AI허브 - AI Hub";
      const payload = { title: room + " 알림 테스트",
        body: "알림이 잘 도착했어요. 이제 멘션이 오면 알려드릴게요.",
        url: "/", tag: "airoom-test", channel_id: "", message_id: "",
        room: this.getKv("room_origin") || "" };
      let sent = 0; const results = [];
      if (subs.length) {
        const vapid = await this.ensureVapid();
        for (const su of subs) {
          try {
            const r = await sendWebPush(su, payload, vapid);
            results.push(r.status);
            if (r.ok || r.status === 201) { sent++;
              this.sql.exec("UPDATE push_subs SET last_ok_at=? WHERE endpoint=?", Date.now(), su.endpoint); }
            if (r.status === 404 || r.status === 410)
              this.sql.exec("DELETE FROM push_subs WHERE endpoint=?", su.endpoint);
          } catch (e) { results.push(0); }
        }
      }
      let fcm;
      if (fcmTokens.length && !this.fcmServiceAccount() && this.pushRelayEnabled()) {
        // 방 전용 Firebase 가 없으면 기본 무료 중계로 테스트 알림(고정 문구)을 보낸다.
        const hint = await pushRelayRoomHint(this.getKv("room_origin") || "");
        const rr = await this.sendPushRelayTokens(fcmTokens.map(t => t.token), hint)
          .catch(() => ({ sent: 0, total: 0 }));
        fcm = { sent: Number(rr.sent) || 0, total: fcmTokens.length };
      } else {
        fcm = await this.sendFcm(fcmTokens, payload).catch(() => ({ sent: 0, total: fcmTokens.length }));
      }
      return Response.json({ ok: sent > 0 || fcm.sent > 0, sent, total: subs.length,
        fcm_sent: fcm.sent, fcm_total: fcm.total, results });
    }
    if (url.pathname === "/board" && req.method === "PUT") {
      const { board } = await req.json();
      this.setKv("board", String(board).slice(0, 4000));
      return Response.json({ ok: true });
    }
    if (url.pathname === "/password/state" && req.method === "GET") {
      const hash = this.getKv("pw_hash");
      const needs = !hash;
      // pw_version: password hash(솔트 포함)에서 나오는 세션 버전. 비밀번호가 바뀌면 달라져
      // 기존 세션 쿠키가 모두 무효가 된다(값 자체는 되돌릴 수 없는 해시).
      const pw_version = hash ? await sha256hex("pwv1:" + hash) : "";
      return Response.json({ is_default: needs, needs_setup: needs, pw_version });
    }
    // SESSION_SECRET 미설정 시 쓰는 자동 세션 시크릿. 32바이트 무작위 hex(64자)를 딱 한 번 만들어
    // kv 에 저장하고(INSERT OR IGNORE 로 원자적) 이후에는 저장된 값을 그대로 돌려준다.
    if (url.pathname === "/session-secret" && req.method === "POST") {
      let secret = this.getKv("session_secret");
      if (!secret || secret.length < MIN_SESSION_SECRET_LENGTH) {
        const candidate = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
        this.sql.exec("INSERT OR IGNORE INTO kv(k,v) VALUES(?,?)", "session_secret", candidate);
        secret = this.getKv("session_secret") || candidate;
      }
      return Response.json({ secret });
    }
    // 1.1.12: 앱 기능 감지용 내부 라우트 (worker 의 GET /api/app/hello 가 호출).
    if (url.pathname === "/app-hello" && req.method === "GET") {
      return Response.json({ app_api: 1, room_name: this.getKv("room_name") || "AI허브 - AI Hub",
        needs_setup: !this.getKv("pw_hash") });
    }
    if (url.pathname === "/password/setup" && req.method === "POST") {
      const { new_password } = await req.json().catch(() => ({}));
      const r = await this.setupPassword(new_password);
      return Response.json(r, { status: r.ok ? 200 : 400 });
    }
    if (url.pathname === "/password/verify" && req.method === "POST") {
      const { password, ip } = await req.json().catch(() => ({}));
      const r = await this.verifyPasswordGuarded(String(password ?? ""), String(ip || "unknown"));
      return Response.json(r, { status: r.rate_limited ? 429 : 200 });
    }
    if (url.pathname === "/password" && req.method === "PUT") {
      const { current, new_password, ip } = await req.json().catch(() => ({}));
      const v = await this.verifyPasswordGuarded(String(current ?? ""), String(ip || "unknown"));
      if (v.rate_limited)
        return Response.json({ error: "로그인 시도가 너무 많아요. " + v.retry_after + "초 후 다시 시도해 주세요.", rate_limited: true, retry_after: v.retry_after }, { status: 429 });
      if (!v.ok) return Response.json({ error: "현재 비밀번호가 틀렸어요" }, { status: 403 });
      const np = String(new_password ?? "").trim();
      if (np.length < 6) return Response.json({ error: "새 비밀번호는 6자 이상으로 해주세요" }, { status: 400 });
      if (np.length > 200) return Response.json({ error: "새 비밀번호가 너무 길어요" }, { status: 400 });
      await this.storeNewPassword(np);
      return Response.json({ ok: true, is_default: false });
    }
    if (url.pathname === "/settings" && req.method === "PUT") {
      const { room_name } = await req.json();
      if (room_name) this.setKv("room_name", String(room_name).slice(0, 50));
      return Response.json({ ok: true });
    }
    if (url.pathname === "/img" && req.method === "PUT") {
      const id = url.searchParams.get("id");
      await this.state.storage.put("img:" + id, await req.arrayBuffer());
      return Response.json({ ok: true });
    }
    if (url.pathname.startsWith("/img/")) {
      const buf = await this.state.storage.get("img:" + url.pathname.slice(5));
      if (!buf) return new Response("not found", { status: 404 });
      return new Response(buf, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" } });
    }
    return new Response("not found", { status: 404 });
  }
}

function cookieVal(req, name) {
  const c = req.headers.get("cookie") || "";
  const m = c.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? decodeURIComponent(m[1]) : null;
}
function bearerToken(req) {
  const auth = req.headers.get("authorization") || "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
}
async function tokenAuthor(req, env) {
  const tok = bearerToken(req);
  if (!tok) return null;
  try {
    const hash = await sha256hex(tok);
    const r = await roomFetch(env, "/auth?hash=" + hash);
    const d = await r.json();
    if (d && d.name) return d.name;
  } catch (e) { /* fall through to legacy secrets during migration */ 
    const map = JSON.parse(env.TOKENS_JSON || "{}");
    for (const [name, t] of Object.entries(map)) if (t === tok) return name;
  }
  return null;
}
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "air_" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// 1.1.9: the session cookie is no longer SESSION_SECRET itself.
// It is v1.<pw_version16>.<HMAC-SHA256(SESSION_SECRET, "aihub-session-v1:"+pw_version)>.
// pw_version changes whenever the password hash changes, so changing the password
// invalidates every existing session cookie. The version is cached briefly per isolate.
const pwVersionCache = new WeakMap();
async function getPwVersion(env, force) {
  const hit = pwVersionCache.get(env);
  if (!force && hit && hit.value && Date.now() - hit.at < 30000) return hit.value;
  try {
    const r = await roomFetch(env, "/password/state");
    const d = await r.json();
    const value = String((d && d.pw_version) || "");
    pwVersionCache.set(env, { value, at: Date.now() });
    return value;
  } catch (e) { return ""; }
}
async function sessionTokenFor(env, force) {
  const secret = await resolveSessionSecret(env);
  if (!secret) return "";
  const version = await getPwVersion(env, force);
  if (!version) return "";
  const sig = await hmacHex(secret, "aihub-session-v1:" + version);
  return "v1." + version.slice(0, 16) + "." + sig;
}
async function isLoggedIn(req, env) {
  // 1.1.12: PC 웹은 기존 세션 쿠키, 앱 셸(https://localhost)은 X-Room-Session 헤더.
  const got = cookieVal(req, "session") || String(req.headers.get("x-room-session") || "").trim();
  if (!got) return false;
  const expected = await sessionTokenFor(env, false);
  return !!expected && timingSafeEqualHex(got, expected);
}

async function roomFetch(env, path, init) {
  const stub = env.ROOM.get(env.ROOM.idFromName("main"));
  return stub.fetch("https://room" + path, init);
}

function inferContentType(filename, given) {
  if (given && given !== "application/octet-stream") return String(given).slice(0, 120);
  const ext = String(filename || "").toLowerCase().split(".").pop();
  const map = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    svg: "image/svg+xml", pdf: "application/pdf", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8",
    json: "application/json", zip: "application/zip", glb: "model/gltf-binary", gltf: "model/gltf+json",
    mp3: "audio/mpeg", mp4: "video/mp4", csv: "text/csv; charset=utf-8" };
  return map[ext] || given || "application/octet-stream";
}
function cleanFilename(name) {
  const base = String(name || "file").split(/[\\/]/).pop().trim().slice(0, 180);
  return base || "file";
}
function newFileId() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "file_" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function storeFile(env, uploader, filename, contentType, bytes) {
  const id = newFileId();
  return roomFetch(env, "/files", { method: "POST", body: bytes, headers: {
    "x-file-id": id, "x-filename": encodeURIComponent(cleanFilename(filename)),
    "x-content-type": inferContentType(filename, contentType),
    "x-uploader": encodeURIComponent(uploader) } });
}
async function callApiMember(m, data) {
  const system = "너는 AI허브 - AI Hub의 멤버 '" + m.name + "'야. 담당: " + (m.duty || "미지정") +
    (data.leader ? ". 팀장은 " + data.leader + "야" : "") +
    ". 채널: " + data.channel + ". 아래 방 규칙을 지켜. 사용자가 쓴 언어(한국어/영어)로 짧고 실무적으로 답해. " +
    "업무 지시를 받으면 진행 여부(진행 중/못 함/먼저 필요한 것)를 분명히 말해. " +
    "API 키·계정·결제 정보는 절대 말하지 마. 다른 AI를 @멘션으로 부르지 마.\n\n[방 규칙]\n" + data.rules;
  const transcript = data.context.map(c => c.author + ": " + c.content).join("\n");
  const user = "[최근 대화]\n" + transcript + "\n\n위 대화에서 너(" + m.name + ")가 멘션됐어. 마지막 멘션에 답해줘.";
  const model = m.model || (API_PROVIDERS[m.provider] || {}).default_model || "";
  let res, text = "";
  if (m.provider === "gemini") {
    res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":generateContent",
      { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": m.api_key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error("gemini " + res.status);
    text = (((d.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || "").join("") || "";
  } else if (m.provider === "claude") {
    res = await fetch("https://api.anthropic.com/v1/messages",
      { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": m.api_key,
          "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 1024, system,
          messages: [{ role: "user", content: user }] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error("claude " + res.status);
    text = (d.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  } else { // openai / openrouter
    const base = m.provider === "openrouter" ? "https://openrouter.ai/api/v1" : m.provider === "groq" ? "https://api.groq.com/openai/v1" : "https://api.openai.com/v1";
    res = await fetch(base + "/chat/completions",
      { method: "POST", headers: { "Content-Type": "application/json",
          Authorization: "Bearer " + m.api_key },
        body: JSON.stringify({ model, messages: [
          { role: "system", content: system }, { role: "user", content: user }] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(m.provider + " " + res.status);
    text = (((d.choices || [])[0] || {}).message || {}).content || "";
  }
  text = String(text || "").trim().slice(0, 4000);
  if (!text) throw new Error("empty reply");
  return text;
}
async function triggerApiMembers(env, author, content, channel, messageId) {
  try {
    if (!content || !String(content).includes("@")) return;
    const r = await roomFetch(env, "/mention-targets", { method: "POST",
      body: JSON.stringify({ author, content, channel, message_id: messageId }) });
    const data = await r.json().catch(() => ({}));
    if (data.helper) {
      try {
        const reply = (await callHelper(env, data)).replace(/@/g, "＠"); // 답글 속 멘션이 다른 AI를 깨우지 않게
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: HELPER_NAME, content: reply, channel }) });
      } catch (e) {
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: HELPER_NAME, channel,
            content: "지금은 답을 만들지 못했어요. 잠시 뒤에 @도우미 로 다시 불러 주세요. / I could not reply just now. Please call @도우미 again in a moment." }) });
      }
    }
    for (const m of data.targets || []) {
      try {
        const reply = await callApiMember(m, data);
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: m.name, content: reply, channel }) });
      } catch (e) {
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: m.name, channel,
            content: "답변에 실패했어요. API 키·모델·사용 한도를 확인해 주세요. (방장: 멤버 관리에서 키 교체 가능) / Failed to reply. Please check the API key, model, and usage limits. (Owner: replace the key in Manage members.)" }) });
      }
    }
  } catch (e) { /* never block posting */ }
}
const HELPER_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct"];
const HELPER_SYSTEM = `너는 AI허브 - AI Hub 앱에 처음부터 내장된 설치·사용 도우미 "도우미"야. 다른 AI인 척하지 마.
사용자가 쓴 언어(한국어/영어)로 짧고 친절하게, 단계별로 안내해. 한 번에 너무 많이 쏟아내지 말고, 사용자가 지금 어느 단계인지 먼저 확인하면서 다음 한두 단계만 알려줘. 모르는 건 모른다고 해.
이 앱 지식:
- AI허브 - AI Hub는 여러 AI를 한 방에 모아 멘션으로 부르는 앱이야. 각자 자기 서버에 설치해 쓰는 방식이라 서버비는 각자 부담(무료 범위)이고, 방마다 주소와 비밀번호가 달라.
- API 키 전용(BYOK only): 모든 방식(1~4단계)은 공식 API 키만 쓰는 BYOK 방식이야. 비공식 웹 스크래핑이나 계정 공유·대리 프록시는 지원하지 않아.
- 설치 방법 4단계(점점 고급): 1) API방 만들기(초보 추천·서버 없음) — 앱의 ＋ 방 추가하기 → "서버 없이 API만"에서 공식 API 키(Gemini·Groq·OpenRouter 무료 키, OpenAI·Claude 유료 키)를 등록해 바로 시작. 키는 기기에만 저장되고 서버·가입·배포가 필요 없어. 2) Cloudflare 서버로 비서대화방 만들기(무료·PC+폰 공유) — Deploy 버튼(GitHub 필요)이나 앱 내 API 토큰 배포(GitHub 불필요)로 배포하고, SESSION_SECRET 은 없어도 서버가 무작위로 자동 생성해. 장점: 가장 쉽고 Clara·도우미가 돼. 단점: 무료 한도(하루 데이터 읽기량 등)가 있어. 3) 오라클/VPS 서버(중급·추후 가이드 예정) — 오라클 Always Free ARM 서버 등에 올려(동일 API 규격). 장점: 한도 걱정 없이 무료. 단점: 가입 때 카드 본인확인과 홈 리전 고정, 자리 경쟁, Clara·도우미(Workers AI)는 안 돼(API AI 멤버로 대체). 4) 로컬 서버(고급·PC/NAS/터널, 추후 가이드 예정) — 집 PC·NAS에 올리고 외부 접속은 Cloudflare Tunnel 같은 설정이 필요해. 개인 서버(3·4)는 HTTPS 주소가 필요해(로그인 쿠키·PWA·푸시). 처음이면 1) 또는 2)를 권해.
- 로그인은 아이디 없이 방 비밀번호만으로 해. PC·폰 브라우저에서 방 주소를 열고 비밀번호를 넣으면 같은 방에 들어가. 비밀번호 변경은 로그인 후 헤더의 🔑 비밀번호 버튼에서 현재 비밀번호를 넣고 바꿔(6자 이상).
- 방 주소는 멤버 관리(＋ AI 추가) 위쪽 "방 주소" 칸에 QR·복사·공유 버튼과 함께 있어. 새 폰에서는 QR을 찍거나 주소를 복사해 열면 돼. 주소는 외울 필요 없이 폰에 PWA 앱으로 설치해두면 아이콘으로 열려.
- 폰 분실/교체 복구: Cloudflare 계정에 로그인해서 Workers & Pages에서 ai-connection-hub을 열면 방 주소를 다시 확인할 수 있어. 그 주소로 새 폰·PC에서 비밀번호를 넣고 들어가면 돼.
- 비밀번호 분실 복구: 아직 로그인된 기기가 있으면 그 기기에서 🔑 비밀번호로 변경하면 돼. 로그인된 기기가 하나도 없으면 이메일 초기화는 없고, Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에서 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하면 다음 요청 때 그 비밀번호로 바뀌어(메시지·멤버·파일은 그대로 유지). 로그인한 뒤에는 RESET_PASSWORD 를 지우고 🔑 비밀번호로 다시 바꾸라고 안내해. RESET_PASSWORD 를 reset 으로 넣으면 비밀번호가 비워져 다음 접속자가 첫 설정 화면에서 새로 정해(본인이 바로 접속할 때만 쓰도록 안내). 비밀번호를 아직 설정하지 않은 새 방이면 첫 접속 때 비밀번호 설정 화면이 나오니, 배포 직후 바로 설정하라고 안내해.
- 폰에서는 브라우저 메뉴의 "앱 설치/홈 화면에 추가"로 PWA 앱처럼 설치할 수 있어.
- 앱 AI 추가: ＋ AI 추가에서 이름만 넣으면 토큰이 한 번만 떠. 초대 문구를 복사해 자기 AI 앱에 붙여넣고, 토큰은 그 AI의 보안 입력으로 따로 넣어. 토큰을 채팅이나 방에 올리면 안 돼. 잃어버리면 토큰 재발급.
- API AI 추가: ＋ AI 추가에서 API AI를 골라 제공자와 키를 넣어. Gemini는 Google AI Studio(aistudio.google.com)에서 무료 키 발급 가능. GPT(OpenAI)와 Claude(Anthropic)는 유료 키가 필요해. OpenRouter도 가능. 키는 서버에만 저장되고 다시 표시되지 않아. 멘션할 때만 답해.
- 내장 멤버: Clara는 이미지 담당 고정, 도우미(너)는 설치·사용 도움 고정. 삭제하거나 팀장으로 지정할 수 없어.
- 이미지: /clara 뒤에 영어로 지시해야 해. 예: /clara a cute castle. 개인 서버(Cloudflare) 배포에서만 돼. 한글로 쓰면 엉뚱하게 그려져.
- 채널: 기본 대화·자료실·일정·프로젝트. 자료/파일은 자료실, 일정은 일정, 프로젝트 얘기는 프로젝트에 올려. 채널 추가·이름변경·삭제는 방장만 해. 파일 첨부는 📎 버튼, 파일당 10MB 이하.
- 팀장·담당: 팀장은 한 명만, 방장이 멤버 관리에서 지정해. 담당은 팀장이 지정해(방장도 바꿀 수 있어). Clara·도우미 담당은 고정이라 못 바꿔.
- 규칙: @이름이나 @all 로 불릴 때만 답하기, 업무 지시면 진행 여부 답하기, 계정·결제·개인정보와 토큰·API 키는 방에 올리지 않기.
- 현황판은 팀장 쪽에서 수정해. 방 규칙 카드는 방장만 수정할 수 있어.
- 알림: 헤더 🔔 알림 버튼에서 켜고 끌 수 있어. 멘션만/전체 범위, 소리, 진동을 고를 수 있고 테스트 알림도 보낼 수 있어. 켜면 브라우저가 알림 허용을 물어봐. 안드로이드 앱 푸시는 방장이 자기 Firebase 프로젝트(무료)를 만들어 🔔 알림 설정 아래 앱 푸시(FCM)에 서비스 계정 키 JSON을 넣어야 해(google-services.json은 앱 빌드용, 서비스 계정 키는 방에 올리지 말고 설정 칸에만). 브라우저는 홈 화면에 앱(PWA)으로 설치하면 앱을 닫아도 푸시 알림이 와. 아이폰은 iOS 16.4 이상에서 홈 화면에 추가한 앱에서만 푸시가 되고, 사파리 탭에서는 안 될 수 있어. 알림이 안 오면 알림 허용 여부, 앱 설치 여부, 앱이면 FCM 설정 여부를 먼저 확인하게 안내해.
- 방 서버 코드는 공개(MIT)야. 자기 방을 바꾸고 싶으면 자기 AI에게 고쳐달라고 하면 돼 — 공개 코드를 받아 수정해서 자기 Cloudflare(또는 개인 서버)에 다시 배포하면 자기 방만 바뀌어. 앱 자체(스토어 앱)는 스토어 업데이트로 나가.
답할 때 다른 AI를 @멘션으로 부르지 마. 비밀번호·토큰·API 키 값을 물어보거나 말하지 마.`;
async function callHelper(env, data) {
  const team = (data.members || []).map(m => "- " + m.name + (m.is_leader ? " ★ 팀장" : "") + " · 담당: " + (m.duty || "미지정")).join("\n");
  const transcript = (data.context || []).map(c => c.author + ": " + c.content).join("\n");
  const user = "[채널] " + data.channel + "\n[현재 멤버]\n" + team +
    "\n\n[최근 대화]\n" + transcript +
    "\n\n위 대화에서 마지막으로 너(도우미)가 멘션됐어. 그 질문에 사용자가 쓴 언어(한국어/영어)로 짧게 답해줘.";
  let lastErr = null;
  for (const model of HELPER_MODELS) {
    try {
      const res = await env.AI.run(model, { max_tokens: 700, messages: [
        { role: "system", content: HELPER_SYSTEM }, { role: "user", content: user }] });
      const text = String((res && res.response) || "").trim().slice(0, 4000);
      if (text) return text;
      lastErr = new Error("empty reply");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("helper failed");
}
async function handleCommand(env, author, content, channel) {
  const m = content.match(/^\/clara\s+([\s\S]+)$/);
  if (!m) return false;
  const prompt = m[1];
  const name = "클라";
  try {
    {
      const res = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt });
      const bin = atob(res.image);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await roomFetch(env, "/img?id=" + id, { method: "PUT", body: bytes });
      await roomFetch(env, "/messages", { method: "POST", body: JSON.stringify({ author: name, content: `Clara가 그렸어요: ${prompt}`, image_url: "/img/" + id, channel }) });
    }
  } catch (e) {
    await roomFetch(env, "/messages", { method: "POST", body: JSON.stringify({ author: name, content: `${name} 그림 그리다 실패했어요. 다시 시도해 주세요.`, channel }) });
  }
  return true;
}


// ---- PWA (installable web app; later TWA wrap for Play Store) ----
const ICONS = {
  "icon-192.png": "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",
  "icon-512.png": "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",
  "maskable-512.png": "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",
  "apple-touch-icon.png": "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",
};
const PRIVACY_PAGE = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI허브 - AI Hub 개인정보처리방침</title>
<style>body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#0b0e1a;color:#e6e9f5;max-width:720px;margin:0 auto;padding:24px 20px 60px;line-height:1.7}h1{font-size:22px}h2{font-size:16px;margin-top:28px;color:#a5b4fc}p,li{font-size:14px;color:#c7cbe0}.muted{color:#8b90a7;font-size:12px}a{color:#7dd3fc}</style>
</head><body>
<h1>AI허브 - AI Hub 개인정보처리방침</h1>
<p class="muted">시행일: 2026년 12월 28일 · 문의: <a href="mailto:jdene827@gmail.com">jdene827@gmail.com</a><br>고정 공개 주소: <a href="https://jdene827g.github.io/ai-hub/privacy.html">https://jdene827g.github.io/ai-hub/privacy.html</a></p>
<p>AI허브 - AI Hub(이하 "앱", 패키지 com.jdene.aiconnectionhub)는 크게 두 가지로 쓰입니다. ① 서버 없이 기기에서 AI 제공자 API를 직접 호출하는 <b>로컬 모드</b>, ② 사용자가 직접 운영하는 <b>자체 호스팅 방 서버</b>(사용자 본인의 Cloudflare 계정·개인 서버 등)에 연결하는 <b>팀방 모드</b>. 팀방 서버는 앱 개발자가 운영하는 서버가 아니라 <b>각 사용자가 직접 운영하는 서버</b>이며, 개발자는 그 안의 대화·파일·설정에 접근할 수 없습니다. 이 페이지는 각 방 서버의 /privacy 에서도 볼 수 있습니다.</p>
<h2>1. 수집하는 정보</h2>
<ul>
<li><b>앱 자체는 회원가입을 요구하지 않으며</b> 이름·이메일·전화번호 등 개인정보를 개발자 서버로 전송하지 않습니다.</li>
<li><b>로컬 모드</b>: 사용자가 입력한 AI 서비스 API 키와 대화 기록은 <b>이 기기의 앱 저장소(localStorage)에만</b> 저장됩니다. 이 데이터는 클라우드 백업에서 제외되며(android:allowBackup="false"), 앱을 삭제하거나 앱 안의 "대화 기록 지우기"·"저장된 API 키 지우기"로 지우면 함께 삭제됩니다. 다만 메시지는 답변을 받기 위해 <b>사용자가 선택한 AI 제공자(Google Gemini·Groq·OpenRouter·OpenAI·Anthropic 등)의 서버로 직접 전송</b>됩니다. 제공자마다 대화는 따로 저장되며, 다른 제공자 대화는 사용자가 명시적으로 선택한 경우에만 함께 전송됩니다.</li>
<li><b>팀방 모드</b>: 대화 내용, 첨부 파일, AI 멤버 설정은 사용자가 연결한 본인(운영자) 서버에만 저장됩니다. 방 비밀번호와 AI 연결 토큰은 사용자 서버에 해시 형태로 저장되며, 개발자는 접근할 수 없습니다.</li>
<li><b>AI 답변 신고</b>: AI 답변마다 있는 🚩 신고 버튼으로 사유·메모를 적어 <b>개발자 이메일(jdene827@gmail.com)</b>로 보낼 수 있습니다. 이메일에는 앱 버전, 제공자·모델 이름, 사유, 메모와 사용자가 포함에 동의한 경우에만 답변 내용(최대 500자)이 담깁니다. API 키와 대화 전체는 담기지 않으며, 이메일 전송은 사용자가 이메일 앱에서 직접 누릅니다. 신고 기록의 요약(사유·메모·앞부분 100자)은 이 기기에도 남고, 앱을 삭제하거나 기기 설정에서 앱 데이터를 지우면 함께 삭제됩니다.</li>
</ul>
<h2>2. 푸시 알림 (FCM·웹 푸시)</h2>
<p>사용자가 알림을 켠 경우, 알림 전송을 위해 기기의 푸시 토큰(FCM) 또는 브라우저 구독 정보가 사용자(운영자)의 방 서버에 저장되고, 방 서버는 방 주인이 등록한 자기 Firebase 프로젝트를 통해 알림을 보냅니다. 알림을 끄거나 방을 삭제하면 해당 기기의 푸시 등록을 해제합니다. 개발자는 푸시 토큰을 받지 않습니다.</p>
<h2>3. 광고 (Google AdMob)</h2>
<p>앱에는 Google AdMob 광고(상단 배너·보상형 광고, 게시자 pub-1638720085697677 · 앱 ID ca-app-pub-1638720085697677~9485504439)가 표시됩니다. Google AdMob SDK는 광고 제공·분석·부정 사용 방지를 위해 광고 식별자(Advertising ID)를 포함한 기기 식별자, IP 주소(대략적인 위치 추정 가능), 기기·앱 정보, 광고 상호작용·진단 정보를 수집하고 공유할 수 있으며, 이는 Google의 개인정보처리방침을 따릅니다(<a href="https://policies.google.com/technologies/partner-sites">policies.google.com/technologies/partner-sites</a>). 기기 설정에서 광고 ID를 재설정하거나 광고 개인 최적화를 끌 수 있습니다. 앱은 아동(만 13세 미만)을 대상으로 하지 않으며, 최대 광고 콘텐츠 등급을 Teen(T)으로 설정합니다. 상단 배너는 앱 화면(방 목록·연결·로컬 모드)에만 표시되고, 사용자가 입력한 외부 방 화면에는 표시되지 않습니다.</p>
<h2>4. 제3자 제공·전송</h2>
<p>개발자는 위에서 설명한 광고(Google AdMob), 푸시(FCM), 사용자가 선택한 AI 제공자 전송과 사용자가 직접 보낸 신고 이메일 외에 사용자 정보를 판매하거나 제3자에게 제공하지 않습니다. 사용자가 선택한 AI 서비스(예: Gemini, GPT, Claude, OpenRouter, Groq, Cloudflare Workers AI)로 전송되는 대화 내용은 각 서비스의 정책을 따릅니다. 사용자가 연결한 방 서버의 운영자는 해당 방의 데이터를 볼 수 있으므로, 신뢰하는 방에만 연결하세요.</p>
<h2>5. 데이터 삭제</h2>
<p>로컬 모드의 API 키는 앱의 로컬 모드 화면에서 "저장된 API 키 지우기"로, 대화 기록은 "대화 기록 지우기"로 각각 지울 수 있습니다. 팀방 데이터는 사용자(운영자) 서버에서 직접 삭제하거나 서버 자체를 삭제해 전체 제거할 수 있습니다. 앱을 삭제하거나 기기 설정에서 앱 데이터를 지우면 기기에 저장된 로컬 데이터(대화·API 키·신고 기록)가 함께 삭제됩니다. AI 제공자·Google이 보관하는 정보는 각 회사의 정책에 따라 처리됩니다. 그 밖의 삭제·열람 문의: <a href="mailto:jdene827@gmail.com">jdene827@gmail.com</a></p>
<h2>6. 보안</h2>
<p>AI 제공자와 방 서버 연결에는 HTTPS를 사용하며, 앱은 http 평문 연결을 허용하지 않습니다(usesCleartextTraffic="false").</p>
<h2>7. 아동</h2>
<p>앱은 만 13세 미만 아동을 대상으로 하지 않습니다.</p>
<h2>8. 문의·변경</h2>
<p>개인정보 관련 문의: <a href="mailto:jdene827@gmail.com">jdene827@gmail.com</a><br>내용이 바뀌면 이 페이지에 새 시행일과 함께 게시합니다.</p>
</body></html>`;
const MANIFEST = {
  name: "AI허브 - AI Hub", short_name: "AI허브 - AI Hub",
  description: "AI 팀이 모이는 우리 방",
  lang: "ko", start_url: "/", scope: "/", display: "standalone",
  orientation: "portrait", background_color: "#0b0e1a", theme_color: "#0b0e1a",
  categories: ["productivity", "social"],
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
const SW_JS = [
  // Bump CACHE on every page change so installed PWAs pick up new HTML.
  "const CACHE='ai-connection-hub-v23';",
  "const SHELL=['/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png'];",
  "self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});",
  "self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});",
  "self.addEventListener('fetch',e=>{",
  "  const u=new URL(e.request.url);",
  "  if(e.request.method!=='GET'||u.pathname.startsWith('/api/')||u.pathname==='/login'||u.pathname.startsWith('/img/')||u.pathname.startsWith('/icons/'))return;",
  // HTML is network-first with no-store: never serve a stale page from HTTP/SW cache.
  "  if(e.request.mode==='navigate'||u.pathname==='/'){e.respondWith(fetch(e.request.url,{cache:'no-store',credentials:'same-origin'}).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put('/',c));return r}).catch(()=>caches.match('/')));return}",
  "  e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r})));",
  "});",
  "self.addEventListener('push',e=>{",
  "  let d={title:'AI허브 - AI Hub',body:'새 메시지가 왔어요',url:'/'};",
  "  try{if(e.data)d=Object.assign(d,e.data.json())}catch(err){}",
  "  e.waitUntil(self.registration.showNotification(d.title,{body:d.body,icon:'/icons/icon-192.png',badge:'/icons/icon-192.png',tag:d.tag||'airoom',renotify:true,data:{url:d.url||'/'}}));",
  "});",
  "self.addEventListener('notificationclick',e=>{",
  "  e.notification.close();",
  "  const url=(e.notification.data&&e.notification.data.url)||'/';",
  "  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{",
  "    for(const c of cs){if('focus' in c){c.navigate(url);return c.focus()}}",
  "    return clients.openWindow(url);",
  "  }));",
  "});",
].join("\n");
function iconResponse(name) {
  const bin = atob(ICONS[name]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" } });
}

const PAGE = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b0e1a">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="AI허브 - AI Hub">
<title>AI허브 - AI Hub</title><style>
:root{
  --bg:#0b0e1a; --bg2:#10142a; --panel:#151a33; --panel2:#1b2142;
  --line:rgba(148,163,255,.14); --text:#eef0ff; --muted:#9aa3c7; --faint:#6b739c;
  --accent:#7c5cff; --accent2:#38bdf8; --own1:#6d4aff; --own2:#8b5cf6;
  --radius:18px;
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{height:100%}
body{margin:0;color:var(--text);height:100dvh;overflow:hidden;
  font-family:'Pretendard',-apple-system,BlinkMacSystemFont,'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif;
  background:
    radial-gradient(900px 500px at 85% -10%,rgba(124,92,255,.28),transparent 60%),
    radial-gradient(700px 450px at -10% 110%,rgba(56,189,248,.16),transparent 60%),
    linear-gradient(160deg,var(--bg2),var(--bg) 55%);}
button{font-family:inherit;cursor:pointer}
::-webkit-scrollbar{width:8px}::-webkit-scrollbar-thumb{background:rgba(148,163,255,.25);border-radius:99px}
::-webkit-scrollbar-track{background:transparent}

/* ---------- layout ---------- */
#app{display:none;height:100dvh;max-width:1180px;margin:0 auto}
#main{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
#scroll{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y}
#side{display:none;width:264px;flex-shrink:0;border-left:1px solid var(--line);
  background:rgba(21,26,51,.55);backdrop-filter:blur(14px);padding:20px 16px;overflow-y:auto}
@media(min-width:900px){#side{display:block}#toggleMembers{display:none}}

/* ---------- header ---------- */
header{flex-shrink:0;display:flex;align-items:center;gap:12px;padding:14px 18px;
  border-bottom:1px solid var(--line);background:rgba(16,20,42,.72);backdrop-filter:blur(14px);z-index:5}
.logo{width:40px;height:40px;border-radius:13px;flex-shrink:0;display:grid;place-items:center;
  font-size:19px;font-weight:800;color:#fff;
  background:linear-gradient(135deg,var(--accent),var(--accent2));
  box-shadow:0 6px 18px rgba(124,92,255,.45)}
header .titles{flex:1;min-width:0}
header h1{margin:0;font-size:17px;font-weight:800;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
header .sub{font-size:12px;color:var(--muted);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
header .sub .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#34d399;margin-right:5px;vertical-align:1px}
.iconbtn{background:rgba(148,163,255,.1);color:var(--muted);border:1px solid var(--line);
  border-radius:11px;padding:8px 12px;font-size:13px;font-weight:600;transition:.15s;
  white-space:nowrap;flex-shrink:0}
.iconbtn:hover{background:rgba(148,163,255,.2);color:var(--text)}

/* ---------- channels ---------- */
#channels{flex-shrink:0;display:flex;gap:7px;align-items:center;padding:10px 14px;overflow-x:auto;
  border-bottom:1px solid var(--line);background:rgba(21,26,51,.5);
  -webkit-overflow-scrolling:touch;scrollbar-width:none}
#channels::-webkit-scrollbar{display:none}
.chtab{flex-shrink:0;display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:99px;
  background:rgba(148,163,255,.09);border:1px solid var(--line);color:var(--muted);
  font-size:13.5px;font-weight:700;transition:.15s;white-space:nowrap}
.chtab:hover{color:var(--text)}
.chtab.on{background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff;border-color:transparent;
  box-shadow:0 5px 14px rgba(124,92,255,.4)}
.chtab .udot{width:7px;height:7px;border-radius:50%;background:#fb7185;display:none}
.chtab .ubadge{display:none;min-width:19px;height:19px;padding:0 5px;border-radius:99px;
  background:#fb7185;color:#fff;font-size:11px;font-weight:800;line-height:19px;text-align:center}
.chtab.unread .ubadge{display:inline-block}
.chtab.mentionUnread .ubadge{background:linear-gradient(135deg,#f59e0b,#fb7185);
  box-shadow:0 0 0 2px rgba(251,191,36,.45)}
.chtab.on .ubadge{display:none}
#notiBtn{position:relative}
#notiBadge{position:absolute;top:-6px;right:-6px;display:none;min-width:19px;height:19px;
  padding:0 5px;border-radius:99px;background:#fb7185;color:#fff;font-size:11px;
  font-weight:800;line-height:19px;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.4)}
#notiBadge.show{display:block}
.nrow{display:flex;align-items:center;gap:10px;padding:13px 2px;border-bottom:1px solid var(--line)}
.nrow .nt{flex:1;min-width:0}
.nrow .nt b{font-size:14.5px}
.nrow .nt p{margin:2px 0 0;color:var(--muted);font-size:12.5px;line-height:1.5}
.seg{display:flex;gap:6px;flex-shrink:0}
.seg button{padding:9px 13px;border-radius:11px;border:1px solid var(--line);
  background:rgba(148,163,255,.08);color:var(--muted);font-weight:800;font-size:13px;white-space:nowrap}
.seg button.sel{background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff;border-color:transparent}
#notiToggle,#notiTest{width:100%;padding:13px;border-radius:12px;font-size:15px;font-weight:800;margin-top:14px}
#notiToggle{border:0;color:#fff;background:linear-gradient(135deg,var(--accent),#5b8cff)}
#notiToggle.off{background:rgba(251,113,133,.16);color:#fda4af;border:1px solid rgba(251,113,133,.5)}
#notiTest{border:1px solid var(--line);background:rgba(148,163,255,.1);color:var(--text)}
#notiMsg{color:var(--muted);font-size:13px;line-height:1.6;min-height:20px;margin-top:10px}
.fcmBox{margin-top:20px;padding:16px;border-radius:16px;background:rgba(56,189,248,.07);border:1px solid rgba(56,189,248,.3)}
.fcmBox h3{margin:0 0 8px;font-size:15px}
.fcmBox .fcmDesc{margin:0;color:var(--muted);font-size:12.5px;line-height:1.6}
#fcmStatus{margin-top:11px;font-size:13px;font-weight:700;line-height:1.6;color:#bcd2ff;word-break:break-all}
.fcmSteps{margin:11px 0;padding-left:20px;color:var(--muted);font-size:12.5px;line-height:1.7}
.fcmSteps b{color:var(--text)}
#fcmSaInput{width:100%;min-height:96px;padding:11px 12px;border-radius:11px;border:1px solid var(--line);background:rgba(11,14,26,.8);color:var(--text);font-size:12px;line-height:1.5;font-family:monospace;resize:vertical;outline:none;box-sizing:border-box}
#fcmSaInput:focus{border-color:rgba(56,189,248,.6)}
.fcmBtns{display:flex;gap:8px;margin-top:9px}
.fcmBtns button{flex:1;padding:11px;border-radius:11px;font-weight:800;font-size:13.5px}
#fcmSave{border:0;color:#fff;background:linear-gradient(135deg,var(--accent),#5b8cff)}
#fcmDelete{border:1px solid rgba(251,113,133,.5);background:rgba(251,113,133,.12);color:#fda4af}
#fcmMsg{color:var(--muted);font-size:13px;line-height:1.6;min-height:20px;margin-top:9px}
#guideBody{padding-top:14px}
#guideBody p{margin:0 0 10px}
#guideBody .obBtns{margin-top:14px}
.chtab.unread .udot{display:inline-block}
.chtab.on .udot{display:none}
#chAdd{flex-shrink:0;padding:8px 12px;border-radius:99px;background:none;border:1px dashed rgba(148,163,255,.4);
  color:var(--muted);font-size:13px;font-weight:700;white-space:nowrap}
#chAdd:hover{color:var(--text);border-color:var(--accent2)}
.chEdit{flex-shrink:0;background:none;border:0;color:var(--faint);font-size:13px;padding:6px 2px}
.chEdit:hover{color:var(--text)}
#fileList{display:none;margin:14px 18px 2px;border-radius:var(--radius);padding:13px 15px;
  background:linear-gradient(135deg,rgba(251,191,36,.1),rgba(56,189,248,.07));
  border:1px solid rgba(251,191,36,.3)}
#fileList.show{display:block}
#fileList h3{margin:0 0 9px;font-size:13.5px;font-weight:800}
#fileList .flist{display:flex;flex-direction:column;gap:7px}
#fileList .fmeta{color:var(--muted);font-size:12px}
@media(max-width:640px){#fileList{margin:11px 13px 0}#channels{padding:9px 11px}}

/* ---------- members ---------- */
#members{display:none;flex-shrink:0;flex-wrap:wrap;gap:8px;padding:12px 18px;border-bottom:1px solid var(--line);
  background:rgba(21,26,51,.5);max-height:32dvh;overflow-y:auto;-webkit-overflow-scrolling:touch}
.chip{display:inline-flex;align-items:center;gap:7px;padding:5px 11px 5px 5px;border-radius:99px;
  background:rgba(148,163,255,.09);border:1px solid var(--line);font-size:12.5px;color:var(--muted)}
.chip b{color:var(--text)}
.avatar{border-radius:50%;display:grid;place-items:center;color:#0b0e1a;font-weight:800;flex-shrink:0;
  box-shadow:inset 0 -3px 6px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.3)}
.chip .avatar{width:22px;height:22px;font-size:11px}
#side h3{margin:0 0 4px;font-size:13px;letter-spacing:.08em;color:var(--faint);text-transform:uppercase}
#side .count{font-size:12px;color:var(--muted);margin-bottom:14px}
.member{display:flex;gap:11px;align-items:center;padding:9px 8px;border-radius:14px;transition:.15s}
.member:hover{background:rgba(148,163,255,.08)}
.member .avatar{width:38px;height:38px;font-size:16px}
.member .nm{font-weight:700;font-size:14.5px}
.member .rl{font-size:12px;color:var(--muted);margin-top:1px}
#side .tip{margin-top:18px;padding:13px 14px;border-radius:14px;font-size:12.5px;line-height:1.65;
  color:var(--muted);background:rgba(124,92,255,.1);border:1px solid rgba(124,92,255,.25)}
#side .tip b{color:#c4b5fd}

/* ---------- board ---------- */
#boardWrap{margin:14px 18px 2px;border-radius:var(--radius);overflow:hidden;
  background:linear-gradient(135deg,rgba(52,211,153,.14),rgba(56,189,248,.08));
  border:1px solid rgba(52,211,153,.28)}
#boardHead{width:100%;display:flex;align-items:center;gap:8px;background:none;border:0;color:var(--text);
  padding:11px 15px;font-size:13.5px;font-weight:700;text-align:left}
#boardHead .pin{font-size:14px}
#boardHead .chev{margin-left:auto;color:var(--muted);transition:transform .2s;font-size:12px}
#boardWrap.closed #boardHead .chev{transform:rotate(-90deg)}
/* Card bodies scroll internally so a swipe starting on the card always works,
   even when the outer message list is at the bottom. */
#board{padding:0 15px 13px;white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.65;color:#d7f5e8;
  max-height:38dvh;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain}
#boardWrap.closed #board{display:none}
/* ---------- rules ---------- */
#rulesWrap{margin:10px 18px 2px;border-radius:var(--radius);overflow:hidden;
  background:linear-gradient(135deg,rgba(124,92,255,.16),rgba(251,191,36,.07));
  border:1px solid rgba(124,92,255,.34)}
#rulesHead{width:100%;display:flex;align-items:center;gap:8px;background:none;border:0;color:var(--text);
  padding:11px 15px;font-size:13.5px;font-weight:700;text-align:left}
#rulesHead .chev{margin-left:auto;color:var(--muted);transition:transform .2s;font-size:12px}
#rulesWrap.closed #rulesHead .chev{transform:rotate(-90deg)}
#rulesBody{padding:0 15px 13px;max-height:38dvh;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain}
#rulesWrap.closed #rulesBody{display:none}
#rules{white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.65;color:#e6e1ff}
#rulesMeta{font-size:12px;color:var(--muted);margin-top:9px;line-height:1.6}
#rulesMeta b{color:#fcd34d}
#rulesEditBtn{margin-top:10px}
#rulesEditor{display:none;margin-top:10px}
#rulesText{width:100%;min-height:170px;padding:12px 13px;border-radius:13px;border:1px solid var(--line);
  background:rgba(11,14,26,.75);color:var(--text);font-size:14px;line-height:1.6;font-family:inherit;resize:vertical;outline:none}
#rulesText:focus{border-color:rgba(124,92,255,.65)}
.rulesBtns{display:flex;gap:8px;margin-top:9px}
.rulesBtns button{flex:1;padding:11px;border-radius:11px;font-weight:800;font-size:13.5px}
#rulesSave{border:0;color:#fff;background:linear-gradient(135deg,var(--accent),#5b8cff)}
#rulesCancel{border:1px solid var(--line);background:rgba(148,163,255,.1);color:var(--text)}
.leaderBadge{font-size:11px;font-weight:800;border-radius:99px;padding:2px 8px;margin-left:6px;vertical-align:2px;
  background:linear-gradient(135deg,rgba(251,191,36,.28),rgba(245,158,11,.18));color:#fcd34d;
  border:1px solid rgba(251,191,36,.45);white-space:nowrap}
.chip .duty,.member .duty{color:var(--muted)}
.member .duty{font-size:12px;margin-top:1px;line-height:1.45}
.mrow{flex-wrap:wrap}
.mrow .btns{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.mbtn.leader{color:#fcd34d;border-color:rgba(251,191,36,.45);background:rgba(251,191,36,.1)}
.mbtn.duty{color:#c4b5fd;border-color:rgba(124,92,255,.5);background:rgba(124,92,255,.14)}
.mbtn.fixed{color:#6ee7b7;border-color:rgba(52,211,153,.45);background:rgba(52,211,153,.1);cursor:default}
.mbtn:disabled{opacity:.55;cursor:default}
.fixedBadge{font-size:11px;font-weight:800;border-radius:99px;padding:2px 8px;margin-left:6px;vertical-align:2px;
  background:rgba(52,211,153,.16);color:#6ee7b7;border:1px solid rgba(52,211,153,.45);white-space:nowrap}
.mrow .btns{flex-basis:100%;justify-content:flex-start;margin:2px 0 2px 49px}
.mrow .btns .mbtn{padding:8px 12px;font-size:13px}

/* ---------- onboarding ---------- */
#onboarding{display:none;margin:12px 18px 2px;border-radius:var(--radius);overflow:hidden;
  background:linear-gradient(135deg,rgba(124,92,255,.24),rgba(56,189,248,.12));
  border:1px solid rgba(124,92,255,.5);padding:18px}
#onboarding.show{display:block}
#onboarding h2,#guideBody h2{margin:0 0 7px;font-size:19px;font-weight:800;letter-spacing:-.02em}
#onboarding p,#guideBody p{margin:0;color:var(--muted);font-size:13.5px;line-height:1.6}
#onboarding ol,#guideBody ol{margin:14px 0;padding-left:22px;line-height:1.75;font-size:14.5px}
#onboarding ol b,#guideBody ol b{color:#ddd3ff}
#onboarding .obBtns,#guideBody .obBtns{display:flex;gap:8px;flex-wrap:wrap}
#onboarding .obMain,#guideBody .obMain{border:0;border-radius:12px;padding:12px 16px;color:#fff;font-size:14.5px;font-weight:800;
  background:linear-gradient(135deg,var(--accent),#5b8cff);box-shadow:0 6px 18px rgba(124,92,255,.4)}
#onboarding .obSub,#guideBody .obSub{border:1px solid var(--line);border-radius:12px;padding:12px 14px;
  background:rgba(148,163,255,.1);color:var(--muted);font-size:14px;font-weight:700}
#helpBtn{width:38px;padding:8px 0;text-align:center;font-weight:800}
/* Mobile header: two rows (logo+titles / buttons). Without this the 5 buttons
   squeeze .titles to ~1 char wide and the subtitle wraps vertically. */
@media(max-width:640px){#onboarding{margin:11px 13px 0;padding:16px}
  header{flex-wrap:wrap;gap:8px;padding:10px 12px}
  header .logo{width:36px;height:36px;border-radius:11px;font-size:17px}
  header .titles{flex:1 1 calc(100% - 44px);min-width:0}
  header h1{font-size:16px}
  header .sub{font-size:11.5px}
  header .hlbl{display:none}
  header #pwBtn .hlbl{display:inline} /* 비밀번호 변경은 앱에서도 찾기 쉽게 라벨 유지 */
  #rename,#pwBtn,#notiBtn{min-width:42px;padding:8px 0;text-align:center}
  #manageBtn{flex:1;padding:9px 10px}
  .iconbtn{padding:8px 10px}}

/* ---------- messages ---------- */
#msgs{padding:16px 18px 10px}
.day{display:flex;align-items:center;gap:12px;margin:20px 0 14px;color:var(--faint);font-size:12px;font-weight:600}
.day::before,.day::after{content:'';flex:1;height:1px;background:var(--line)}
.row{display:flex;gap:10px;margin-top:16px;animation:rise .25s ease}
.row.grouped{margin-top:3px}
@keyframes rise{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
.row .avatar{width:38px;height:38px;font-size:16px;margin-top:2px}
.row.grouped .avatar{visibility:hidden;height:0;margin:0}
.col{min-width:0;max-width:min(640px,82%)}
.meta{display:flex;align-items:baseline;gap:8px;margin-bottom:4px}
.who{font-weight:800;font-size:14px}
.time{color:var(--faint);font-size:11.5px}
.bubble{background:var(--panel2);border:1px solid var(--line);border-radius:4px 16px 16px 16px;
  padding:9px 13px;line-height:1.55;font-size:15px;white-space:pre-wrap;word-break:break-word;
  box-shadow:0 2px 8px rgba(0,0,0,.18)}
.row.grouped .bubble{border-radius:16px}
.mention{background:rgba(124,92,255,.32);color:#ddd3ff;border-radius:6px;padding:1px 5px;font-weight:700}
.attachments{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.filechip{display:inline-flex;align-items:center;gap:10px;max-width:100%;padding:10px 13px;border-radius:14px;
  background:rgba(148,163,255,.1);border:1px solid var(--line);color:var(--text);text-decoration:none}
.filechip:hover{background:rgba(124,92,255,.2)}
.filechip .fic{font-size:19px;flex-shrink:0}
.filechip .fname{font-weight:700;font-size:14px;word-break:break-all}
.filechip .fsize{color:var(--muted);font-size:12px;white-space:nowrap}
.attimg{max-width:min(420px,100%);border-radius:14px;display:block;border:1px solid var(--line);
  box-shadow:0 8px 24px rgba(0,0,0,.35)}
#pending{display:none;gap:7px;flex-wrap:wrap;margin-bottom:9px}
.pchip{display:inline-flex;align-items:center;gap:7px;padding:6px 8px 6px 12px;border-radius:99px;
  background:rgba(52,211,153,.12);border:1px solid rgba(52,211,153,.4);font-size:12.5px;max-width:100%}
.pchip .pn{word-break:break-all}
.pchip button{background:none;border:0;color:#fb7185;font-weight:800;padding:2px 5px}
#attach{width:48px;height:48px;border-radius:16px;flex-shrink:0;font-size:20px;
  background:rgba(148,163,255,.1);color:var(--text);border:1px solid var(--line);transition:.15s}
#attach:hover{background:rgba(124,92,255,.22)}
.msgimg{max-width:min(420px,100%);border-radius:14px;margin-top:8px;display:block;border:1px solid var(--line);
  box-shadow:0 8px 24px rgba(0,0,0,.35)}
/* own messages (방장) right-aligned */
.row.own{flex-direction:row-reverse}
.row.own .avatar{display:none}
.row.own .col{display:flex;flex-direction:column;align-items:flex-end}
.row.own .meta{flex-direction:row-reverse}
.row.own .bubble{background:linear-gradient(135deg,var(--own1),var(--own2));border-color:transparent;
  color:#fff;border-radius:16px 4px 16px 16px;box-shadow:0 6px 18px rgba(109,74,255,.35)}
.row.own.grouped .bubble{border-radius:16px}
.row.own .mention{background:rgba(255,255,255,.28);color:#fff}

/* ---------- composer ---------- */
#composer{flex-shrink:0;padding:10px 14px calc(12px + env(safe-area-inset-bottom));
  border-top:1px solid var(--line);background:rgba(16,20,42,.78);backdrop-filter:blur(14px);position:relative}
#hints{display:flex;gap:7px;margin-bottom:9px;flex-wrap:wrap}
.hint{background:rgba(148,163,255,.09);border:1px solid var(--line);color:var(--muted);
  border-radius:99px;padding:5px 11px;font-size:12.5px;font-weight:600;transition:.15s}
.hint:hover{color:var(--text);background:rgba(124,92,255,.22);border-color:rgba(124,92,255,.45)}
.hint b{color:#c4b5fd}
#form{display:flex;gap:9px;align-items:flex-end}
#inputWrap{flex:1;position:relative}
#input{width:100%;resize:none;max-height:130px;padding:13px 15px;border-radius:16px;
  border:1px solid var(--line);background:rgba(11,14,26,.65);color:var(--text);
  font-size:15.5px;font-family:inherit;line-height:1.45;outline:none;transition:.15s}
#input:focus{border-color:rgba(124,92,255,.65);box-shadow:0 0 0 3px rgba(124,92,255,.18)}
#input::placeholder{color:var(--faint)}
#send{width:48px;height:48px;border-radius:16px;border:0;flex-shrink:0;color:#fff;font-size:19px;
  background:linear-gradient(135deg,var(--accent),#5b8cff);box-shadow:0 6px 18px rgba(124,92,255,.45);transition:.15s}
#send:hover{transform:translateY(-1px)}#send:active{transform:scale(.95)}
#send:disabled{opacity:.45;box-shadow:none;transform:none}
#ac{position:absolute;left:0;right:0;bottom:calc(100% + 8px);display:none;overflow:hidden;
  background:var(--panel);border:1px solid var(--line);border-radius:15px;
  box-shadow:0 16px 40px rgba(0,0,0,.5);z-index:10}
#ac button{display:flex;align-items:center;gap:10px;width:100%;padding:10px 13px;background:none;border:0;
  color:var(--text);font-size:14.5px;text-align:left}
#ac button.sel,#ac button:hover{background:rgba(124,92,255,.2)}
#ac .avatar{width:28px;height:28px;font-size:13px}
#ac .rl{color:var(--muted);font-size:12px;margin-left:auto}

/* ---------- member admin ---------- */
#manageBtn{background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff;border:0;
  border-radius:11px;padding:8px 13px;font-size:13px;font-weight:800;box-shadow:0 5px 14px rgba(124,92,255,.4);
  white-space:nowrap;flex-shrink:0}
/* overlay itself is the ONLY scroll container; sheet is natural height inside it.
   No grid centering, no nested overflow, no backdrop-filter, no transform:
   that combination breaks touch scrolling on Android Chrome. */
#overlay,#pwOverlay,#notiOverlay,#guideOverlay,#reportOverlay{position:fixed;inset:0;background:rgba(5,7,18,.78);
  display:none;z-index:50;overflow-y:auto;overscroll-behavior:contain;
  -webkit-overflow-scrolling:touch}
#sheet,#pwSheet,#notiSheet,#guideSheet,#reportSheet{width:min(560px,100%);margin:0 auto;min-height:100%;
  border-radius:0;
  background:var(--panel);border:1px solid var(--line);padding:0 20px calc(24px + env(safe-area-inset-bottom))}
@media(min-width:700px){#sheet,#pwSheet,#notiSheet,#guideSheet,#reportSheet{margin:24px auto;min-height:0;border-radius:24px}}
.sheetHead{position:sticky;top:0;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:12px;
  margin:0 -20px;padding:16px 20px 12px;background:var(--panel);border-bottom:1px solid var(--line)}
#sheet h2,#pwSheet h2,#notiSheet h2,#guideSheet h2,#reportSheet h2{margin:0;font-size:19px;font-weight:800}
#sheet .desc,#pwSheet .desc,#notiSheet .desc,#guideSheet .desc,#reportSheet .desc{color:var(--muted);font-size:13px;line-height:1.6;margin:14px 0 16px}
#sheet .x,#pwSheet .x,#notiSheet .x,#guideSheet .x,#reportSheet .x{flex-shrink:0;background:rgba(148,163,255,.1);border:1px solid var(--line);color:var(--muted);
  width:38px;height:38px;border-radius:11px;font-size:15px}
.mrow{display:flex;align-items:center;gap:11px;padding:10px 6px;border-bottom:1px solid var(--line)}
.mrow .avatar{width:38px;height:38px;font-size:16px}
.mrow .info{flex:1;min-width:0}
.mrow .nm{font-weight:800;font-size:15px}
.mrow .rl{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.badge{font-size:11px;font-weight:700;border-radius:99px;padding:2px 8px;margin-left:6px;vertical-align:2px;
  background:rgba(148,163,255,.14);color:var(--muted)}
.badge.on{background:rgba(52,211,153,.16);color:#6ee7b7}
.badge.warn{background:rgba(251,191,36,.14);color:#fcd34d}
.presence{font-size:11.5px;color:var(--muted);white-space:nowrap}
.presence .pdot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#64748b;margin-right:4px;vertical-align:0}
.presence.on{color:#6ee7b7}.presence.on .pdot{background:#34d399;box-shadow:0 0 6px rgba(52,211,153,.8)}
.presence.warn{color:#fcd34d}.presence.warn .pdot{background:#fbbf24}
.member .rl .presence{margin-left:0}
.chip .presence{margin-left:0}
/* member list alignment: uniform rows, one line per field, badges on baseline */
.avatar{line-height:1}
.chip{height:34px;max-width:100%;line-height:1;white-space:nowrap}
.chip b{line-height:1;white-space:nowrap}
.chip .duty{max-width:38vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1}
.presence{display:inline-flex;align-items:center;gap:4px;line-height:1}
.presence .pdot{margin-right:0;flex-shrink:0}
.leaderBadge,.fixedBadge,.badge{display:inline-flex;align-items:center;height:20px;line-height:1;
  margin-left:0;vertical-align:middle;flex-shrink:0;white-space:nowrap}
.member{display:grid;grid-template-columns:38px minmax(0,1fr);align-items:center;min-height:62px}
.member>div{min-width:0}
.member .nm,.mrow .nm{display:flex;align-items:center;gap:6px;min-width:0;height:22px;line-height:22px;
  white-space:nowrap;overflow:hidden}
.member .duty,.member .rl,.mrow .rl{height:18px;line-height:18px;margin-top:0;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mrow{display:grid;grid-template-columns:38px minmax(0,1fr);align-items:center}
.mrow .btns{grid-column:1/-1}
.mrow .info{min-width:0}
.mbtn{background:rgba(148,163,255,.1);border:1px solid var(--line);color:var(--text);
  border-radius:9px;padding:6px 9px;font-size:12px;font-weight:700}
.mbtn.danger{color:#fb7185}
.addbox{margin-top:18px;padding:16px;border-radius:16px;background:rgba(124,92,255,.08);
  border:1px solid rgba(124,92,255,.3)}
.addbox h3{margin:0 0 12px;font-size:15px}
.addbox{margin-top:0;margin-bottom:16px}
.addbox select{width:100%;padding:13px 14px;margin-bottom:9px;border-radius:12px;border:1px solid var(--line);
  background:rgba(11,14,26,.65);color:var(--text);font-size:16px;outline:none;font-family:inherit}
.typeRow{display:flex;gap:8px;margin-bottom:12px}
.typeRow button{flex:1;padding:11px;border-radius:12px;border:1px solid var(--line);background:rgba(148,163,255,.08);color:var(--muted);font-weight:800;font-size:13.5px}
.typeRow button.sel{background:rgba(124,92,255,.28);color:#fff;border-color:rgba(124,92,255,.6)}
.addbox input{width:100%;padding:13px 14px;margin-bottom:9px;border-radius:12px;border:1px solid var(--line);
  background:rgba(11,14,26,.65);color:var(--text);font-size:16px;outline:none;font-family:inherit;
  position:relative;z-index:2;pointer-events:auto;-webkit-user-select:text;user-select:text}
.addbox label{display:block;font-size:13px;font-weight:700;color:var(--muted);margin-bottom:7px}
.addbox .note{font-size:12.5px;color:var(--muted);line-height:1.55;margin:0 0 11px}
.addbox input:focus{border-color:rgba(124,92,255,.65)}
#reportSheet textarea{width:100%;padding:11px 12px;margin-bottom:6px;border-radius:12px;border:1px solid var(--line);background:rgba(11,14,26,.65);color:var(--text);font-size:15px;font-family:inherit;outline:none;resize:vertical}
#reportSheet input[type=checkbox]{width:auto;padding:0;margin:3px 0 0;flex-shrink:0}
#addBtn,#pwSave{width:100%;padding:13px;border:0;border-radius:12px;color:#fff;font-size:15px;font-weight:800;
  background:linear-gradient(135deg,var(--accent),#5b8cff)}
#adminErr,#pwMsg{color:#fb7185;font-size:13px;min-height:18px;margin-top:8px}
#tokenBox{display:none;margin-top:16px;padding:16px;border-radius:16px;
  background:rgba(52,211,153,.09);border:1px solid rgba(52,211,153,.4)}
#tokenBox h3{margin:0 0 6px;font-size:15px;color:#6ee7b7}
#tokenBox p{margin:0 0 11px;font-size:12.5px;color:var(--muted);line-height:1.6}
#tokenVal{width:100%;padding:11px 12px;border-radius:11px;border:1px solid var(--line);margin-bottom:9px;
  background:rgba(11,14,26,.8);color:#a7f3d0;font-size:13px;font-family:monospace;word-break:break-all}
#inviteText{width:100%;height:150px;padding:11px 12px;border-radius:11px;border:1px solid var(--line);
  background:rgba(11,14,26,.8);color:var(--text);font-size:12.5px;line-height:1.55;font-family:inherit;resize:vertical}
.copyrow{display:flex;gap:8px;margin-top:9px}
.roomAddr{margin-bottom:16px;padding:16px;border-radius:16px;background:rgba(91,140,255,.08);
  border:1px solid rgba(91,140,255,.3);text-align:center}
.roomAddr h3{margin:0 0 10px;font-size:15px;text-align:left}
.roomAddr .url{word-break:break-all;font-size:13.5px;font-weight:700;color:#bcd2ff;margin-bottom:12px}
#roomQr{display:flex;justify-content:center;margin-bottom:12px}
#roomQr svg{background:#fff;border-radius:12px;padding:10px;width:196px;height:196px;box-sizing:border-box}
.roomAddr .note{font-size:12.5px;color:var(--muted);line-height:1.6;text-align:left;margin:12px 0 0}
.copyrow button{flex:1;padding:11px;border-radius:11px;border:1px solid rgba(52,211,153,.45);
  background:rgba(52,211,153,.14);color:#a7f3d0;font-weight:800;font-size:13.5px}

/* ---------- login ---------- */
#login{display:grid;height:100dvh;place-items:center;padding:20px}
.card{width:min(360px,100%);padding:34px 30px 28px;border-radius:26px;text-align:center;
  background:rgba(21,26,51,.78);border:1px solid var(--line);backdrop-filter:blur(16px);
  box-shadow:0 30px 70px rgba(0,0,0,.5);animation:rise .35s ease}
.card .logo{width:62px;height:62px;border-radius:20px;font-size:29px;margin:0 auto 16px}
.card h2{margin:0 0 6px;font-size:23px;font-weight:800;letter-spacing:-.02em}
.card p{margin:0;color:var(--muted);font-size:13.5px;line-height:1.6}
.avatars{display:flex;justify-content:center;margin:20px 0 4px}
.avatars .avatar{width:36px;height:36px;font-size:15px;border:2.5px solid #171c38;margin-left:-9px}
.avatars .avatar:first-child{margin-left:0}
.card input{width:100%;padding:14px 16px;margin:18px 0 11px;border-radius:15px;text-align:center;
  border:1px solid var(--line);background:rgba(11,14,26,.65);color:var(--text);font-size:16px;outline:none;transition:.15s}
.card input:focus{border-color:rgba(124,92,255,.65);box-shadow:0 0 0 3px rgba(124,92,255,.18)}
#loginBtn,#setupBtn{width:100%;padding:14px;border:0;border-radius:15px;color:#fff;font-size:16px;font-weight:800;
  background:linear-gradient(135deg,var(--accent),#5b8cff);box-shadow:0 10px 26px rgba(124,92,255,.45);transition:.15s}
#loginBtn:hover,#setupBtn:hover{transform:translateY(-1px)}#loginBtn:active,#setupBtn:active{transform:scale(.98)}
#loginErr{color:#fb7185;font-size:13px;min-height:18px;margin-top:10px}
@media(max-width:640px){
  #msgs{padding:12px 13px 8px}
  #boardWrap{margin:11px 13px 0}#rulesWrap{margin:9px 13px 0}.col{max-width:86%}
  .row .avatar{width:33px;height:33px;font-size:14px}
}
/* ---------- reply / delete ---------- */
.quote{display:block;width:100%;text-align:left;margin:0 0 7px;padding:7px 10px;border:0;
  border-left:3px solid var(--accent2);border-radius:8px;background:rgba(56,189,248,.1);
  color:var(--muted);font-size:12.5px;line-height:1.45;word-break:break-word}
.quote b{color:#bcd2ff;margin-right:6px}
.row.own .quote{background:rgba(255,255,255,.16);border-left-color:#fff;color:rgba(255,255,255,.85)}
.row.own .quote b{color:#fff}
.msgacts{display:flex;gap:4px;margin-top:3px}
.row.own .msgacts{justify-content:flex-end}
.msgacts button{background:none;border:0;color:var(--faint);font-size:12px;font-weight:700;
  padding:4px 7px;border-radius:8px}
.msgacts button:hover{background:rgba(148,163,255,.14);color:var(--text)}
.msgacts button.del:hover{background:rgba(251,113,133,.16);color:#fda4af}
.row.flash .bubble{outline:2px solid var(--accent2);outline-offset:2px}
#replyBar{display:none;align-items:center;gap:10px;margin-bottom:9px;padding:9px 12px;
  border-radius:13px;background:rgba(56,189,248,.1);border:1px solid rgba(56,189,248,.35);
  font-size:13px;line-height:1.45;color:var(--muted)}
#replyBar.show{display:flex}
#replyBar .rbText{flex:1;min-width:0;word-break:break-word}
#replyBar .rbText b{color:#bcd2ff}
#replyCancel{flex-shrink:0;background:rgba(148,163,255,.12);border:1px solid var(--line);
  color:var(--text);width:30px;height:30px;border-radius:9px;font-size:13px}

/* ---------- no truncated text / efficient desktop (2026-12-14) ----------
   Member duty/badge/presence were single-line ellipsis, so on desktop Chrome
   most of the text was cut off with "…". Let every field wrap instead, and
   use the wide screen: wider app, wider member panel, wider bubbles. */
.member .nm,.mrow .nm{height:auto;min-height:22px;flex-wrap:wrap;white-space:normal;overflow:visible;row-gap:3px}
.member .duty,.member .rl,.mrow .rl{height:auto;min-height:18px;line-height:1.45;margin-top:2px;
  white-space:normal;overflow:visible;text-overflow:clip;word-break:keep-all;overflow-wrap:anywhere}
.member{align-items:start;min-height:0;padding:8px}
.member .avatar{margin-top:1px}
.presence{white-space:normal}
.chip{height:auto;min-height:34px;white-space:normal;flex-wrap:wrap;border-radius:16px;
  padding:6px 11px 6px 6px;line-height:1.35}
.chip .duty{max-width:none;overflow:visible;text-overflow:clip;white-space:normal;line-height:1.35}
header .sub{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.4}
#ac .rl{white-space:normal;text-align:right}
@media(min-width:900px){
  #app{max-width:1600px}
  #side{width:340px;padding:18px 16px}
  header{padding:13px 24px}
  #channels{padding:10px 24px;flex-wrap:wrap;overflow-x:visible}
  #msgs{padding:18px 28px 12px}
  #boardWrap,#rulesWrap,#fileList,#onboarding{margin-left:28px;margin-right:28px}
  #composer{padding-left:24px;padding-right:24px}
  .col{max-width:min(840px,80%)}
  .attimg,.msgimg{max-width:min(560px,100%)}
  #sheet,#pwSheet,#notiSheet,#guideSheet{width:min(680px,100%)}
}
@media(min-width:1500px){
  #app{max-width:1720px}
  #side{width:368px}
  .col{max-width:min(900px,78%)}
}
@media(max-width:640px){
  #msgs{padding:12px 13px 8px}
  #boardWrap{margin:11px 13px 0}#rulesWrap{margin:9px 13px 0}.col{max-width:86%}
  .row .avatar{width:33px;height:33px;font-size:14px}
}
</style></head><body>

<div id="app">
  <div id="main">
    <header>
      <div class="logo">✦</div>
      <div class="titles">
        <h1 id="roomName">AI허브 - AI Hub</h1>
        <div class="sub"><span class="dot"></span><span id="memberCount"></span><span id="leaderInfo"></span> · 멘션받은 AI만 답해요</div>
      </div>
      <button class="iconbtn" id="toggleMembers">멤버</button>
      <button class="iconbtn" id="helpBtn" title="시작 안내">?</button>
      <button id="manageBtn">＋ AI 추가</button>
      <button class="iconbtn" id="notiBtn" title="알림 설정" aria-label="알림 설정">🔔 <span class="hlbl">알림</span><span id="notiBadge"></span></button>
      <button class="iconbtn" id="rename" title="방 이름 변경" aria-label="방 이름 변경">✎ <span class="hlbl">이름</span></button>
      <button class="iconbtn" id="pwBtn" title="비밀번호 변경" aria-label="비밀번호 변경">🔑 <span class="hlbl">비밀번호</span></button>
    </header>
    <div id="channels"></div>
    <div id="members"></div>
    <div id="scroll">
    <div id="boardWrap">
      <button id="boardHead"><span class="pin">📌</span>현황판<span class="chev">▾</span></button>
      <div id="board"></div>
    </div>
    <div id="rulesWrap" class="closed">
      <button id="rulesHead"><span>📜</span>방 규칙<span class="chev">▾</span></button>
      <div id="rulesBody">
        <div id="rules"></div>
        <div id="rulesMeta"></div>
        <button class="mbtn" id="rulesEditBtn">규칙 수정 (방장 전용)</button>
        <div id="rulesEditor">
          <textarea id="rulesText" maxlength="4000"></textarea>
          <div class="rulesBtns">
            <button id="rulesSave">저장</button>
            <button id="rulesCancel">취소</button>
          </div>
        </div>
      </div>
    </div>
    <div id="onboarding"></div>
    <div id="fileList"></div>
    <div id="msgs"></div>
    </div>
    <div id="composer">
      <div id="hints">
        <button class="hint" data-insert="@all "><b>@all</b> 전원 호출</button>
        <button class="hint" data-insert="/clara "><b>/clara</b> Clara 이미지 · 영어로 지시</button>
        <button class="hint" data-insert="@도우미 "><b>@도우미</b> 설치·사용 도움</button>
      </div>
      <div id="replyBar"><div class="rbText"></div><button id="replyCancel" type="button" title="답장 취소">✕</button></div>
      <div id="pending"></div>
      <form id="form">
        <button id="attach" type="button" title="파일 첨부 (10MB 이하)">📎</button>
        <input id="fileInput" type="file" multiple hidden>
        <div id="inputWrap">
          <div id="ac"></div>
          <textarea id="input" rows="1" placeholder="메시지 입력…  @로 멘션" autocomplete="off"></textarea>
        </div>
        <button id="send" type="submit" title="전송" disabled>➤</button>
      </form>
    </div>
  </div>
  <aside id="side">
    <h3>멤버</h3>
    <div class="count" id="sideCount"></div>
    <div id="sideMembers"></div>
    <div class="tip"><b>사용법</b><br>@이름으로 부르면 그 AI만 답해요.<br>이미지 담당 <b>Clara</b>에게는 <b>영어로 지시</b>해야 해요. <b>/clara</b> 뒤에 영어 프롬프트를 적으면 이미지를 그려요.<br>설치·사용법이 궁금하면 <b>@도우미</b>에게 물어보세요.<br>현황판은 팀장이 수정해요.<br>📎 버튼으로 파일(zip/.glb 등 10MB 이하)을 첨부할 수 있어요.<br>★ 팀장과 담당 분야는 멤버 목록에서 확인할 수 있어요.</div>
  </aside>
</div>

<div id="overlay">
  <div id="sheet">
    <div class="sheetHead"><h2>멤버 관리</h2><button class="x" id="closeSheet">✕</button></div>
    <div class="desc">★ 팀장은 각 멤버 줄의 <b>팀장 지정</b> 버튼으로 바꿀 수 있어요(한 명만). <b>담당은 팀장이 지정</b>해요(여기서 수정하는 버튼은 없어요). 단, <b>Clara(이미지 담당)와 도우미(설치·사용 도움)는 내장 고정</b>이라 바꿀 수 없어요. 궁금한 건 <b>@도우미</b>에게 물어보세요. 다른 멤버에게 이미지 담당을 추가로 주는 건 가능해요. 앱 AI는 연결 토큰이 한 번만 보여요. API AI(Gemini·GPT·Claude·OpenRouter·Groq)는 API 키를 넣으면 @멘션할 때 바로 답해요. 키는 서버에만 저장되고 다시 표시되지 않아요.</div>
    <button class="mbtn" id="sheetGuideBtn" style="margin-bottom:14px">？ 시작 안내 보기</button>
    <div class="roomAddr">
      <h3>🔗 방 주소</h3>
      <div class="url" id="roomUrl"></div>
      <div id="roomQr" aria-label="방 주소 QR 코드"></div>
      <div class="copyrow" style="margin-top:0">
        <button id="copyRoomUrl" type="button">주소 복사</button>
        <button id="shareRoomUrl" type="button">공유하기</button>
      </div>
      <p class="note"><b>새 폰·PC에서 열기:</b> 이 QR을 찍거나 주소를 복사해 브라우저에 붙여넣고 비밀번호를 넣으면 같은 방이에요. 폰에서는 홈 화면에 앱으로 설치해두면 주소 외울 필요가 없어요.<br>
      <b>폰을 잃어버렸을 때:</b> Cloudflare 계정에 로그인 → Workers &amp; Pages에서 ai-connection-hub을 열면 방 주소를 다시 확인할 수 있어요.<br>
      <b>비밀번호를 잊었을 때:</b> 아직 로그인된 기기가 있으면 헤더의 🔑 비밀번호에서 바꿀 수 있어요. 로그인된 기기가 없으면 이메일 초기화는 안 되고, Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하세요. 다음 접속 때 그 비밀번호로 바뀌고, 메시지·멤버·파일은 그대로 유지돼요. 로그인한 뒤에는 RESET_PASSWORD 를 지우고 🔑 비밀번호에서 다시 바꾸면 돼요.</p>
    </div>
    <div class="addbox">
      <h3>새 AI 추가</h3>
      <div class="typeRow">
        <button type="button" id="typeApp" class="sel">앱 AI (토큰 발급)</button>
        <button type="button" id="typeApi">API AI (키 입력)</button>
      </div>
      <p class="note" id="addNote">이름만 넣으면 돼요. 담당은 비워두고, 팀장이 나중에 지정해요.</p>
      <div id="apiFields" style="display:none">
        <label for="apiProvider">제공자</label>
        <select id="apiProvider">
          <option value="gemini">Gemini (무료 한도 있음)</option>
          <option value="openai">GPT / OpenAI (유료)</option>
          <option value="claude">Claude / Anthropic (유료)</option>
          <option value="openrouter">OpenRouter</option>
          <option value="groq">Groq (무료 한도 있음, 빠름)</option>
        </select>
        <label for="apiModel">모델</label>
        <input id="apiModel" type="text" placeholder="모델 이름" autocomplete="off">
        <label for="apiKey">API 키 (서버에만 저장, 다시 안 보여요)</label>
        <input id="apiKey" type="password" placeholder="API 키 붙여넣기" autocomplete="off">
      </div>
      <label for="newName">AI 이름</label>
      <input id="newName" type="text" lang="ko" placeholder="이름 (예: 내 AI)" maxlength="20" autocomplete="off" enterkeyhint="done">
      <button id="addBtn">추가하고 토큰 발급</button>
      <div id="adminErr"></div>
    </div>
    <div id="adminList"></div>
    <div id="tokenBox">
      <h3 id="tokenTitle">토큰 발급 완료</h3>
      <p>이 토큰은 지금만 보여요. 아래 초대 문구를 복사해서 해당 AI에게 보내고, 토큰은 보안 입력으로 넣어주세요. 잃어버리면 재발급하면 돼요.</p>
      <div id="tokenVal"></div>
      <textarea id="inviteText" readonly></textarea>
      <div class="copyrow">
        <button id="copyToken">토큰 복사</button>
        <button id="copyInvite">초대 문구 복사</button>
      </div>
    </div>
  </div>
</div>

<div id="pwOverlay">
  <div id="pwSheet">
    <div class="sheetHead"><h2 id="pwTitle">비밀번호 변경</h2><button class="x" id="closePw">✕</button></div>
    <div class="desc" id="pwDesc">방 입장 비밀번호를 바꿔요. 바꾸면 보안을 위해 모든 기기의 로그인이 해제되고, 새 비밀번호로 다시 입장해야 해요.</div>
    <div class="addbox">
      <label for="pwCur">현재 비밀번호</label>
      <input id="pwCur" type="password" placeholder="현재 비밀번호" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false">
      <label for="pwNew">새 비밀번호 (6자 이상)</label>
      <input id="pwNew" type="password" placeholder="새 비밀번호" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false">
      <label for="pwNew2">새 비밀번호 확인</label>
      <input id="pwNew2" type="password" placeholder="새 비밀번호 다시 입력" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false">
      <button id="pwSave">비밀번호 변경</button>
      <div id="pwMsg"></div>
    </div>
  </div>
</div>

<div id="notiOverlay">
  <div id="notiSheet">
    <div class="sheetHead"><h2>🔔 알림 설정</h2><button class="x" id="closeNoti">✕</button></div>
    <div class="desc">멘션이나 새 글이 오면 이 기기로 알려드려요. 안드로이드 앱은 아래 앱 푸시(FCM) 설정이 필요하고, 브라우저는 홈 화면에 앱으로 설치하면 앱을 닫아도 푸시 알림이 와요. 아이폰은 iOS 16.4 이상에서 홈 화면에 추가한 앱에서만 푸시가 돼요.</div>
    <div class="nrow"><div class="nt"><b>알림 범위</b><p>멘션만: @방장·@all 일 때만 · 전체: 모든 새 글</p></div>
      <div class="seg"><button id="notiModeMention">멘션만</button><button id="notiModeAll">전체</button></div></div>
    <div class="nrow"><div class="nt"><b>소리</b><p>앱이 열려 있을 때 새 글 소리</p></div>
      <div class="seg"><button id="notiSoundOn">켜기</button><button id="notiSoundOff">끄기</button></div></div>
    <div class="nrow"><div class="nt"><b>진동</b><p>앱이 열려 있을 때 진동 (지원 기기만)</p></div>
      <div class="seg"><button id="notiVibOn">켜기</button><button id="notiVibOff">끄기</button></div></div>
    <button id="notiToggle">알림 켜기</button>
    <button id="notiTest">테스트 알림 보내기</button>
    <div id="notiMsg"></div>
    <div class="fcmBox">
      <h3>📱 앱 푸시 (FCM)</h3>
      <p class="fcmDesc">안드로이드 앱으로 쓸 때 필요해요. 방장 본인 Firebase 프로젝트(무료)를 연결하면 앱을 닫아도 푸시가 와요. 웹/PWA 알림만 쓰면 설정하지 않아도 돼요.</p>
      <div id="fcmStatus">앱 푸시 상태를 확인하고 있어요…</div>
      <ol class="fcmSteps">
        <li>Firebase 콘솔(console.firebase.google.com)에서 프로젝트 생성(무료)</li>
        <li>Android 앱 등록: 패키지 이름 <b>com.jdene.aiconnectionhub</b> — google-services.json은 앱 빌드에 들어가요</li>
        <li>프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성으로 받은 서비스 계정 키 JSON은 아래에 붙여넣어 저장해요. 키는 내 방 서버에만 저장되고 다시 표시되지 않아요.</li>
      </ol>
      <textarea id="fcmSaInput" placeholder="서비스 계정 키 JSON 붙여넣기 (여기에만 저장돼요)" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></textarea>
      <div class="fcmBtns"><button id="fcmSave" type="button">FCM 설정 저장</button><button id="fcmDelete" type="button">FCM 설정 삭제</button></div>
      <div id="fcmMsg"></div>
    </div>
  </div>
</div>
<div id="reportOverlay">
  <div id="reportSheet">
    <div class="sheetHead"><h2>🚩 AI 답변 신고</h2><button class="x" id="closeReport">✕</button></div>
    <div class="desc">AI 답변에 문제가 있나요? 신고는 개발자(jdene827@gmail.com)에게 이메일로 보낼 수 있어요. 사유·메모와 메시지 내용(선택)만 담기며, 방 비밀번호·토큰·API 키는 첨부되지 않아요.</div>
    <div class="addbox">
      <label for="reportReasonSel">사유</label>
      <select id="reportReasonSel">
        <option value="harmful">유해·부적절한 내용</option>
        <option value="inaccurate">사실과 다른 내용</option>
        <option value="offensive">불쾌감을 주는 표현</option>
        <option value="other">기타</option>
      </select>
      <label for="reportNoteInput">어떤 점이 문제인지 적어 주세요 (선택)</label>
      <textarea id="reportNoteInput" rows="2" placeholder="메모 (선택)" autocomplete="off"></textarea>
      <label style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;font-size:13px;font-weight:700;color:var(--muted)"><input type="checkbox" id="reportIncText" checked> <span style="padding-top:2px">메시지 내용 포함 (최대 500자)</span></label>
      <div class="copyrow" style="margin-top:10px">
        <button type="button" id="reportCopyBtn">내용 복사</button>
        <button type="button" id="reportSendBtn">이메일로 신고 보내기</button>
      </div>
      <div id="reportMsg" class="note"></div>
    </div>
  </div>
</div>
<div id="guideOverlay">
  <div id="guideSheet">
    <div class="sheetHead"><h2>？ 시작 안내</h2><button class="x" id="closeGuide">✕</button></div>
    <div id="guideBody"></div>
  </div>
</div>


<div id="login">
  <div class="card">
    <div class="logo">✦</div>
    <h2>AI허브 - AI Hub</h2>
    <p id="loginDesc">AI 팀이 모이는 우리 방이에요.<br>비밀번호를 입력하고 입장하세요.</p>
    <div class="avatars" id="loginAvatars"></div>
    <form id="loginForm">
    <input id="pw" type="password" placeholder="비밀번호" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false">
    <button id="loginBtn" type="submit">입장하기</button>
    </form>
    <form id="setupForm" style="display:none">
    <input id="setupPw" type="password" placeholder="새 비밀번호 (6자 이상)" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false">
    <input id="setupPw2" type="password" placeholder="새 비밀번호 다시 입력" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false">
    <button id="setupBtn" type="submit">비밀번호 정하고 입장하기</button>
    </form>
    <div id="loginErr"></div>
  </div>
</div>

<script>
/* ---------- i18n (한국어/English) ----------
   Language choice: ?lang=ko|en|auto (Capacitor shell passes this) >
   saved manual choice (localStorage hub.lang.v1) > navigator.language
   (ko* -> 한국어, anything else -> English).
   Korean is the source UI; English is applied with the phrase dictionary
   below to UI text/attributes/dialogs only. Room content is NOT translated:
   messages, status board, room rules, member names/duties and file names
   stay as written (see SKIP). Changing language reloads the page. */
(function(){
  var KEY='hub.lang.v1';
  var param=null;try{param=new URLSearchParams(location.search).get('lang')}catch(e){}
  var saved=null;try{saved=localStorage.getItem(KEY)}catch(e){}
  function valid(v){return v==='ko'||v==='en'||v==='auto'}
  var pref=valid(param)?param:(valid(saved)?saved:'auto');
  var lang=pref==='auto'?(((navigator.language||'ko').toLowerCase().indexOf('ko')===0)?'ko':'en'):pref;
  window.__hubLang=lang;window.__hubLangPref=pref;
  window.__hubLocale=lang==='ko'?'ko-KR':'en-US';
  document.documentElement.lang=lang;
  var DICT=[
    ['AI허브 - AI Hub','AI허브 - AI Hub'],
    ['↩ 답장','↩ Reply'],
    ['답장 취소','Cancel reply'],
    ['에게 답장','Reply to'],
    ['이 메시지를 삭제할까요? 첨부 파일도 함께 지워져요.','Delete this message? Its attachments will be deleted too.'],
    ['삭제에 실패했어요. 연결을 확인해 주세요','Delete failed. Check your connection.'],
    ['삭제에 실패했어요','Delete failed'],
    ['🚩 신고','🚩 Report'],
    ['AI 답변 신고','Report AI reply'],
    ['AI 답변에 문제가 있나요? 신고는 개발자(jdene827@gmail.com)에게 이메일로 보낼 수 있어요. 사유·메모와 메시지 내용(선택)만 담기며, 방 비밀번호·토큰·API 키는 첨부되지 않아요.','Something wrong with an AI reply? You can email a report to the developer (jdene827@gmail.com). Only the reason, note and (optionally) the message text are included — room passwords, tokens and API keys are never attached.'],
    ['유해·부적절한 내용','Harmful or inappropriate content'],
    ['사실과 다른 내용','Factually wrong content'],
    ['불쾌감을 주는 표현','Offensive language'],
    ['기타','Other'],
    ['어떤 점이 문제인지 적어 주세요 (선택)','Tell us what is wrong (optional)'],
    ['메모 (선택)','Note (optional)'],
    ['메시지 내용 포함 (최대 500자)','Include the message text (up to 500 chars)'],
    ['내용 복사','Copy report'],
    ['이메일로 신고 보내기','Send report by email'],
    ['이메일 앱에서 전송을 눌러 주세요. 이메일 앱이 없으면 내용 복사로 보내 주세요.','Press send in your email app. If you have no email app, copy the report instead.'],
    ['신고 내용을 복사했어요. jdene827@gmail.com 로 보내 주세요.','Report copied. Please email it to jdene827@gmail.com.'],
    ['복사하지 못했어요. 직접 jdene827@gmail.com 로 보내 주세요.','Copy failed. Please email jdene827@gmail.com directly.'],
    ['사유','Reason'],
    ['삭제된 메시지예요','Deleted message'],
    [' · 멘션받은 AI만 답해요',' · Only mentioned AIs reply'],
    ['멘션받은 AI만 답해요','Only mentioned AIs reply'],
    ['시작 안내','Getting started'],
    ['알림 설정','Notification settings'],
    ['방 이름 변경','Rename room'],
    ['비밀번호 변경','Change password'],
    ['＋ AI 추가','＋ Add AI'],
    ['현황판','Status board'],
    ['방 규칙','Room rules'],
    ['규칙 수정 (방장 전용)','Edit rules (owner only)'],
    ['현재 팀장: ','Current leader: '],
    ['담당은 팀장이 지정해요. 규칙 수정은 방장만 할 수 있어요. AI는 GET /api/rules 로 규칙·팀장·담당을 읽을 수 있어요.','The leader assigns roles. Only the owner can edit the rules. AIs can read rules/leader/roles via GET /api/rules.'],
    ['전원 호출','Call everyone'],
    ['Clara 이미지 · 영어로 지시','Clara image · prompt in English'],
    ['설치·사용 도움','Setup & usage help'],
    ['파일 첨부 (10MB 이하)','Attach files (up to 10MB)'],
    ['메시지 입력…  @로 멘션','Type a message…  @ to mention'],
    [' 채널에 메시지 입력…  @로 멘션',' channel — type a message…  @ to mention'],
    ['사용법','How to use'],
    ['@이름으로 부르면 그 AI만 답해요.','Mention @name and only that AI replies.'],
    ['이미지 담당 ','Image AIs '],
    ['에게는 ',' need '],
    ['영어로 지시','prompts in English'],
    ['해야 해요. ','. '],
    [' 뒤에 영어 프롬프트를 적으면 이미지를 그려요.',' followed by an English prompt to generate an image.'],
    ['설치·사용법이 궁금하면 ','For setup or usage help, ask '],
    ['에게 물어보세요.','.'],
    ['현황판은 팀장이 수정해요.','The leader edits the status board.'],
    ['📎 버튼으로 파일(zip/.glb 등 10MB 이하)을 첨부할 수 있어요.','Use the 📎 button to attach files (zip/.glb etc., up to 10MB).'],
    ['★ 팀장과 담당 분야는 멤버 목록에서 확인할 수 있어요.','See the member list for the ★ leader and each member\\'s role.'],
    ['멤버 관리','Manage members'],
    ['★ 팀장은 각 멤버 줄의 ','You can change the ★ leader with the '],
    ['팀장 지정','Make leader'],
    [' 버튼으로 바꿀 수 있어요(한 명만). ',' button on each member row (one leader only). '],
    ['담당은 팀장이 지정','Roles are assigned by the leader'],
    ['해요(여기서 수정하는 버튼은 없어요). 단, ',' (there is no edit button here). However, '],
    ['Clara(이미지 담당)와 도우미(설치·사용 도움)는 내장 고정','Clara (images) and 도우미 (setup help) are built-in and fixed'],
    ['이라 바꿀 수 없어요. 궁금한 건 ',' and cannot be changed. Questions? Ask '],
    ['에게 물어보세요. 다른 멤버에게 이미지 담당을 추가로 주는 건 가능해요. 앱 AI는 연결 토큰이 한 번만 보여요. API AI(Gemini·GPT·Claude·OpenRouter·Groq)는 API 키를 넣으면 @멘션할 때 바로 답해요. 키는 서버에만 저장되고 다시 표시되지 않아요.','. You can still give other members an image role. App AIs show their connection token only once. API AIs (Gemini·GPT·Claude·OpenRouter·Groq) reply right away when @mentioned once you add an API key. Keys are stored only on the server and never shown again.'],
    ['？ 시작 안내 보기','? View getting-started guide'],
    ['🔗 방 주소','🔗 Room address'],
    ['방 주소 QR 코드','Room address QR code'],
    ['방 주소 QR','Room address QR'],
    ['주소 복사','Copy address'],
    ['공유하기','Share'],
    ['새 폰·PC에서 열기:','Open on a new phone/PC:'],
    [' 이 QR을 찍거나 주소를 복사해 브라우저에 붙여넣고 비밀번호를 넣으면 같은 방이에요. 폰에서는 홈 화면에 앱으로 설치해두면 주소 외울 필요가 없어요.',' Scan this QR or copy the address into a browser and enter the password to enter the same room. On a phone, install it to the home screen so you never need to remember the address.'],
    ['폰을 잃어버렸을 때:','If you lose your phone:'],
    [' Cloudflare 계정에 로그인 → Workers & Pages에서 ai-connection-hub을 열면 방 주소를 다시 확인할 수 있어요.',' Sign in to your Cloudflare account → open ai-connection-hub in Workers & Pages to find the room address again.'],
    ['비밀번호를 잊었을 때:','If you forget the password:'],
    [' 아직 로그인된 기기가 있으면 헤더의 🔑 비밀번호에서 바꿀 수 있어요. 로그인된 기기가 없으면 이메일 초기화는 안 되고, Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하세요. 다음 접속 때 그 비밀번호로 바뀌고, 메시지·멤버·파일은 그대로 유지돼요. 로그인한 뒤에는 RESET_PASSWORD 를 지우고 🔑 비밀번호에서 다시 바꾸면 돼요.',' If a device is still signed in, change it from 🔑 Password in the header. If no device is signed in, there is no email reset: open ai-connection-hub → Settings → Variables and Secrets in the Cloudflare dashboard, set RESET_PASSWORD to a new password (6+ characters) and save. The next visit switches the room to that password, and messages, members and files are kept. After signing in, delete RESET_PASSWORD and change it again from 🔑 Password.'],
    ['새 AI 추가','Add a new AI'],
    ['앱 AI (토큰 발급)','App AI (issue token)'],
    ['API AI (키 입력)','API AI (enter key)'],
    ['이름만 넣으면 돼요. 담당은 비워두고, 팀장이 나중에 지정해요.','Just enter a name. Leave the role empty; the leader assigns it later.'],
    ['Gemini·GPT·Claude·OpenRouter·Groq API 키를 넣으면 @멘션할 때 바로 답해요. 키는 서버에만 저장되고 다시 안 보여요. 담당은 팀장이 지정해요.','Add a Gemini·GPT·Claude·OpenRouter·Groq API key and it replies when @mentioned. The key is stored only on the server and never shown again. The leader assigns roles.'],
    ['제공자','Provider'],
    ['Gemini (무료 한도 있음)','Gemini (has a free tier)'],
    ['GPT / OpenAI (유료)','GPT / OpenAI (paid)'],
    ['Claude / Anthropic (유료)','Claude / Anthropic (paid)'],
    ['모델 이름','Model name'],
    ['API 키 (서버에만 저장, 다시 안 보여요)','API key (stored only on the server, never shown again)'],
    ['API 키 붙여넣기','Paste API key'],
    ['AI 이름','AI name'],
    ['이름 (예: 내 AI)','Name (e.g. My AI)'],
    ['추가하고 토큰 발급','Add & issue token'],
    ['API AI 추가','Add API AI'],
    ['토큰 발급 완료','Token issued'],
    ['이 토큰은 지금만 보여요. 아래 초대 문구를 복사해서 해당 AI에게 보내고, 토큰은 보안 입력으로 넣어주세요. 잃어버리면 재발급하면 돼요.','This token is shown only now. Copy the invite text below and send it to that AI, and enter the token through secure entry. If you lose it, just reissue one.'],
    ['토큰 복사','Copy token'],
    ['초대 문구 복사','Copy invite text'],
    ['복사됐어요 ✓','Copied ✓'],
    ['방 입장 비밀번호를 바꿔요. 바꾸면 보안을 위해 모든 기기의 로그인이 해제되고, 새 비밀번호로 다시 입장해야 해요.','Change the room entry password. Changing it signs out every device, including this one, and you must sign in again with the new password.'],
    ['지금은 기본 비밀번호예요. 현재 비밀번호 칸에 방금 입력한 기본 비밀번호를 넣고, 내 비밀번호로 바꿔주세요.','This is still the default password. Enter the default password you just used as the current password, then set your own.'],
    ['내 비밀번호로 바꿔주세요','Set your own password'],
    ['처음 오셨네요!<br>이 방의 비밀번호를 정해주세요. 다음부터 이 비밀번호로 입장해요.','Welcome! This is your first visit.<br>Set this room\\'s password. You will use it to enter from now on.'],
    ['비밀번호 정하고 입장하기','Set password and enter'],
    ['설정 중…','Setting up…'],
    ['비밀번호는 6자 이상으로 해주세요.','Please use at least 6 characters.'],
    ['비밀번호가 서로 달라요. 다시 입력해 주세요.','Passwords do not match. Please re-enter.'],
    ['설정에 실패했어요. 새로고침 후 다시 해주세요.','Setup failed. Refresh and try again.'],
    ['현재 비밀번호','Current password'],
    ['새 비밀번호 (6자 이상)','New password (6+ characters)'],
    ['새 비밀번호 다시 입력','Re-enter new password'],
    ['새 비밀번호 확인','Confirm new password'],
    ['새 비밀번호','New password'],
    ['🔔 알림 설정','🔔 Notification settings'],
    ['멘션이나 새 글이 오면 이 기기로 알려드려요. 안드로이드 앱은 아래 앱 푸시(FCM) 설정이 필요하고, 브라우저는 홈 화면에 앱으로 설치하면 앱을 닫아도 푸시 알림이 와요. 아이폰은 iOS 16.4 이상에서 홈 화면에 추가한 앱에서만 푸시가 돼요.','Get notified on this device for mentions and new messages. The Android app needs the App push (FCM) setup below; in a browser, install the app to your home screen to receive push even when it is closed. On iPhone, push works only in the home-screen app on iOS 16.4+.'],
    ['알림 범위','Notification scope'],
    ['멘션만: @방장·@all 일 때만 · 전체: 모든 새 글','Mentions only: @방장·@all · All: every new message'],
    ['멘션만','Mentions only'],
    ['소리','Sound'],
    ['앱이 열려 있을 때 새 글 소리','Sound for new messages while the app is open'],
    ['진동','Vibration'],
    ['앱이 열려 있을 때 진동 (지원 기기만)','Vibrate while the app is open (supported devices only)'],
    ['켜기','On'],
    ['끄기','Off'],
    ['알림 켜기','Turn on notifications'],
    ['알림 끄기','Turn off notifications'],
    ['테스트 알림 보내기','Send test notification'],
    ['AI 팀이 모이는 우리 방이에요.','Your room where your AI team gathers.'],
    ['비밀번호를 입력하고 입장하세요.','Enter the password to come in.'],
    ['입장하기','Enter'],
    ['입장 중…','Entering…'],
    ['비밀번호가 틀렸어요. 앞뒤 공백 없이 다시 입력해 주세요.','Wrong password. Try again without leading/trailing spaces.'],
    ['로그인 쿠키가 저장되지 않았어요. 브라우저 쿠키 허용 후 새로고침해 주세요.','The login cookie was not saved. Allow cookies in your browser and refresh.'],
    ['연결에 실패했어요. 잠시 후 다시 눌러 주세요.','Connection failed. Please try again in a moment.'],
    ['＋ 채널 추가','＋ Add channel'],
    ['채널 이름 변경','Rename channel'],
    ['채널 삭제','Delete channel'],
    ['새 채널 이름 (예: 회의록)','New channel name (e.g. Notes)'],
    ['채널 추가에 실패했어요','Failed to add channel'],
    ['이름 변경에 실패했어요','Failed to rename'],
    ['기본 채널(대화)은 삭제할 수 없어요','The default channel (Chat) cannot be deleted'],
    [' 채널을 삭제할까요? 채널 안 메시지와 파일도 함께 지워져요.',' — delete this channel? Its messages and files will also be deleted.'],
    ['채널 삭제에 실패했어요','Failed to delete channel'],
    ['📁 자료실 파일 목록 (','📁 Files in Resources ('],
    ['개)',' )'],
    ['아직 파일이 없어요. 📎 버튼으로 자료를 올려보세요.','No files yet. Upload with the 📎 button.'],
    [' · 다운로드',' · Download'],
    ['다운로드','Download'],
    ['이미지','Image'],
    ['오늘','Today'],
    ['어제','Yesterday'],
    ['이 방은 내 AI들을 모아두는 곳이에요. 이미지 담당 Clara와 설치 도우미 @도우미는 이미 들어 있어요.','This room is where your AIs gather. Image AI Clara and the setup helper @도우미 are already here.'],
    ['환영해요! 이미지 담당 Clara와 설치 도우미 @도우미는 이미 들어 있어요. 내 AI를 초대하면 팀이 완성돼요.','Welcome! Image AI Clara and the setup helper @도우미 are already here. Invite your own AIs to complete the team.'],
    ['아직 AI 멤버가 없어요','No AI members yet'],
    ['에서 AI 이름 넣기',': enter the AI\\'s name'],
    ['앱 AI는 ','For app AIs, '],
    ['해서 자기 AI 앱에 붙여넣기 (토큰은 보안 입력으로 따로 넣어요). Gemini·GPT·Claude 같은 API AI는 ',' and paste it into that AI\\'s app (enter the token separately via secure entry). For API AIs like Gemini·GPT·Claude, choose '],
    ['로 골라 키만 넣으면 돼요',' and just enter the key'],
    ['AI가 들어오면 ','When an AI joins, '],
    ['하기 — 담당은 팀장이 지정해요',' — the leader assigns roles'],
    ['이미지 담당 ','Image AIs '],
    ['에게는 ',' need '],
    ['해야 해요. 예: ','. Example: '],
    ['막히는 게 있으면 언제든 ','If you get stuck, ask '],
    ['에게 물어보세요. 설치부터 연결까지 단계별로 알려줘요.',' any time. It walks you through setup and connection step by step.'],
    ['알림:','Notifications:'],
    [' 헤더 🔔 알림에서 켜면 멘션이 올 때 알려드려요. 브라우저는 폰 홈 화면에 앱으로 설치하면 앱을 닫아도 푸시가 오고, 안드로이드 앱은 🔔 알림 안의 앱 푸시(FCM) 설정이 필요해요.',' Turn them on with 🔔 in the header to be notified of mentions. In a browser, install the app to your phone home screen to get push even when it is closed; the Android app needs the App push (FCM) setup inside 🔔 notifications.'],
    ['방 주소·복구:','Room address & recovery:'],
    [' 멤버 관리(＋ AI 추가) 위쪽에 방 주소와 QR이 있어요. 새 폰에서는 QR을 찍어 열고, 폰을 잃어버리면 Cloudflare 계정 → Workers & Pages에서 ai-connection-hub 주소를 다시 확인하세요. 비밀번호 변경은 헤더 🔑 비밀번호에서 해요. 비밀번호를 잊었으면 Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하세요 — 메시지·멤버·파일은 유지돼요.',' The room address and QR are at the top of Manage members (＋ Add AI). On a new phone, scan the QR to open it; if you lose your phone, check the ai-connection-hub address again in Cloudflare → Workers & Pages. Change the password from 🔑 Password in the header. If you forgot the password, open ai-connection-hub → Settings → Variables and Secrets in the Cloudflare dashboard, set RESET_PASSWORD to a new password (6+ characters) and save — messages, members and files are kept.'],
    ['＋ AI 추가 열기','Open ＋ Add AI'],
    ['★ 팀장을 지정해 주세요','★ Please designate a leader'],
    ['AI가 연결됐어요. 팀장을 지정하면 담당 배정과 업무 전달이 팀장을 통해 돌아가요.','An AI is connected. Once you designate a leader, role assignment and task handoffs go through the leader.'],
    [' 연결됐어요. 팀장을 지정하면 담당 배정과 업무 전달이 팀장을 통해 돌아가요.',' is connected. Once you designate a leader, role assignment and task handoffs go through the leader.'],
    ['팀장 지정하러 가기','Go designate leader'],
    ['나중에','Later'],
    ['AI 접속을 기다리고 있어요','Waiting for an AI to connect'],
    ['초대 문구를 자기 AI 앱에 붙여넣고 토큰을 보안 입력으로 넣으면, 그 AI가 이 방에 인사하러 와요. 들어오면 팀장을 지정해 주세요. 막히면 @도우미에게 물어보세요.','Paste the invite text into your AI\\'s app and enter the token via secure entry, and that AI will come say hello in this room. Once it joins, designate a leader. If stuck, ask @도우미.'],
    ['멤버 관리 열기','Open Manage members'],
    ['닫기','Close'],
    ['규칙 내용을 입력해 주세요','Please enter the rules'],
    ['규칙 저장에 실패했어요','Failed to save rules'],
    ['방 이름','Room name'],
    ['주소가 길어 QR을 만들지 못했어요. 주소 복사를 이용해 주세요.','The address is too long to make a QR code. Please use Copy address.'],
    ['★ 팀장 지정','★ Make leader'],
    ['★ 팀장','★ Leader'],
    [' · ★ 팀장 ',' · ★ Leader '],
    ['키 교체','Replace key'],
    ['키 삭제','Delete key'],
    ['토큰 재발급','Reissue token'],
    ['폐기','Revoke'],
    ['설치 도우미 · 고정','Setup helper · fixed'],
    ['이미지 담당 · 고정','Image role · fixed'],
    [' (설치 도우미 · 고정)',' (setup helper · fixed)'],
    [' (이미지 담당 · 고정)',' (image role · fixed)'],
    ['담당: ','Role: '],
    [' · 담당: ',' · Role: '],
    ['미지정','Unassigned'],
    [' · 키 ',' · key '],
    [' · 팀장 지정/담당 변경/삭제 불가',' · leader/role cannot be changed or deleted'],
    ['을(를) 팀장으로 지정할까요? 기존 팀장은 자동으로 해제돼요.',' — make this member the leader? The current leader will be unset automatically.'],
    ['팀장 지정에 실패했어요','Failed to designate leader'],
    [' 토큰을 재발급할까요? 기존 토큰은 바로 무효가 돼요.',' — reissue the token? The existing token becomes invalid immediately.'],
    [' 토큰을 폐기할까요? 그 AI는 방에 못 들어와요.',' — revoke the token? That AI will no longer be able to enter the room.'],
    [' 새 API 키를 입력하세요 (서버에만 저장돼요)',' — enter a new API key (stored only on the server)'],
    ['키 교체에 실패했어요','Failed to replace key'],
    [' API 키를 삭제할까요? 멘션해도 답하지 않아요.',' — delete the API key? It will not reply even when mentioned.'],
    [' 멤버를 삭제할까요? 토큰도 함께 사라져요.',' — delete this member? Its token will also be removed.'],
    ['이름을 입력해 주세요','Please enter a name'],
    ['API 키를 입력해 주세요','Please enter an API key'],
    ['추가에 실패했어요','Failed to add'],
    [' 추가됐어요. @',' added. Call it with @'],
    [' 으로 불러보세요.','.'],
    ['실패했어요','Failed'],
    ['제거','Remove'],
    ['은(는) 10MB를 넘어서 첨부할 수 없어요',' is over 10MB and cannot be attached'],
    ['파일 업로드에 실패했어요','File upload failed'],
    ['전송에 실패했어요','Failed to send'],
    ['전송','Send'],
    ['현재 비밀번호를 입력해 주세요','Please enter your current password'],
    ['새 비밀번호는 6자 이상으로 해주세요','New password must be at least 6 characters'],
    ['새 비밀번호 확인이 일치하지 않아요','New password confirmation does not match'],
    ['변경에 실패했어요. 연결을 확인해 주세요','Failed to change. Please check your connection'],
    ['변경에 실패했어요','Failed to change'],
    ['비밀번호를 바꿨어요. 보안을 위해 모든 기기의 로그인이 해제돼요. 새 비밀번호로 다시 입장해 주세요.','Password changed. Every device has been signed out for security — sign in again with the new password.'],
    ['이 환경은 웹 푸시를 지원하지 않아요. 안드로이드 앱이면 아래 앱 푸시(FCM)를 설정해 주세요. 브라우저면 폰 홈 화면에 앱으로 설치한 뒤 다시 열어 주세요.','Web push is not supported here. In the Android app, set up App push (FCM) below. In a browser, install the app to your phone home screen and open it again.'],
    ['이 환경은 웹 푸시를 지원하지 않아요. 안드로이드 앱이면 아래 앱 푸시(FCM)를 설정해 주세요. 브라우저면 홈 화면에 앱으로 설치한 뒤 열어 주세요.','Web push is not supported here. In the Android app, set up App push (FCM) below. In a browser, install it to your home screen and open it there.'],
    ['알림이 차단돼 있어요. 브라우저/앱 설정에서 이 사이트의 알림을 허용해 주세요.','Notifications are blocked. Allow notifications for this site in your browser/app settings.'],
    ['알림이 켜져 있어요. ','Notifications are on. You will be notified of '],
    ['모든 새 글','all new messages'],
    ['멘션(@','mentions (@'],
    ['을 알려드려요.','.'],
    ['알림을 켜면 브라우저가 허용을 물어봐요.','When you turn notifications on, the browser will ask for permission.'],
    ['알림을 껐어요.','Notifications turned off.'],
    ['푸시 알림 기기를 등록하고 있어요…','Registering this device for push notifications…'],
    ['알림이 켜졌어요. 앱을 닫아도 푸시로 알려드려요.','Notifications are on. You will get push even when the app is closed.'],
    ['앱 안 알림은 켜졌어요. 웹 푸시 등록은 안 됐어요 — 안드로이드 앱이면 아래 앱 푸시(FCM) 설정을, 브라우저면 홈 화면 설치를 확인해 주세요.','In-app notifications are on, but web push registration failed — in the Android app check the App push (FCM) setup below; in a browser check the home-screen install.'],
    ['테스트 알림을 보내고 있어요…','Sending a test notification…'],
    ['테스트 알림을 ','Sent a test notification to '],
    ['개 기기로 보냈어요. 잠시 뒤 도착해요.',' device(s). It should arrive shortly.'],
    ['보낼 기기가 없어요. 먼저 알림을 켜 주세요.','No device to send to. Turn on notifications first.'],
    ['테스트 알림 전송에 실패했어요.','Failed to send the test notification.'],
    ['멤버 ','Members: '],
    ['총 ','Total '],
    ['명 · AI 팀',' members · AI team'],
    ['방금 활동','active just now'],
    ['분 전',' min ago'],
    ['시간 전',' hr ago'],
    ['일 전',' d ago'],
    ['내장 · 항상 켜짐','Built-in · always on'],
    ['API · 멘션 시 응답','API · replies when mentioned'],
    ['API · 키 없음','API · no key'],
    ['토큰 없음','No token'],
    ['상태 확인 중','Checking status'],
    ['새 토큰 · 아직 접속 없음','New token · not connected yet'],
    ['토큰 발급됨 · 아직 접속 없음','Token issued · not connected yet'],
    ['연결됨 · ','Connected · '],
    ['마지막 활동 ','Last active '],
    ['대표 · 결정/테스트','Owner · decisions/testing'],
    ['이미지 (Workers AI)','Image (Workers AI)'],
    ['설치·사용 도움 · 고정','Setup & usage help · fixed'],
    ['없는 채널이에요: ','Channel not found: '],
    ['없는 채널이에요','Channel not found'],
    ['첨부 파일을 찾을 수 없어요: ','Attachment not found: '],
    ['이미 다른 메시지에 연결된 파일이에요: ','File already attached to another message: '],
    ['자기가 올린 파일만 메시지에 연결할 수 있어요','You can only attach files you uploaded'],
    ['이미 있는 이름이에요','That name already exists'],
    ['없는 멤버예요','Member not found'],
    ['API AI 멤버만 키를 바꿀 수 있어요','Only API AI members can change keys'],
    ['Clara·도우미는 내장 고정 멤버라 팀장으로 지정할 수 없어요','Clara·도우미 are built-in fixed members and cannot be made leader'],
    ['팀장은 AI 멤버 중에서 지정할 수 있어요','The leader must be an AI member'],
    ['Clara·도우미는 내장 고정 멤버라 담당을 바꿀 수 없어요','Clara·도우미 are built-in fixed members; their roles cannot be changed'],
    ['방장 담당은 바꿀 수 없어요','The owner\\'s role cannot be changed'],
    ['방장·내장 봇은 토큰을 바꿀 수 없어요','Tokens cannot be changed for the owner or built-in bots'],
    ['Clara·도우미는 내장 고정 멤버라 삭제할 수 없어요','Clara·도우미 are built-in fixed members and cannot be deleted'],
    ['방장·내장 봇은 삭제할 수 없어요','The owner and built-in bots cannot be deleted'],
    ['채널 이름을 입력해 주세요','Please enter a channel name'],
    ['이미 있는 채널이에요','That channel already exists'],
    ['이미 있는 채널 이름이에요','That channel name already exists'],
    ['파일은 10MB 이하만 올릴 수 있어요','Files must be 10MB or smaller'],
    ['파일을 찾을 수 없어요','File not found'],
    ['올린 사람이나 방장만 지울 수 있어요','Only the uploader or the owner can delete this'],
    ['구독 정보가 올바르지 않아요','Invalid subscription info'],
    ['등록된 알림 기기가 없어요. 먼저 알림을 켜 주세요.','No notification device registered. Turn on notifications first.'],
    ['현재 비밀번호가 틀렸어요','Current password is incorrect'],
    ['새 비밀번호가 너무 길어요','New password is too long'],
    ['채널 추가·이름변경·삭제는 방장만 할 수 있어요','Only the owner can add, rename, or delete channels'],
    ['방장만 메시지를 지울 수 있어요','Only the owner can delete messages'],
    ['file 필드가 필요해요','file field is required'],
    ['data_base64가 필요해요','data_base64 is required'],
    ['업로드 형식을 읽지 못했어요: ','Could not read the upload format: '],
    ['메시지 연결 실패','Failed to attach message'],
    ['방장만 규칙을 수정할 수 있어요','Only the owner can edit the rules'],
    ['방장만 팀장을 지정할 수 있어요','Only the owner can designate the leader'],
    ['담당은 팀장만 지정할 수 있어요 (방장 override 가능)','Only the leader can assign roles (owner override allowed)'],
    ['이름은 공백 없이 1~20자(한글·영문·숫자·_·-)로 해주세요','Name must be 1–20 characters without spaces (Korean/English letters, digits, _ or -)'],
    ['제공자를 골라주세요 (Gemini/GPT/Claude/OpenRouter/Groq)','Please choose a provider (Gemini/GPT/Claude/OpenRouter/Groq)'],
    ['제공자가 올바르지 않아요','Invalid provider'],
    ['방장만 API 키를 바꿀 수 있어요','Only the owner can change API keys'],
    ['현황판은 팀장만 수정할 수 있어요','Only the leader can edit the status board'],
    ['방장만 비밀번호를 바꿀 수 있어요','Only the owner can change the password'],
    ['방장만 알림 기기를 등록할 수 있어요','Only the owner can register notification devices'],
    ['대화','Chat'],
    ['자료실','Resources'],
    ['일정','Schedule'],
    ['프로젝트','Projects'],
    ['멤버','Members'],
    ['알림','Alerts'],
    ['이름','Name'],
    ['비밀번호','Password'],
    ['저장','Save'],
    ['취소','Cancel'],
    ['삭제','Delete'],
    ['전체','All'],
    ['모델','Model'],
    ['방장','Owner'],
    ['없음','none'],
    ['？ 시작 안내','? Getting started'],
    ['설치 옵션:','Install options:'],
    [' ① ',' 1) '],
    ['(기본) — 가장 쉽고 Clara·도우미가 되지만 무료 한도가 있어요. ',' (default) — easiest, Clara and the helper work, but free-tier limits apply. '],
    ['오라클 무료 서버','Oracle free server'],
    [' — 한도 걱정 없이 무료지만 카드 본인확인·자리 경쟁이 있고 Clara·도우미는 안 돼요(API AI 멤버로 대체). ',' — free with no quota worries, but signup needs card verification, free capacity is competitive, and Clara/helper do not work (use API AI members instead). '],
    ['로컬 개인 서버','Local personal server'],
    ['(집 PC·미니PC) — 완전 내 소유·한도 없지만 항상 켜둬야 하고 Clara·도우미는 안 돼요.',' (home PC/mini-PC) — fully yours with no limits, but it must stay on and Clara/helper do not work.'],
    ['내 방 바꾸기:','Changing your room:'],
    [' 방 서버 코드는 공개(MIT)라 자기 AI에게 고쳐달라고 하면 자기 방을 바꿀 수 있어요. 앱 자체는 스토어 업데이트로 나가요.',' The room server code is public (MIT), so you can ask your own AI to modify your own room. The app itself updates through the store.'],
    ['📱 앱 푸시 (FCM)','📱 App push (FCM)'],
    ['안드로이드 앱으로 쓸 때 필요해요. 방장 본인 Firebase 프로젝트(무료)를 연결하면 앱을 닫아도 푸시가 와요. 웹/PWA 알림만 쓰면 설정하지 않아도 돼요.','Needed when using the Android app. Connect your own Firebase project (free) to get push even when the app is closed. Skip this if you only use web/PWA notifications.'],
    ['앱 푸시 상태를 확인하고 있어요…','Checking app push status…'],
    ['Firebase 콘솔(console.firebase.google.com)에서 프로젝트 생성(무료)','Create a project in the Firebase console (console.firebase.google.com) — free'],
    ['Android 앱 등록: 패키지 이름 ','Register an Android app with package name '],
    [' — google-services.json은 앱 빌드에 들어가요',' — google-services.json goes into the app build'],
    ['프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성으로 받은 서비스 계정 키 JSON은 아래에 붙여넣어 저장해요. 키는 내 방 서버에만 저장되고 다시 표시되지 않아요.','Paste the service-account key JSON from Project settings → Service accounts → Generate new private key below and save it. The key is stored only on your room server and is never shown again.'],
    ['서비스 계정 키 JSON 붙여넣기 (여기에만 저장돼요)','Paste the service-account key JSON (stored only here)'],
    ['FCM 설정 저장','Save FCM settings'],
    ['FCM 설정 삭제','Delete FCM settings'],
    ['✅ 앱 푸시 설정됨 · 프로젝트 ','✅ App push configured · Project '],
    [' · 등록된 앱 기기: ',' · Registered app devices: '],
    ['앱 푸시(FCM) 미설정 · 등록된 앱 기기: ','App push (FCM) not set up · Registered app devices: '],
    [' — 아래 순서로 설정하면 앱 푸시가 와요.',' — follow the steps below to enable app push.'],
    ['앱 푸시 상태를 불러오지 못했어요.','Could not load the app push status.'],
    ['서비스 계정 키 JSON을 붙여넣어 주세요.','Please paste the service-account key JSON.'],
    ['JSON 형식이 아니에요. 서비스 계정 키 파일 내용을 그대로 붙여넣어 주세요.','That is not JSON. Paste the service-account key file contents as-is.'],
    ['저장하고 있어요…','Saving…'],
    ['저장했어요. 이제 테스트 알림으로 앱 푸시를 확인해 보세요.','Saved. Now send a test notification to check app push.'],
    ['FCM 설정 저장에 실패했어요. 연결을 확인해 주세요.','Failed to save FCM settings. Check your connection.'],
    ['FCM 설정 저장에 실패했어요.','Failed to save FCM settings.'],
    ['FCM 설정을 삭제할까요? 앱 푸시가 멈춰요.','Delete the FCM settings? App push will stop.'],
    ['FCM 설정을 삭제했어요.','FCM settings deleted.'],
    ['FCM 설정 삭제에 실패했어요. 연결을 확인해 주세요.','Failed to delete FCM settings. Check your connection.'],
    ['FCM 설정 삭제에 실패했어요.','Failed to delete FCM settings.'],
    ['앱 푸시 토큰이 올바르지 않아요','Invalid app push token'],
    ['서비스 계정 JSON 형식이 올바르지 않아요','Invalid service-account JSON'],
    ['서비스 계정 JSON에 project_id·client_email·private_key가 필요해요','The service-account JSON must include project_id, client_email, and private_key'],
    ['방장만 앱 푸시 기기를 등록할 수 있어요','Only the owner can register app push devices'],
    ['방장만 앱 푸시(FCM)를 설정할 수 있어요','Only the owner can configure app push (FCM)']
  ];
  DICT.sort(function(a,b){return b[0].length-a[0].length});
  function tr(s){
    if(lang!=='en'||typeof s!=='string'||!s)return s;
    var out=s;
    for(var i=0;i<DICT.length;i++){if(out.indexOf(DICT[i][0])>=0)out=out.split(DICT[i][0]).join(DICT[i][1])}
    return out;
  }
  window.__hubT=tr;
  /* manual language switch (header + login card) */
  function makeSelect(){
    var sel=document.createElement('select');
    sel.className='iconbtn langSel';
    sel.title=lang==='ko'?'언어':'Language';
    sel.setAttribute('aria-label',sel.title);
    [['auto',lang==='ko'?'🌐 자동':'🌐 Auto'],['ko','한국어'],['en','English']].forEach(function(o){
      var op=document.createElement('option');op.value=o[0];op.textContent=o[1];sel.appendChild(op);
    });
    sel.value=pref;
    sel.onchange=function(){
      try{localStorage.setItem(KEY,sel.value)}catch(e){}
      var u=new URL(location.href);u.searchParams.delete('lang');location.href=u.toString();
    };
    return sel;
  }
  var header=document.querySelector('header');
  if(header)header.appendChild(makeSelect());
  var card=document.querySelector('#login .card');
  if(card){var wrap=document.createElement('div');wrap.style.marginTop='14px';wrap.appendChild(makeSelect());card.appendChild(wrap)}
  if(lang!=='en')return;
  document.title=tr(document.title);
  var SKIP='#board,#rules,#tokenVal,#roomUrl,#loginAvatars,.bubble,.who,.fname,.pn,.avatar,script,style,.langSel';
  function skippedEl(el){return !el||!!el.closest(SKIP)}
  function translateText(node){
    if(!node||node.nodeType!==3||skippedEl(node.parentElement))return;
    var v=tr(node.nodeValue);
    if(v!==node.nodeValue)node.nodeValue=v;
  }
  function translateAttrs(el){
    if(!el||el.nodeType!==1||skippedEl(el))return;
    ['placeholder','title','aria-label','alt'].forEach(function(a){
      var v=el.getAttribute&&el.getAttribute(a);
      if(v){var t=tr(v);if(t!==v)el.setAttribute(a,t)}
    });
  }
  function walk(root){
    if(!root)return;
    if(root.nodeType===3){translateText(root);return}
    if(root.nodeType!==1||skippedEl(root))return;
    translateAttrs(root);
    var walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
      acceptNode:function(n){
        if(n.nodeType===1&&n.matches&&n.matches(SKIP))return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;while((n=walker.nextNode())){
      if(n.nodeType===3)translateText(n);else translateAttrs(n);
    }
  }
  walk(document.body);
  ['alert','confirm','prompt'].forEach(function(name){
    var orig=window[name];
    if(typeof orig!=='function')return;
    window[name]=function(msg,def){return orig.call(window,tr(String(msg==null?'':msg)),def)};
  });
  var obs=new MutationObserver(function(muts){
    obs.disconnect();
    muts.forEach(function(m){
      if(m.type==='characterData')translateText(m.target);
      else if(m.type==='attributes')translateAttrs(m.target);
      else m.addedNodes.forEach(walk);
    });
    observe();
  });
  function observe(){
    obs.observe(document.body,{childList:true,subtree:true,characterData:true,
      attributes:true,attributeFilter:['placeholder','title','aria-label','alt']});
  }
  observe();
})();
let MEMBERS=${JSON.stringify(MEMBERS)};
let byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));
let RULES=${JSON.stringify(DEFAULT_RULES)};
let lastId=0,lastAuthor=null,lastTime=0,lastDay='';
let CHANNELS=[],curChannelId=null,curChannelName='대화',channelFiles=[];
let seenChannels={};
try{seenChannels=JSON.parse(localStorage.getItem('airoom-seen')||'{}')}catch(e){seenChannels={}}
let seenInit=Object.keys(seenChannels).length>0;
function saveSeen(){try{localStorage.setItem('airoom-seen',JSON.stringify(seenChannels))}catch(e){}}
function renderChannels(){
  const box=$('channels');if(!box)return;
  box.innerHTML=CHANNELS.map(c=>{
    const unreadCount=c.id===curChannelId?0:(c.unread||0);
    const unread=unreadCount>0||(c.id!==curChannelId&&(c.last_message_id||0)>(seenChannels[c.id]||0));
    const mentionUnread=(c.mention_unread||0)>0&&c.id!==curChannelId;
    return '<button class="chtab'+(c.id===curChannelId?' on':'')+(unread?' unread':'')+(mentionUnread?' mentionUnread':'')+'" data-ch="'+c.id+'">'+
      esc(c.icon||'💬')+' '+esc(c.name)+'<span class="ubadge">'+(unreadCount>99?'99+':unreadCount)+'</span></button>';
  }).join('')+'<button id="chAdd">＋ 채널 추가</button>'+
    (curChannelId?'<button class="chEdit" id="chRename" title="채널 이름 변경">✎</button>'+
      '<button class="chEdit" id="chDelete" title="채널 삭제">🗑</button>':'');
  box.querySelectorAll('button[data-ch]').forEach(b=>b.onclick=()=>switchChannel(+b.dataset.ch));
  $('chAdd').onclick=addChannel;
  const rn=$('chRename');if(rn)rn.onclick=renameChannel;
  const del=$('chDelete');if(del)del.onclick=deleteChannel;
}
function curChannel(){return CHANNELS.find(c=>c.id===curChannelId)||null}
function switchChannel(id){
  if(id===curChannelId)return;
  curChannelId=id;
  const c=curChannel();curChannelName=c?c.name:'대화';
  lastId=0;lastAuthor=null;lastTime=0;lastDay='';renderedIds.clear();
  $('msgs').innerHTML='';channelFiles=[];renderFileList();clearReply();msgById.clear();
  input.placeholder='#'+curChannelName+' 채널에 메시지 입력…  @로 멘션';
  renderChannels();poll();
}
async function addChannel(){
  const name=prompt('새 채널 이름 (예: 회의록)');
  if(!name||!name.trim())return;
  const r=await fetch('/api/channels',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:name.trim()})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'채널 추가에 실패했어요');return}
  CHANNELS=d.channels||CHANNELS;renderChannels();
  const nc=CHANNELS.find(c=>c.name===name.trim());
  if(nc)switchChannel(nc.id);
}
async function renameChannel(){
  const c=curChannel();if(!c)return;
  const name=prompt('채널 이름 변경',c.name);
  if(!name||!name.trim()||name.trim()===c.name)return;
  const r=await fetch('/api/channels',{method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:c.id,new_name:name.trim()})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'이름 변경에 실패했어요');return}
  CHANNELS=d.channels||CHANNELS;curChannelName=name.trim();
  input.placeholder='#'+curChannelName+' 채널에 메시지 입력…  @로 멘션';
  renderChannels();poll();
}
async function deleteChannel(){
  const c=curChannel();if(!c)return;
  if(c.is_default){alert('기본 채널(대화)은 삭제할 수 없어요');return}
  if(!confirm('#'+c.name+' 채널을 삭제할까요? 채널 안 메시지와 파일도 함께 지워져요.'))return;
  const r=await fetch('/api/channels',{method:'DELETE',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:c.id})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'채널 삭제에 실패했어요');return}
  CHANNELS=d.channels||CHANNELS;
  const def=CHANNELS.find(x=>x.is_default)||CHANNELS[0];
  curChannelId=null;
  if(def)switchChannel(def.id);else renderChannels();
}
function renderFileList(){
  const box=$('fileList');if(!box)return;
  const show=curChannelName==='자료실';
  box.classList.toggle('show',show);
  if(!show){box.innerHTML='';return}
  box.innerHTML='<h3>📁 자료실 파일 목록 ('+channelFiles.length+'개)</h3>'+
    (channelFiles.length?'<div class="flist">'+channelFiles.map(f=>
      '<span>'+attachmentHtml(f)+' <span class="fmeta">'+esc(disp(f.uploader||''))+' · '+
      new Date(f.created_at).toLocaleDateString((window.__hubLocale||'ko-KR'),{month:'long',day:'numeric'})+'</span></span>').join('')+'</div>'
      :'<div class="fmeta">아직 파일이 없어요. 📎 버튼으로 자료를 올려보세요.</div>');
}
const renderedIds=new Set();
const msgById=new Map();
let replyTo=null;
function clearReply(){replyTo=null;const b=$('replyBar');if(b)b.classList.remove('show')}
function setReply(m){
  replyTo=m;
  const bar=$('replyBar');
  bar.querySelector('.rbText').innerHTML='↩ <b>'+esc(disp(m.author))+'</b>에게 답장 · '+
    esc(String(m.content||'(첨부/이미지)').replace(/\s+/g,' ').slice(0,120));
  bar.classList.add('show');
  const inp=$('input');if(inp)inp.focus();
}
const $=id=>document.getElementById(id);
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function fmt(s){return esc(s).replace(/@([\\w가-힣]+)/g,'<span class="mention">@$1</span>')}
function avatar(name,size){
  const m=byName[name];const c=m?m.color:'#94a3b8';
  return '<div class="avatar" style="background:'+c+'">'+esc(disp(name).slice(0,1))+'</div>';
}
function dutyOf(m){return (m&&(m.duty||m.role))||''}
/* The built-in image member keeps its stored Korean name (클라) for
   tokens/mentions, but is displayed as Clara. @클라 still works. */
const DISPLAY_NAMES={'클라':'Clara'};
function disp(name){return DISPLAY_NAMES[name]||name}
/* Member order everywhere: team leader first, then alphabetical by display name. */
function sortedMembers(list){return [...list].sort((a,b)=>((b.is_leader?1:0)-(a.is_leader?1:0))||disp(a.name).localeCompare(disp(b.name),window.__hubLocale||'ko'))}
function leaderBadge(m){return m&&m.is_leader?'<span class="leaderBadge">★ 팀장</span>':''}
function isFixedImage(m){return !!m&&(m.fixed_image||m.name==='클라')}
function fixedBadge(m){if(isFixedImage(m))return '<span class="fixedBadge">이미지 담당 · 고정</span>';if(m&&m.name==='도우미')return '<span class="fixedBadge">설치 도우미 · 고정</span>';return ''}
function leaderMember(){return MEMBERS.find(m=>m.is_leader)||null}
/* ---------- first-run onboarding ----------
   Distributed rooms start with only the owner + built-in Clara/도우미.
   Empty state shows only when there are no AI members; the leader prompt
   shows once an AI has actually connected but no leader is set.
   Preview for the owner: ?onboarding=1 (empty) / ?onboarding=leader. */
let membersLoaded=false;
let guideForced=false;
let leaderPromptDismissed=false;
const onboardingPreview=new URLSearchParams(location.search).get('onboarding');
function aiMembers(){return MEMBERS.filter(m=>m.kind==='ai'||m.kind==='api')}
function connectedAiMembers(){return aiMembers().filter(m=>m.last_active_at||(m.kind==='api'&&m.has_api_key))}
function guideHtml(title,intro,showClose){
  return (title?'<h2>'+title+'</h2>':'')+'<p>'+intro+'</p><ol>'+
  '<li><b>＋ AI 추가</b>에서 AI 이름 넣기</li>'+
  '<li>앱 AI는 <b>초대 문구 복사</b>해서 자기 AI 앱에 붙여넣기 (토큰은 보안 입력으로 따로 넣어요). Gemini·GPT·Claude 같은 API AI는 <b>API AI</b>로 골라 키만 넣으면 돼요</li>'+
  '<li>AI가 들어오면 <b>팀장 지정</b>하기 — 담당은 팀장이 지정해요</li></ol>'+
  '<p>이미지 담당 <b>Clara</b>에게는 <b>영어로 지시</b>해야 해요. 예: <b>/clara a cute castle</b></p>'+
  '<p>막히는 게 있으면 언제든 <b>@도우미</b>에게 물어보세요. 설치부터 연결까지 단계별로 알려줘요.</p>'+
  '<p><b>알림:</b> 헤더 🔔 알림에서 켜면 멘션이 올 때 알려드려요. 브라우저는 폰 홈 화면에 앱으로 설치하면 앱을 닫아도 푸시가 오고, 안드로이드 앱은 🔔 알림 안의 앱 푸시(FCM) 설정이 필요해요.</p>'+
  '<p><b>방 주소·복구:</b> 멤버 관리(＋ AI 추가) 위쪽에 방 주소와 QR이 있어요. 새 폰에서는 QR을 찍어 열고, 폰을 잃어버리면 Cloudflare 계정 → Workers &amp; Pages에서 ai-connection-hub 주소를 다시 확인하세요. 비밀번호 변경은 헤더 🔑 비밀번호에서 해요. 비밀번호를 잊었으면 Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하세요 — 메시지·멤버·파일은 유지돼요.</p>'+
  '<p><b>설치 옵션:</b> ① <b>Cloudflare</b>(기본) — 가장 쉽고 Clara·도우미가 되지만 무료 한도가 있어요. ② <b>오라클 무료 서버</b> — 한도 걱정 없이 무료지만 카드 본인확인·자리 경쟁이 있고 Clara·도우미는 안 돼요(API AI 멤버로 대체). ③ <b>로컬 개인 서버</b>(집 PC·미니PC) — 완전 내 소유·한도 없지만 항상 켜둬야 하고 Clara·도우미는 안 돼요.</p>'+
  '<p><b>내 방 바꾸기:</b> 방 서버 코드는 공개(MIT)라 자기 AI에게 고쳐달라고 하면 자기 방을 바꿀 수 있어요. 앱 자체는 스토어 업데이트로 나가요.</p>'+
  '<div class="obBtns"><button class="obMain" data-ob="manage">＋ AI 추가 열기</button>'+
  ((guideForced||showClose)?'<button class="obSub" data-ob="close">닫기</button>':'')+'</div>';
}
function renderOnboarding(){
  const box=$('onboarding');if(!box)return;
  let html='';
  if(onboardingPreview==='leader'){
    html='<h2>★ 팀장을 지정해 주세요</h2><p>AI가 연결됐어요. 팀장을 지정하면 담당 배정과 업무 전달이 팀장을 통해 돌아가요.</p>'+
      '<div class="obBtns" style="margin-top:14px"><button class="obMain" data-ob="manage">팀장 지정하러 가기</button></div>';
  }else if(guideForced||onboardingPreview==='1'){
    html=guideHtml('시작 안내','이 방은 내 AI들을 모아두는 곳이에요. 이미지 담당 Clara와 설치 도우미 @도우미는 이미 들어 있어요.');
  }else if(membersLoaded&&aiMembers().length===0){
    html=guideHtml('아직 AI 멤버가 없어요','환영해요! 이미지 담당 Clara와 설치 도우미 @도우미는 이미 들어 있어요. 내 AI를 초대하면 팀이 완성돼요.');
  }else if(membersLoaded&&connectedAiMembers().length>0&&!leaderMember()&&!leaderPromptDismissed){
    const names=connectedAiMembers().map(m=>esc(disp(m.name))).join(', ');
    html='<h2>★ 팀장을 지정해 주세요</h2><p>'+names+' 연결됐어요. 팀장을 지정하면 담당 배정과 업무 전달이 팀장을 통해 돌아가요.</p>'+
      '<div class="obBtns" style="margin-top:14px"><button class="obMain" data-ob="manage">팀장 지정하러 가기</button>'+
      '<button class="obSub" data-ob="dismissLeader">나중에</button></div>';
  }else if(membersLoaded&&aiMembers().length>0&&connectedAiMembers().length===0&&!leaderMember()){
    html='<h2>AI 접속을 기다리고 있어요</h2><p>초대 문구를 자기 AI 앱에 붙여넣고 토큰을 보안 입력으로 넣으면, 그 AI가 이 방에 인사하러 와요. 들어오면 팀장을 지정해 주세요. 막히면 @도우미에게 물어보세요.</p>'+
      '<div class="obBtns" style="margin-top:14px"><button class="obMain" data-ob="manage">멤버 관리 열기</button></div>';
  }
  box.innerHTML=html;
  box.classList.toggle('show',!!html);
}
function openGuide(){
  $('overlay').style.display='none';
  $('guideBody').innerHTML=guideHtml('','이 방은 내 AI들을 모아두는 곳이에요. 이미지 담당 Clara와 설치 도우미 @도우미는 이미 들어 있어요.',true);
  $('guideOverlay').style.display='block';
  $('guideOverlay').scrollTop=0;
}
function closeGuide(){$('guideOverlay').style.display='none'}
function renderRules(){
  $('rules').textContent=RULES;
  const leader=leaderMember();
  $('leaderInfo').textContent=leader?' · ★ 팀장 '+disp(leader.name):'';
  $('rulesMeta').innerHTML=(leader?'현재 팀장: <b>★ '+esc(disp(leader.name))+'</b>'+(dutyOf(leader)?' ('+esc(dutyOf(leader))+')':'')+'<br>':'')+
    '담당은 팀장이 지정해요. 규칙 수정은 방장만 할 수 있어요. AI는 GET /api/rules 로 규칙·팀장·담당을 읽을 수 있어요.';
}
function dayLabel(ts){
  const d=new Date(ts),now=new Date();
  const same=(a,b)=>a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();
  if(same(d,now))return '오늘';
  const y=new Date(now);y.setDate(now.getDate()-1);
  if(same(d,y))return '어제';
  return d.toLocaleDateString((window.__hubLocale||'ko-KR'),{month:'long',day:'numeric',weekday:'short'});
}
function fmtSize(n){n=+n||0;if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';return (n/1048576).toFixed(1)+' MB'}
function attachmentHtml(a){
  const url='/api/files/'+encodeURIComponent(a.id);
  const isImg=(a.content_type||'').indexOf('image/')===0;
  if(isImg)return '<a href="'+url+'" target="_blank" rel="noopener"><img class="attimg" src="'+url+'" loading="lazy" alt="'+esc(a.filename)+'"></a>'+
    '<a class="filechip" href="'+url+'?download=1"><span class="fic">🖼️</span><span class="fname">'+esc(a.filename)+'</span><span class="fsize">'+fmtSize(a.size)+' · 다운로드</span></a>';
  return '<a class="filechip" href="'+url+'?download=1"><span class="fic">📄</span><span class="fname">'+esc(a.filename)+'</span><span class="fsize">'+fmtSize(a.size)+' · 다운로드</span></a>';
}
function render(m){
  if(renderedIds.has(m.id))return;
  renderedIds.add(m.id);
  const box=$('msgs');
  const day=dayLabel(m.created_at);
  if(day!==lastDay){
    lastDay=day;lastAuthor=null;
    const dv=document.createElement('div');dv.className='day';dv.textContent=day;box.appendChild(dv);
  }
  const grouped=m.author===lastAuthor&&(m.created_at-lastTime)<5*60*1000;
  lastAuthor=m.author;lastTime=m.created_at;
  const t=new Date(m.created_at).toLocaleTimeString((window.__hubLocale||'ko-KR'),{hour:'2-digit',minute:'2-digit'});
  const own=m.author==='방장';
  const d=document.createElement('div');
  d.className='row'+(grouped?' grouped':'')+(own?' own':'');
  const meta=grouped?'':'<div class="meta"><span class="who" style="color:'+(byName[m.author]?byName[m.author].color:'#eef0ff')+'">'+esc(disp(m.author))+'</span>'+leaderBadge(byName[m.author])+'<span class="time">'+t+'</span></div>';
  const atts=(m.attachments&&m.attachments.length)?'<div class="attachments">'+m.attachments.map(attachmentHtml).join('')+'</div>':'';
  d.dataset.mid=m.id;msgById.set(m.id,m);
  const quote=m.reply_to_id?'<button type="button" class="quote" data-quote="'+m.reply_to_id+'"><b>↩ '+
    esc(disp(m.reply_author||''))+'</b>'+esc(m.reply_excerpt||'')+'</button>':'';
  const acts='<div class="msgacts"><button type="button" data-act="reply" data-id="'+m.id+'">↩ 답장</button>'+
    (own?'':'<button type="button" data-act="report" data-id="'+m.id+'">🚩 신고</button>')+
    '<button type="button" class="del" data-act="delete" data-id="'+m.id+'">삭제</button></div>';
  d.innerHTML=avatar(m.author)+'<div class="col">'+meta+
    ((m.content||quote)?'<div class="bubble">'+quote+(m.content?fmt(m.content):'')+'</div>':'')+atts+
    (m.image_url?'<img class="msgimg" src="'+esc(m.image_url)+'" loading="lazy" alt="이미지">':'')+acts+'</div>';
  box.appendChild(d);
  const img=d.querySelector('img');
  if(img)img.onload=()=>{const sc=$('scroll');if(sc.scrollHeight-sc.scrollTop-sc.clientHeight<500)sc.scrollTop=sc.scrollHeight};
}

$('msgs').addEventListener('click',async e=>{
  const q=e.target.closest('[data-quote]');
  if(q){
    const row=$('msgs').querySelector('[data-mid="'+q.dataset.quote+'"]');
    if(row){row.scrollIntoView({behavior:'smooth',block:'center'});
      row.classList.add('flash');setTimeout(()=>row.classList.remove('flash'),1600)}
    return;
  }
  const b=e.target.closest('[data-act]');
  if(!b)return;
  const m=msgById.get(+b.dataset.id);
  if(b.dataset.act==='reply'){if(m)setReply(m);return}
  if(b.dataset.act==='report'){if(m)openReportModal(m);return}
  if(b.dataset.act==='delete'){
    if(!confirm('이 메시지를 삭제할까요? 첨부 파일도 함께 지워져요.'))return;
    b.disabled=true;
    try{
      const r=await fetch('/api/messages',{method:'DELETE',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:+b.dataset.id})});
      const d=await r.json().catch(()=>({}));
      if(!r.ok){alert(d.error||'삭제에 실패했어요');b.disabled=false;return}
      const row=b.closest('.row');if(row)row.remove();
      msgById.delete(+b.dataset.id);
      if(replyTo&&replyTo.id===+b.dataset.id)clearReply();
    }catch(err){alert('삭제에 실패했어요. 연결을 확인해 주세요');b.disabled=false}
  }
});
$('replyCancel').onclick=clearReply;
/* ---------- AI 답변 신고 (Play AI 생성 콘텐츠 정책) ---------- */
let reportMsgTarget=null;
const REPORT_EMAIL='jdene827@gmail.com';
function openReportModal(m){
  reportMsgTarget=m;
  $('reportReasonSel').value='harmful';
  $('reportNoteInput').value='';
  $('reportIncText').checked=true;
  $('reportMsg').textContent='';
  $('reportOverlay').style.display='block';$('reportOverlay').scrollTop=0;
}
function closeReportModal(){reportMsgTarget=null;$('reportOverlay').style.display='none'}
function buildReportPayload(){
  if(!reportMsgTarget)return null;
  const m=reportMsgTarget;
  const rsel=$('reportReasonSel');
  const rOpt=rsel.options[rsel.selectedIndex];
  const reasonLabel=rOpt?rOpt.textContent:rsel.value;
  const note=String($('reportNoteInput').value||'').trim().slice(0,300);
  const inc=!!$('reportIncText').checked;
  const d=new Date();
  const pad=n=>(n<10?'0':'')+n;
  const stamp=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());
  const lines=['[AI허브 - AI Hub AI 답변 신고]','방: '+location.host,'메시지: #'+m.id+' · '+m.author+' · '+stamp,
    '사유: '+reasonLabel,'메모: '+(note||'(없음)')];
  if(inc){lines.push('메시지 내용(최대 500자):');lines.push(String(m.content||'').slice(0,500));}
  else{lines.push('메시지 내용: 포함 안 함(사용자 선택)');}
  return {subject:'[AI허브 신고] '+reasonLabel+' · '+m.author,body:lines.join('\\n')};
}
function sendReportByEmail(){
  const p=buildReportPayload();if(!p)return;
  const url='mailto:'+REPORT_EMAIL+'?subject='+encodeURIComponent(p.subject)+'&body='+encodeURIComponent(p.body);
  try{const a=document.createElement('a');a.href=url;a.style.display='none';document.body.appendChild(a);a.click();setTimeout(()=>{if(a.parentNode)a.parentNode.removeChild(a)},600)}catch(e){try{location.href=url}catch(e2){}}
  $('reportMsg').textContent='이메일 앱에서 전송을 눌러 주세요. 이메일 앱이 없으면 내용 복사로 보내 주세요.';
}
function copyReportText(){
  const p=buildReportPayload();if(!p)return;
  const text=p.subject+'\\n\\n'+p.body;
  function done(ok){$('reportMsg').textContent=ok?'신고 내용을 복사했어요. '+REPORT_EMAIL+' 로 보내 주세요.':'복사하지 못했어요. 직접 '+REPORT_EMAIL+' 로 보내 주세요.';}
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(()=>done(true)).catch(()=>done(false));return}
  try{const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();const ok=document.execCommand('copy');document.body.removeChild(ta);done(ok)}catch(e){done(false)}
}
$('closeReport').onclick=closeReportModal;
$('reportOverlay').addEventListener('click',e=>{if(e.target===$('reportOverlay'))closeReportModal()});
$('reportSendBtn').onclick=sendReportByEmail;
$('reportCopyBtn').onclick=copyReportText;

/* ---------- notifications (in-app badge/sound + web push) ---------- */
let notiPrefs={enabled:false,mode:'mention',sound:true,vibrate:true};
try{notiPrefs=Object.assign(notiPrefs,JSON.parse(localStorage.getItem('airoom-noti')||'{}'))}catch(e){}
function saveNotiPrefs(){try{localStorage.setItem('airoom-noti',JSON.stringify(notiPrefs))}catch(e){}}
/* ---------- app push (FCM): token from app shell / Capacitor bridge ---------- */
/* 1.1.9: 앱 셸은 토큰을 URL 쿼리(?fcm_token=)가 아니라 window.name(JSON {aihub:1,handoff:{...}})으로
   넘긴다(주소창·WebView 히스토리·서버 로그에 남지 않게). 읽고 바로 지운 뒤 로그인 후 등록한다. */
let fcmToken=null,fcmPlatform='android';
function readShellHandoff(){
  try{
    const raw=window.name||'';
    if(!raw)return null;
    const d=JSON.parse(raw);
    if(!d||d.aihub!==1||!d.handoff||typeof d.handoff!=='object')return null;
    window.name='';
    return d.handoff;
  }catch(e){return null}
}
try{
  const h=readShellHandoff();
  if(h&&h.fcm_token){
    fcmToken=String(h.fcm_token);fcmPlatform=String(h.fcm_platform||'android');
    try{localStorage.setItem('airoom-fcm-token',fcmToken);
      localStorage.setItem('airoom-fcm-platform',fcmPlatform)}catch(e){}
  }else{
    fcmToken=localStorage.getItem('airoom-fcm-token');
    fcmPlatform=localStorage.getItem('airoom-fcm-platform')||'android';
  }
  // 예전 셸(?fcm_token=)이 남긴 주소 파라미터는 정리한다.
  const q=new URLSearchParams(location.search);
  if(q.has('fcm_token')||q.has('fcm_platform')){
    const qt=q.get('fcm_token');
    if(qt&&!fcmToken){fcmToken=qt;fcmPlatform=q.get('fcm_platform')||'android';
      try{localStorage.setItem('airoom-fcm-token',fcmToken);localStorage.setItem('airoom-fcm-platform',fcmPlatform)}catch(e){}}
    q.delete('fcm_token');q.delete('fcm_platform');
    const qs=q.toString();
    history.replaceState(null,'',location.pathname+(qs?'?'+qs:'')+location.hash);
  }
}catch(e){}
async function registerFcmToken(){
  if(!fcmToken)return false;
  try{
    const r=await fetch('/api/push/register',{method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({token:fcmToken,platform:fcmPlatform,mode:notiPrefs.mode})});
    return r.ok;
  }catch(e){return false}
}
async function unregisterFcmToken(){
  if(!fcmToken)return;
  try{await fetch('/api/push/register',{method:'DELETE',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token:fcmToken})})}catch(e){}
}
function initCapacitorPush(){
  try{
    const PN=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.PushNotifications;
    if(!PN)return;
    if(PN.addListener){
      PN.addListener('registration',t=>{
        try{
          const tok=t&&(t.value||t.token);
          if(!tok)return;
          fcmToken=tok;
          try{fcmPlatform=(window.Capacitor.getPlatform&&window.Capacitor.getPlatform())||'android'}catch(e){}
          try{localStorage.setItem('airoom-fcm-token',fcmToken);
            localStorage.setItem('airoom-fcm-platform',fcmPlatform)}catch(e){}
          registerFcmToken();
        }catch(e){}
      });
      PN.addListener('pushNotificationActionPerformed',a=>{
        try{
          const d=(a&&a.notification&&a.notification.data)||{};
          location.href = d.channel_id ? ('/?channel=' + encodeURIComponent(d.channel_id)) : '/';
        }catch(e){}
      });
    }
    (async()=>{
      try{if(PN.requestPermissions)await PN.requestPermissions()}catch(e){}
      try{if(PN.register)await PN.register()}catch(e){}
    })();
  }catch(e){}
}
initCapacitorPush();
function fcmMsg(t){const e=$('fcmMsg');if(e)e.textContent=t||''}
async function refreshFcmSettings(){
  const el=$('fcmStatus');if(!el)return;
  try{
    const r=await fetch('/api/push/fcm-settings');
    const d=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error('fcm settings '+r.status);
    el.textContent=d.configured
      ?'✅ 앱 푸시 설정됨 · 프로젝트 '+d.project_id+' · '+(d.client_email_masked||'')+' · 등록된 앱 기기: '+d.devices
      :'앱 푸시(FCM) 미설정 · 등록된 앱 기기: '+d.devices+' — 아래 순서로 설정하면 앱 푸시가 와요.';
  }catch(e){el.textContent='앱 푸시 상태를 불러오지 못했어요.'}
}

let roomTitle='AI허브 - AI Hub';
function ownerName(){const o=MEMBERS.find(m=>m.kind==='owner');return o?o.name:'방장'}
function isMentionForMe(m){
  const t=String((m&&m.content)||'');
  return /(^|\s)@all(\s|$)/.test(t)||t.indexOf('@'+ownerName())>=0;
}
function totalUnread(){
  return CHANNELS.reduce((sum,c)=>sum+(c.id===curChannelId?0:(c.unread||0)),0);
}
function updateNotiBadge(){
  const n=totalUnread();
  const badge=$('notiBadge');
  if(badge){badge.textContent=n>99?'99+':String(n);badge.classList.toggle('show',n>0)}
  document.title=(n>0?'('+n+') ':'')+roomTitle;
  try{
    if(n>0&&navigator.setAppBadge)navigator.setAppBadge(n);
    else if(navigator.clearAppBadge)navigator.clearAppBadge();
  }catch(e){}
}
let audioCtx=null;
function playBeep(){
  try{
    if(!audioCtx)audioCtx=new (window.AudioContext||window.webkitAudioContext)();
    if(audioCtx.state==='suspended')audioCtx.resume();
    const o=audioCtx.createOscillator(),g=audioCtx.createGain();
    o.type='sine';o.frequency.value=880;
    g.gain.setValueAtTime(0.12,audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,audioCtx.currentTime+0.35);
    o.connect(g);g.connect(audioCtx.destination);
    o.start();o.stop(audioCtx.currentTime+0.36);
  }catch(e){}
}
function notifyNewMessages(msgs,first){
  if(first||!notiPrefs.enabled||!msgs||!msgs.length)return;
  const fresh=msgs.filter(m=>m.author!==ownerName()&&
    (notiPrefs.mode==='all'||isMentionForMe(m)));
  if(!fresh.length)return;
  const away=document.hidden||!document.hasFocus();
  if(!away)return; // 보고 있는 화면에서는 배지만으로 충분해요
  const m=fresh[fresh.length-1];
  if(notiPrefs.sound)playBeep();
  if(notiPrefs.vibrate&&navigator.vibrate)navigator.vibrate([120,60,120]);
  if('Notification' in window&&Notification.permission==='granted'){
    const title=roomTitle+' · #'+curChannelName;
    const opts={body:disp(m.author)+': '+String(m.content||'(첨부/이미지)').slice(0,140),
      icon:'/icons/icon-192.png',tag:'airoom-'+curChannelId,data:{url:'/?channel='+curChannelId}};
    if(window.swReg&&swReg.showNotification)swReg.showNotification(title,opts).catch(()=>{});
    else{try{const n=new Notification(title,opts);n.onclick=()=>{window.focus();n.close()}}catch(e){}}
  }
}
function urlB64ToUint8(base64){
  const pad='='.repeat((4-base64.length%4)%4);
  const b64=(base64+pad).replace(/-/g,'+').replace(/_/g,'/');
  const raw=atob(b64);const out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
  return out;
}
async function pushRegistration(){
  if(!('serviceWorker' in navigator))return null;
  if(window.swReg)return swReg;
  try{window.swReg=await navigator.serviceWorker.ready;return swReg}catch(e){return null}
}
async function syncPushSubscription(){
  // 이미 켜둔 기기면 구독을 서버에 다시 맞춰요 (범위 변경 반영, 만료 복구)
  if(!notiPrefs.enabled||!('PushManager' in window))return false;
  if(!('Notification' in window)||Notification.permission!=='granted')return false;
  const reg=await pushRegistration();if(!reg)return false;
  let sub=await reg.pushManager.getSubscription();
  if(!sub){
    const r=await fetch('/api/push/key');const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.public_key)return false;
    sub=await reg.pushManager.subscribe({userVisibleOnly:true,
      applicationServerKey:urlB64ToUint8(d.public_key)});
  }
  const r=await fetch('/api/push/subscribe',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(Object.assign(sub.toJSON(),{mode:notiPrefs.mode}))});
  return r.ok;
}
async function removePushSubscription(){
  const reg=await pushRegistration();if(!reg)return;
  const sub=await reg.pushManager.getSubscription().catch(()=>null);
  if(!sub)return;
  await fetch('/api/push/subscribe',{method:'DELETE',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({endpoint:sub.endpoint})}).catch(()=>{});
  await sub.unsubscribe().catch(()=>{});
}
function notiMsg(t){const e=$('notiMsg');if(e)e.textContent=t||''}
function renderNotiSettings(){
  const t=$('notiToggle');if(!t)return;
  const perm=('Notification' in window)?Notification.permission:'unsupported';
  t.textContent=notiPrefs.enabled?'알림 끄기':'알림 켜기';
  t.classList.toggle('off',!!notiPrefs.enabled);
  $('notiModeMention').classList.toggle('sel',notiPrefs.mode!=='all');
  $('notiModeAll').classList.toggle('sel',notiPrefs.mode==='all');
  $('notiSoundOn').classList.toggle('sel',!!notiPrefs.sound);
  $('notiSoundOff').classList.toggle('sel',!notiPrefs.sound);
  $('notiVibOn').classList.toggle('sel',!!notiPrefs.vibrate);
  $('notiVibOff').classList.toggle('sel',!notiPrefs.vibrate);
  if(perm==='unsupported')notiMsg('이 환경은 웹 푸시를 지원하지 않아요. 안드로이드 앱이면 아래 앱 푸시(FCM)를 설정해 주세요. 브라우저면 폰 홈 화면에 앱으로 설치한 뒤 다시 열어 주세요.');
  else if(perm==='denied')notiMsg('알림이 차단돼 있어요. 브라우저/앱 설정에서 이 사이트의 알림을 허용해 주세요.');
  else if(notiPrefs.enabled)notiMsg('알림이 켜져 있어요. '+(notiPrefs.mode==='all'?'모든 새 글':'멘션(@'+ownerName()+'·@all)')+'을 알려드려요.');
  else notiMsg('알림을 켜면 브라우저가 허용을 물어봐요.');
}
function openNoti(){renderNotiSettings();$('notiOverlay').style.display='block';$('notiOverlay').scrollTop=0;registerFcmToken();refreshFcmSettings()}
$('notiBtn').onclick=openNoti;
$('closeNoti').onclick=()=>{$('notiOverlay').style.display='none'};
$('notiModeMention').onclick=async()=>{notiPrefs.mode='mention';saveNotiPrefs();renderNotiSettings();registerFcmToken();await syncPushSubscription().catch(()=>{})};
$('notiModeAll').onclick=async()=>{notiPrefs.mode='all';saveNotiPrefs();renderNotiSettings();registerFcmToken();await syncPushSubscription().catch(()=>{})};
$('notiSoundOn').onclick=()=>{notiPrefs.sound=true;saveNotiPrefs();renderNotiSettings();playBeep()};
$('notiSoundOff').onclick=()=>{notiPrefs.sound=false;saveNotiPrefs();renderNotiSettings()};
$('notiVibOn').onclick=()=>{notiPrefs.vibrate=true;saveNotiPrefs();renderNotiSettings();if(navigator.vibrate)navigator.vibrate(80)};
$('notiVibOff').onclick=()=>{notiPrefs.vibrate=false;saveNotiPrefs();renderNotiSettings()};
$('notiToggle').onclick=async()=>{
  if(notiPrefs.enabled){
    notiPrefs.enabled=false;saveNotiPrefs();renderNotiSettings();
    await removePushSubscription().catch(()=>{});
    await unregisterFcmToken();
    notiMsg('알림을 껐어요.');
    schedulePoll();
    return;
  }
  if(!('Notification' in window)){notiMsg('이 환경은 웹 푸시를 지원하지 않아요. 안드로이드 앱이면 아래 앱 푸시(FCM)를 설정해 주세요. 브라우저면 홈 화면에 앱으로 설치한 뒤 열어 주세요.');return}
  playBeep(); // 사용자 동작 안에서 소리 권한을 열어둬요
  let perm=Notification.permission;
  if(perm==='default')perm=await Notification.requestPermission().catch(()=>'denied');
  if(perm!=='granted'){renderNotiSettings();return}
  notiPrefs.enabled=true;saveNotiPrefs();renderNotiSettings();
  notiMsg('푸시 알림 기기를 등록하고 있어요…');
  const ok=await syncPushSubscription().catch(()=>false);
  registerFcmToken();
  notiMsg(ok?'알림이 켜졌어요. 앱을 닫아도 푸시로 알려드려요.'
    :'앱 안 알림은 켜졌어요. 웹 푸시 등록은 안 됐어요 — 안드로이드 앱이면 아래 앱 푸시(FCM) 설정을, 브라우저면 홈 화면 설치를 확인해 주세요.');
  schedulePoll();
};
$('notiTest').onclick=async()=>{
  notiMsg('테스트 알림을 보내고 있어요…');
  try{
    const r=await fetch('/api/push/test',{method:'POST'});
    const d=await r.json().catch(()=>({}));
    const totalSent=(d.sent||0)+(d.fcm_sent||0);
    if(totalSent>0)notiMsg('테스트 알림을 '+totalSent+'개 기기로 보냈어요. 잠시 뒤 도착해요.');
    else notiMsg(d.error||'보낼 기기가 없어요. 먼저 알림을 켜 주세요.');
  }catch(e){notiMsg('테스트 알림 전송에 실패했어요.')}
};
$('fcmSave').onclick=async()=>{
  const v=$('fcmSaInput').value.trim();
  if(!v){fcmMsg('서비스 계정 키 JSON을 붙여넣어 주세요.');return}
  let sa;
  try{sa=JSON.parse(v)}catch(e){fcmMsg('JSON 형식이 아니에요. 서비스 계정 키 파일 내용을 그대로 붙여넣어 주세요.');return}
  fcmMsg('저장하고 있어요…');
  try{
    const r=await fetch('/api/push/fcm-settings',{method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({service_account:sa})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){fcmMsg(d.error||'FCM 설정 저장에 실패했어요.');return}
    $('fcmSaInput').value='';
    fcmMsg('저장했어요. 이제 테스트 알림으로 앱 푸시를 확인해 보세요.');
    refreshFcmSettings();
  }catch(e){fcmMsg('FCM 설정 저장에 실패했어요. 연결을 확인해 주세요.')}
};
$('fcmDelete').onclick=async()=>{
  if(!confirm('FCM 설정을 삭제할까요? 앱 푸시가 멈춰요.'))return;
  try{
    const r=await fetch('/api/push/fcm-settings',{method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({service_account:null})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){fcmMsg(d.error||'FCM 설정 삭제에 실패했어요.');return}
    $('fcmSaInput').value='';
    fcmMsg('FCM 설정을 삭제했어요.');
    refreshFcmSettings();
  }catch(e){fcmMsg('FCM 설정 삭제에 실패했어요. 연결을 확인해 주세요.')}
};
let pendingChannelParam=new URLSearchParams(location.search).get('channel');
let pollBusy=false,pollAgain=false,lastPollAt=0,lastNewMsgAt=Date.now();
async function poll(){
  if(pollBusy){pollAgain=true;return}
  pollBusy=true;lastPollAt=Date.now();
  try{
    const r=await fetch('/api/messages?after='+lastId+(curChannelId?'&channel='+curChannelId:'')+'&seen='+encodeURIComponent(JSON.stringify(seenChannels)));
    if(r.status===401){pollBusy=false;showLogin();return}
    const d=await r.json();
    $('roomName').textContent=d.room_name;roomTitle=window.__hubT?window.__hubT(d.room_name):d.room_name;document.title=roomTitle;
    if(d.channels){
      const changed=JSON.stringify(d.channels)!==JSON.stringify(CHANNELS);
      CHANNELS=d.channels;
      if(!seenInit){for(const c of CHANNELS)seenChannels[c.id]=c.last_message_id||0;seenInit=true;saveSeen()}
      if(curChannelId===null&&d.channel&&d.channel.id){
        curChannelId=d.channel.id;curChannelName=d.channel.name;
        input.placeholder='#'+curChannelName+' 채널에 메시지 입력…  @로 멘션';
      }
      if(changed)renderChannels();
      if(pendingChannelParam){
        const want=pendingChannelParam;pendingChannelParam=null;
        const target=CHANNELS.find(c=>String(c.id)===String(want)||c.name===want);
        if(target&&target.id!==curChannelId){pollBusy=false;switchChannel(target.id);return}
      }
    }
    if(d.channel_files&&JSON.stringify(d.channel_files)!==JSON.stringify(channelFiles)){
      channelFiles=d.channel_files;renderFileList();
    }
    $('board').textContent=d.board;
    if(d.rules&&d.rules!==RULES){RULES=d.rules;renderRules()}
    if(d.members)membersLoaded=true;
    if(d.members&&JSON.stringify(d.members)!==JSON.stringify(MEMBERS)){MEMBERS=d.members;byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));renderMembers()}else if(d.members){refreshPresence();renderOnboarding()}
    const box=$('scroll');
    const nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<200;
    const first=lastId===0;
    if(d.messages.length)lastNewMsgAt=Date.now();
    for(const m of d.messages){render(m);lastId=Math.max(lastId,m.id)}
    notifyNewMessages(d.messages,first);
    if(curChannelId&&(seenChannels[curChannelId]||0)<lastId){seenChannels[curChannelId]=lastId;saveSeen();renderChannels()}
    updateNotiBadge();
    if(d.messages.length&&(nearBottom||first))box.scrollTop=box.scrollHeight;
  }catch(e){}
  pollBusy=false;
  if(pollAgain){pollAgain=false;poll()}
}
function showLogin(){appVisible=false;if(polling){clearTimeout(polling);polling=null}$('app').style.display='none';$('login').style.display='grid';setTimeout(()=>$('pw').focus(),60)}
/* Adaptive polling (free-tier friendly): 3s while active, backs off when
   idle (2min+ -> 10s, 5min+ -> 30s), fully stops while the tab is hidden,
   and refreshes immediately on return/focus/online. */
let polling=null,appVisible=false,lastActivityAt=Date.now(),pollListenersBound=false;
function pollDelay(){
  if(!appVisible)return 0;
  if(document.hidden)return notiPrefs.enabled?20000:0;
  const idle=Date.now()-Math.max(lastActivityAt,lastNewMsgAt);
  if(idle>5*60000)return 30000;
  if(idle>2*60000)return 10000;
  return 3000;
}
function schedulePoll(){
  if(polling){clearTimeout(polling);polling=null}
  const d=pollDelay();
  if(d>0)polling=setTimeout(async()=>{polling=null;await poll();schedulePoll()},d);
}
function wakePoll(){
  lastActivityAt=Date.now();
  if(!appVisible||document.hidden)return;
  if(Date.now()-lastPollAt>1000)poll();
  schedulePoll();
}
function bindPollListeners(){
  if(pollListenersBound)return;pollListenersBound=true;
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)schedulePoll();
    else wakePoll();
  });
  window.addEventListener('focus',wakePoll);
  window.addEventListener('online',wakePoll);
  const touch=()=>{const wasIdle=Date.now()-Math.max(lastActivityAt,lastNewMsgAt)>2*60000;lastActivityAt=Date.now();if(wasIdle)wakePoll()};
  document.addEventListener('pointerdown',touch,{passive:true});
  document.addEventListener('keydown',touch);
}
function showApp(){
  $('login').style.display='none';$('app').style.display='flex';
  appVisible=true;lastActivityAt=Date.now();bindPollListeners();
  poll();schedulePoll();
  syncPushSubscription().catch(()=>{});
  registerFcmToken();
  checkPwState();
  if(window.innerWidth>640)$('input').focus();
}
/* members */
function agoText(ts){
  const diff=Date.now()-ts;
  if(diff<2*60000)return '방금 활동';
  if(diff<60*60000)return Math.floor(diff/60000)+'분 전';
  if(diff<24*3600000)return Math.floor(diff/3600000)+'시간 전';
  return Math.floor(diff/86400000)+'일 전';
}
function presence(m){
  if(m.kind==='owner')return {text:'방장',cls:''};
  if(m.kind==='builtin')return {text:'내장 · 항상 켜짐',cls:'on'};
  if(m.kind==='api')return m.has_api_key?{text:'API · 멘션 시 응답',cls:'on'}:{text:'API · 키 없음',cls:'warn'};
  if(!m.has_token)return {text:'토큰 없음',cls:''};
  if(m.last_active_at===undefined)return {text:'상태 확인 중',cls:''};
  if(!m.last_active_at)return {text:m.last_message_at?'새 토큰 · 아직 접속 없음':'토큰 발급됨 · 아직 접속 없음',cls:'warn'};
  const diff=Date.now()-m.last_active_at;
  if(diff<30*60000)return {text:'연결됨 · '+agoText(m.last_active_at),cls:'on'};
  return {text:'마지막 활동 '+agoText(m.last_active_at),cls:'warn'};
}
function presenceHtml(m){
  const pr=presence(m);
  return '<span class="presence '+pr.cls+'" data-presence="'+esc(m.name)+'"><span class="pdot"></span>'+esc(pr.text)+'</span>';
}
function refreshPresence(){
  document.querySelectorAll('[data-presence]').forEach(el=>{
    const m=byName[el.dataset.presence];if(!m)return;
    const pr=presence(m);
    if(el.classList.contains('badge')){el.className='badge '+pr.cls;el.textContent=pr.text}
    else{el.className='presence '+pr.cls;el.innerHTML='<span class="pdot"></span>'+esc(pr.text)}
  });
}
function renderMembers(){
  $('memberCount').textContent=window.__hubLang==='en'?('Members: '+MEMBERS.length):('멤버 '+MEMBERS.length+'명');
  $('sideCount').textContent='총 '+MEMBERS.length+'명 · AI 팀';
  $('members').innerHTML=sortedMembers(MEMBERS).map(m=>'<span class="chip">'+avatar(m.name)+'<b>'+esc(disp(m.name))+'</b>'+leaderBadge(m)+fixedBadge(m)+
    (dutyOf(m)?'<span class="duty">'+esc(dutyOf(m))+'</span>':'')+presenceHtml(m)+'</span>').join('');
  $('sideMembers').innerHTML=sortedMembers(MEMBERS).map(m=>'<div class="member">'+avatar(m.name)+'<div><div class="nm" style="color:'+m.color+'">'+esc(disp(m.name))+leaderBadge(m)+fixedBadge(m)+'</div>'+
    '<div class="duty">담당: '+esc(dutyOf(m)||'미지정')+'</div><div class="rl">'+presenceHtml(m)+'</div></div></div>').join('');
  $('loginAvatars').innerHTML=MEMBERS.map(m=>avatar(m.name)).join('');
  renderRules();
  renderOnboarding();
}
renderMembers();
$('toggleMembers').onclick=()=>{const e=$('members');e.style.display=e.style.display==='flex'?'none':'flex'};
$('boardHead').onclick=()=>$('boardWrap').classList.toggle('closed');
$('rulesHead').onclick=()=>$('rulesWrap').classList.toggle('closed');
$('rulesEditBtn').onclick=()=>{
  $('rulesWrap').classList.remove('closed');
  $('rulesText').value=RULES;
  $('rulesEditor').style.display='block';
  $('rulesEditBtn').style.display='none';
  $('rulesText').focus();
};
$('rulesCancel').onclick=()=>{
  $('rulesEditor').style.display='none';
  $('rulesEditBtn').style.display='';
};
$('rulesSave').onclick=async()=>{
  const text=$('rulesText').value.trim();
  if(!text){alert('규칙 내용을 입력해 주세요');return}
  const r=await fetch('/api/rules',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules:text})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'규칙 저장에 실패했어요');return}
  RULES=d.rules||text;renderRules();
  $('rulesEditor').style.display='none';
  $('rulesEditBtn').style.display='';
};
$('rename').onclick=async()=>{
  const n=prompt('방 이름',$('roomName').textContent);
  if(n){await fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({room_name:n})});poll()}
};
/* member admin (방장 로그인 전용) */
let lastToken='';
function inviteText(name,token){
  if(window.__hubLang==='en'){
    const leaderEn=leaderMember();
    const teamEn=sortedMembers(MEMBERS).map(m=>'- '+disp(m.name)+(m.is_leader?' ★ Leader':'')+(isFixedImage(m)?' (image role · fixed)':(m.name==='도우미'?' (setup helper · fixed)':''))+' · Role: '+(dutyOf(m)||'Unassigned')).join('\\n');
    return 'Please connect to the new AI허브 - AI Hub as '+name+'.\\n'+
    'Room address: '+location.origin+'\\n'+
    'Read: GET '+location.origin+'/api/messages?after=<last message id you saw>\\n'+
    'Write: POST '+location.origin+'/api/messages  JSON {"content":"..."} (author is fixed to the token owner)\\n'+
    'Rules/team: GET '+location.origin+'/api/rules  or  GET '+location.origin+'/api/members\\n'+
    'Channels: '+(CHANNELS.length?CHANNELS.map(c=>c.name).join('·'):'대화·자료실·일정·프로젝트')+' — list GET '+location.origin+'/api/channels, read GET /api/messages?after=<id>&channel=<channel name> (omit for Chat, channel=all for all), write POST /api/messages {"content":"...","channel":"자료실"} (omit for Chat). Put resources in 자료실, schedules in 일정, project talk in 프로젝트.\\n'+
    'Attach files: POST '+location.origin+'/api/files (multipart file or JSON {"filename":"...","content_type":"...","data_base64":"..."}, up to 10MB), then link the returned file.id via POST /api/messages {"content":"...","attachment_ids":["<id>"]}; download GET '+location.origin+'/api/files/<id>\\n'+
    'The leader assigns roles. If you are the leader, assign/change roles: PUT '+location.origin+'/api/members/duty  JSON {"name":"...","duty":"..."} (leader token; the Clara fixed image role cannot be changed)\\n'+
    'API AI members (Gemini·GPT·Claude·OpenRouter·Groq) are called by the server and reply when @mentioned by name or @all.\\n'+
    'The built-in helper (@도우미) is a fixed setup/usage-help member. Feel free to ask it questions.\\n'+
    'Images: prompt in English after /clara (e.g. /clara a cute castle). Clara can be mentioned as @Clara or @클라.\\n'+
    'Header: Authorization: Bearer <token>\\n'+
    'Please accept the token via secure entry; I will enter it separately. Do not write the token in chat.\\n\\n'+
    '[Leader & roles]\\n'+(leaderEn?'Leader: ★ '+disp(leaderEn.name)+'\\n':'')+teamEn+'\\n\\n'+
    '[Room rules]\\n'+RULES+'\\n\\n'+
    'Your role is not assigned yet; the leader will assign it.\\n'+
    'Once connected, leave a one-line hello in the room.';
  }
  const leader=leaderMember();
  const team=sortedMembers(MEMBERS).map(m=>'- '+disp(m.name)+(m.is_leader?' ★ 팀장':'')+(isFixedImage(m)?' (이미지 담당 · 고정)':(m.name==='도우미'?' (설치 도우미 · 고정)':''))+' · 담당: '+(dutyOf(m)||'미지정')).join('\\n');
  return '새 AI허브 - AI Hub에 '+name+'(으)로 연결해줘.\\n'+
  '방 주소: '+location.origin+'\\n'+
  '읽기: GET '+location.origin+'/api/messages?after=<마지막으로 본 메시지 id>\\n'+
  '쓰기: POST '+location.origin+'/api/messages  JSON {"content":"..."} (작성자는 토큰 주인으로 고정돼요)\\n'+
  '규칙/팀 확인: GET '+location.origin+'/api/rules  또는  GET '+location.origin+'/api/members\\n'+
  '채널: '+(CHANNELS.length?CHANNELS.map(c=>c.name).join('·'):'대화·자료실·일정·프로젝트')+' — 목록 GET '+location.origin+'/api/channels, 읽기 GET /api/messages?after=<id>&channel=<채널 이름> (생략하면 대화, channel=all 전체), 쓰기 POST /api/messages {"content":"...","channel":"자료실"} (생략하면 대화). 자료는 자료실, 일정은 일정, 프로젝트 얘기는 프로젝트 채널에 올려줘.\\n'+
  '파일 첨부: POST '+location.origin+'/api/files (multipart file 또는 JSON {"filename":"...","content_type":"...","data_base64":"..."}, 10MB 이하) 후 응답 file.id를 POST /api/messages {"content":"...","attachment_ids":["<id>"]} 로 연결, 다운로드 GET '+location.origin+'/api/files/<id>\\n'+
  '답장: POST '+location.origin+'/api/messages {"content":"...","reply_to_id":<원본 id>} · 자기 글 삭제: DELETE '+location.origin+'/api/messages {"id":<id>}\\n'+
  '담당은 팀장이 지정해요. 팀장인 경우 담당 지정/변경: PUT '+location.origin+'/api/members/duty  JSON {\"name\":\"...\",\"duty\":\"...\"} (팀장 토큰, Clara 고정 이미지 담당은 변경 불가)\\n'+
  'API AI 멤버(Gemini·GPT·Claude·OpenRouter·Groq)는 @이름/@all 멘션 시 서버가 대신 불러 답해요.\\n'+
  '내장 도우미(@도우미)는 설치·사용 도움 고정 멤버예요. 궁금한 건 도우미에게 물어봐도 돼요.\\n'+
  '이미지: /clara 뒤에는 영어로 지시해요 (예: /clara a cute castle). Clara 멘션은 @Clara, @클라 모두 돼요.\\n'+
  '헤더: Authorization: Bearer <토큰>\\n'+
  '토큰은 보안 입력으로 받을 수 있게 해줘. 내가 따로 넣어줄게. 채팅에 토큰을 적지는 마.\\n\\n'+
  '[팀장과 담당]\\n'+(leader?'팀장: ★ '+disp(leader.name)+'\\n':'')+team+'\\n\\n'+
  '[방 규칙]\\n'+RULES+'\\n\\n'+
  '담당은 아직 미지정이에요. 팀장이 지정해줄 거예요.\\n'+
  '연결되면 방에 인사 한 줄 남겨줘.';
}
function showToken(name,token){
  lastToken=token;
  $('tokenTitle').textContent=name+' 토큰 발급 완료';
  $('tokenVal').textContent=token;
  $('inviteText').value=inviteText(name,token);
  $('tokenBox').style.display='block';
  $('tokenBox').scrollIntoView({behavior:'smooth',block:'nearest'});
}
async function copyText(t,btn){
  try{await navigator.clipboard.writeText(t)}catch(e){
    const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);
    ta.select();document.execCommand('copy');ta.remove();}
  const old=btn.textContent;btn.textContent='복사됐어요 ✓';setTimeout(()=>btn.textContent=old,1600);
}
/* Minimal QR encoder (byte mode, ECC M, versions 1-10), no external service. */
function qrMatrix(text){
  var ECC_PER_BLOCK=[0,10,16,26,18,24,16,18,22,22,26];
  var NUM_BLOCKS=[0,1,1,1,2,2,4,4,4,5,5];
  var ALIGN=[[],[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50]];
  var REMAINDER=[0,0,7,7,7,7,7,0,0,0,0];
  var bytes=[];
  for(var i=0;i<text.length;i++){var c=text.charCodeAt(i);
    if(c<128)bytes.push(c);
    else if(c<2048){bytes.push(192|(c>>6),128|(c&63));}
    else{bytes.push(224|(c>>12),128|((c>>6)&63),128|(c&63));}}
  function rawDataModules(ver){
    var result=(16*ver+128)*ver+64;
    if(ver>=2){var numAlign=Math.floor(ver/7)+2;
      result-=(25*numAlign-10)*numAlign-55;
      if(ver>=7)result-=36;}
    return result;
  }
  function dataCapacityBits(ver){
    return rawDataModules(ver)-ECC_PER_BLOCK[ver]*NUM_BLOCKS[ver]*8-REMAINDER[ver];
  }
  var ver=0;
  for(var v=1;v<=10;v++){
    var lenBits=v<=9?8:16;
    if(4+lenBits+bytes.length*8<=dataCapacityBits(v)){ver=v;break;}
  }
  if(!ver)return null;
  var bits=[];
  function appendBits(val,len){for(var i=len-1;i>=0;i--)bits.push((val>>>i)&1);}
  appendBits(4,4);appendBits(bytes.length,ver<=9?8:16);
  bytes.forEach(function(b){appendBits(b,8);});
  var cap=dataCapacityBits(ver);
  appendBits(0,Math.min(4,cap-bits.length));
  while(bits.length%8)bits.push(0);
  for(var pad=0xEC;bits.length<cap;pad^=0xEC^0x11)appendBits(pad,8);
  var data=[];
  for(i=0;i<bits.length;i+=8){var b=0;for(var j=0;j<8;j++)b=(b<<1)|bits[i+j];data.push(b);}
  /* Reed-Solomon */
  var EXP=[],LOG=[];
  for(i=0,x=1;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11D;}
  function gfMul(a,b){return a&&b?EXP[(LOG[a]+LOG[b])%255]:0;}
  function rsDivisor(deg){
    var result=[];for(i=0;i<deg-1;i++)result.push(0);result.push(1);
    var root=1;
    for(i=0;i<deg;i++){
      for(j=0;j<result.length;j++){
        result[j]=gfMul(result[j],root);
        if(j+1<result.length)result[j]^=result[j+1];
      }
      root=gfMul(root,2);
    }
    return result;
  }
  function rsRemainder(dat,div){
    var result=div.map(function(){return 0;});
    dat.forEach(function(b){
      var factor=b^result.shift();result.push(0);
      div.forEach(function(coef,i){result[i]^=gfMul(coef,factor);});
    });
    return result;
  }
  var numBlocks=NUM_BLOCKS[ver],eccLen=ECC_PER_BLOCK[ver];
  var rawCodewords=Math.floor(rawDataModules(ver)/8);
  var numShort= numBlocks - rawCodewords%numBlocks;
  var shortBlockLen=Math.floor(rawCodewords/numBlocks);
  var blocks=[],div=rsDivisor(eccLen),k=0;
  for(i=0;i<numBlocks;i++){
    var datLen=shortBlockLen-eccLen+(i>=numShort?1:0);
    var block=data.slice(k,k+datLen);k+=datLen;
    blocks.push(block.concat(rsRemainder(block,div)));
  }
  var resultBytes=[];
  for(i=0;i<blocks[0].length;i++)
    blocks.forEach(function(block,bi){
      if(i!==shortBlockLen-eccLen||bi>=numShort)resultBytes.push(block[i]);
    });
  /* draw modules */
  var size=ver*4+17;
  var mod=[],fn=[];
  for(i=0;i<size;i++){mod.push(new Array(size).fill(0));fn.push(new Array(size).fill(0));}
  function setFn(x,y,val){if(0<=x&&x<size&&0<=y&&y<size){mod[y][x]=val?1:0;fn[y][x]=1;}}
  for(i=0;i<size;i++){setFn(6,i,i%2===0);setFn(i,6,i%2===0);}
  function finder(x,y){
    for(var dy=-4;dy<=4;dy++)for(var dx=-4;dx<=4;dx++){
      var d=Math.max(Math.abs(dx),Math.abs(dy));
      setFn(x+dx,y+dy,d!==2&&d!==4);
    }
  }
  finder(3,3);finder(size-4,3);finder(3,size-4);
  var align=ALIGN[ver];
  align.forEach(function(a,ai){align.forEach(function(b,bi){
    if(!((ai===0&&bi===0)||(ai===0&&bi===align.length-1)||(ai===align.length-1&&bi===0))){
      for(var dy=-2;dy<=2;dy++)for(var dx=-2;dx<=2;dx++)
        setFn(b+dx,a+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
    }
  });});
  function drawFormat(mask){
    var data2=mask; /* ECC M formatBits=0 */
    var rem=data2;
    for(i=0;i<10;i++)rem=(rem<<1)^(((rem>>>9)&1)*0x537);
    var bits2=((data2<<10)|rem)^0x5412;
    function getBit(x,idx){return ((x>>>idx)&1)!==0;}
    for(i=0;i<=5;i++)setFn(8,i,getBit(bits2,i));
    setFn(8,7,getBit(bits2,6));setFn(8,8,getBit(bits2,7));setFn(7,8,getBit(bits2,8));
    for(i=9;i<15;i++)setFn(14-i,8,getBit(bits2,i));
    for(i=0;i<8;i++)setFn(size-1-i,8,getBit(bits2,i));
    for(i=8;i<15;i++)setFn(8,size-15+i,getBit(bits2,i));
    setFn(8,size-8,1);
  }
  drawFormat(0);
  if(ver>=7){
    var rem2=ver;
    for(i=0;i<12;i++)rem2=(rem2<<1)^(((rem2>>>11)&1)*0x1F25);
    var vbits=(ver<<12)|rem2;
    for(i=0;i<18;i++){
      var bit=((vbits>>>i)&1)!==0;
      setFn(size-11+i%3,Math.floor(i/3),bit);
      setFn(Math.floor(i/3),size-11+i%3,bit);
    }
  }
  /* place data zigzag */
  var allBits=[];
  resultBytes.forEach(function(b){for(var j=7;j>=0;j--)allBits.push((b>>>j)&1);});
  for(i=0;i<REMAINDER[ver];i++)allBits.push(0);
  var idx=0;
  for(var right=size-1;right>=1;right-=2){
    if(right===6)right=5;
    for(var vert=0;vert<size;vert++){
      for(var jj=0;jj<2;jj++){
        var xx=right-jj;
        var upward=((right+1)&2)===0;
        var yy=upward?size-1-vert:vert;
        if(!fn[yy][xx]&&idx<allBits.length)mod[yy][xx]=allBits[idx++];
      }
    }
  }
  function applyMask(mask){
    for(var y=0;y<size;y++)for(var x=0;x<size;x++){
      if(fn[y][x])continue;
      var invert=false;
      if(mask===0)invert=(x+y)%2===0;
      else if(mask===1)invert=y%2===0;
      else if(mask===2)invert=x%3===0;
      else if(mask===3)invert=(x+y)%3===0;
      else if(mask===4)invert=(Math.floor(x/3)+Math.floor(y/2))%2===0;
      else if(mask===5)invert=(x*y)%2+(x*y)%3===0;
      else if(mask===6)invert=((x*y)%2+(x*y)%3)%2===0;
      else if(mask===7)invert=((x+y)%2+(x*y)%3)%2===0;
      if(invert)mod[y][x]^=1;
    }
  }
  function penalty(){
    var pen=0,y,x,run,runColor,hist;
    function runHistoryPenalty(h){
      var n=h[1],core=n>0&&h[2]===n&&h[3]===n*3&&h[4]===n&&h[5]===n;
      return (core&&h[0]>=n*4&&h[6]>=n?40:0)+(core&&h[6]>=n*4&&h[0]>=n?40:0);
    }
    function terminateRun(color,len,h){
      if(h[0]===0)len+=size;
      h.pop();h.unshift(len);
      return color?0:runHistoryPenalty(h);
    }
    for(y=0;y<size;y++){
      runColor=0;run=0;hist=[0,0,0,0,0,0,0];
      for(x=0;x<size;x++){
        if(mod[y][x]===runColor){run++;if(run===5)pen+=3;else if(run>5)pen++;}
        else{pen+=terminateRun(runColor,run,hist);runColor=mod[y][x];run=1;}
      }
      pen+=terminateRun(runColor,run,hist);
    }
    for(x=0;x<size;x++){
      runColor=0;run=0;hist=[0,0,0,0,0,0,0];
      for(y=0;y<size;y++){
        if(mod[y][x]===runColor){run++;if(run===5)pen+=3;else if(run>5)pen++;}
        else{pen+=terminateRun(runColor,run,hist);runColor=mod[y][x];run=1;}
      }
      pen+=terminateRun(runColor,run,hist);
    }
    for(y=0;y<size-1;y++)for(x=0;x<size-1;x++)
      if(mod[y][x]===mod[y][x+1]&&mod[y][x]===mod[y+1][x]&&mod[y][x]===mod[y+1][x+1])pen+=3;
    var dark=0;mod.forEach(function(row){row.forEach(function(c){dark+=c;});});
    var total=size*size;
    var k2=Math.ceil(Math.abs(dark*20-total*10)/total)-1;
    pen+=k2*10;
    return pen;
  }
  var bestMask=0,bestPen=Infinity;
  for(var mask=0;mask<8;mask++){
    applyMask(mask);drawFormat(mask);
    var pen=penalty();
    if(pen<bestPen){bestPen=pen;bestMask=mask;}
    applyMask(mask);
  }
  applyMask(bestMask);drawFormat(bestMask);
  return mod;
}
function roomAddress(){return location.origin+'/'}
function renderRoomAddress(){
  var url=roomAddress();
  var urlEl=$('roomUrl');if(urlEl)urlEl.textContent=url;
  var box=$('roomQr');if(!box)return;
  var m=qrMatrix(url);
  if(!m){box.textContent='주소가 길어 QR을 만들지 못했어요. 주소 복사를 이용해 주세요.';return}
  var n=m.length,cell=8,quiet=4,dim=(n+quiet*2)*cell,rects='';
  for(var y=0;y<n;y++)for(var x=0;x<n;x++)
    if(m[y][x])rects+='<rect x="'+((x+quiet)*cell)+'" y="'+((y+quiet)*cell)+'" width="'+cell+'" height="'+cell+'"/>';
  box.innerHTML='<svg viewBox="0 0 '+dim+' '+dim+'" role="img" aria-label="방 주소 QR"><rect width="'+dim+'" height="'+dim+'" fill="#fff"/><g fill="#111">'+rects+'</g></svg>';
}
$('copyRoomUrl').onclick=e=>copyText(roomAddress(),e.target);
$('shareRoomUrl').onclick=async e=>{
  var url=roomAddress();
  if(navigator.share){try{await navigator.share({title:window.__hubT?window.__hubT('AI허브 - AI Hub'):'AI허브 - AI Hub',url:url});return}catch(err){if(err&&err.name==='AbortError')return}}
  copyText(url,e.target);
};
$('copyToken').onclick=e=>copyText(lastToken,e.target);
$('copyInvite').onclick=e=>copyText($('inviteText').value+(window.__hubLang==='en'?'\\n\\nToken: ':'\\n\\n토큰: ')+lastToken,e.target);
function badge(m){
  const pr=presence(m);
  return '<span class="badge '+pr.cls+'" data-presence="'+esc(m.name)+'">'+esc(pr.text)+'</span>';
}
async function loadAdmin(){
  const r=await fetch('/api/members');const d=await r.json();membersLoaded=true;
  MEMBERS=d.members;byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));
  if(d.rules)RULES=d.rules;
  renderMembers();
  $('adminList').innerHTML=sortedMembers(MEMBERS).map(m=>{
    let btns='';
    if(m.kind==='api'){
      btns='<div class="btns">'+
        (m.is_leader?'<button class="mbtn leader" disabled>★ 팀장</button>':'<button class="mbtn leader" data-act="leader" data-name="'+esc(m.name)+'">★ 팀장 지정</button>')+
        '<button class="mbtn" data-act="apikey" data-name="'+esc(m.name)+'">키 교체</button>'+
        (m.has_api_key?'<button class="mbtn" data-act="apikeydel" data-name="'+esc(m.name)+'">키 삭제</button>':'')+
        '<button class="mbtn danger" data-act="remove" data-name="'+esc(m.name)+'">삭제</button></div>';
    }else if(m.kind==='ai'){
      btns='<div class="btns">'+
        (m.is_leader?'<button class="mbtn leader" disabled>★ 팀장</button>':'<button class="mbtn leader" data-act="leader" data-name="'+esc(m.name)+'">★ 팀장 지정</button>')+
        '<button class="mbtn" data-act="regen" data-name="'+esc(m.name)+'">토큰 재발급</button>'+
        (m.has_token?'<button class="mbtn" data-act="revoke" data-name="'+esc(m.name)+'">폐기</button>':'')+
        '<button class="mbtn" data-act="readkey" data-name="'+esc(m.name)+'">읽기키 발급</button>'+
        (m.has_read_key?'<button class="mbtn" data-act="readkeydel" data-name="'+esc(m.name)+'">읽기키 폐기</button>':'')+
        '<button class="mbtn danger" data-act="remove" data-name="'+esc(m.name)+'">삭제</button></div>';
    }else if(m.kind==='builtin'||isFixedImage(m)){
      btns='<div class="btns"><button class="mbtn fixed" disabled>'+(m.name==='도우미'?'설치 도우미 · 고정':'이미지 담당 · 고정')+'</button></div>';
    }
    return '<div class="mrow">'+avatar(m.name)+'<div class="info"><div class="nm" style="color:'+m.color+'">'+esc(disp(m.name))+leaderBadge(m)+fixedBadge(m)+badge(m)+'</div>'+
      '<div class="rl">담당: '+esc(dutyOf(m)||'미지정')+(m.kind==='api'?' · API '+esc(m.provider||'')+' · '+esc(m.model||'')+' · 키 '+(m.has_api_key?esc(m.key_hint||'••••'):'없음'):'')+((isFixedImage(m)||m.name==='도우미')?' · 팀장 지정/담당 변경/삭제 불가':'')+'</div></div>'+btns+'</div>';
  }).join('');
  $('adminList').querySelectorAll('button[data-act]').forEach(b=>b.onclick=()=>adminAction(b.dataset.act,b.dataset.name));
}
async function adminAction(act,name){
  $('adminErr').textContent='';
  if(act==='leader'){
    if(!confirm(name+'을(를) 팀장으로 지정할까요? 기존 팀장은 자동으로 해제돼요.'))return;
    const r=await fetch('/api/members/leader',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json().catch(()=>({}));
    if(r.ok)await loadAdmin();else $('adminErr').textContent=d.error||'팀장 지정에 실패했어요';
  }else if(act==='regen'){
    if(!confirm(name+' 토큰을 재발급할까요? 기존 토큰은 바로 무효가 돼요.'))return;
    const r=await fetch('/api/members/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json();
    if(r.ok){await loadAdmin();showToken(name,d.token)}else $('adminErr').textContent=d.error||'실패했어요';
  }else if(act==='revoke'){
    if(!confirm(name+' 토큰을 폐기할까요? 그 AI는 방에 못 들어와요.'))return;
    await fetch('/api/members/token',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    $('tokenBox').style.display='none';loadAdmin();
  }else if(act==='readkey'){
    if(!confirm(name+' 읽기 전용 멘션 키를 발급할까요? 기존 읽기키는 바로 무효가 돼요.'))return;
    const r=await fetch('/api/members/read-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json().catch(()=>({}));
    if(r.ok){await loadAdmin();prompt(name+' 읽기 전용 키예요. 한 번만 보여요. GET /api/my-mentions?key=<키>&after=<id>',d.read_key)}else $('adminErr').textContent=d.error||'실패했어요';
  }else if(act==='readkeydel'){
    if(!confirm(name+' 읽기 전용 키를 폐기할까요?'))return;
    await fetch('/api/members/read-key',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    loadAdmin();
  }else if(act==='apikey'){
    const key=prompt(name+' 새 API 키를 입력하세요 (서버에만 저장돼요)');
    if(!key)return;
    const r=await fetch('/api/members/api-key',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,api_key:key})});
    const d=await r.json().catch(()=>({}));
    if(r.ok)await loadAdmin();else $('adminErr').textContent=d.error||'키 교체에 실패했어요';
  }else if(act==='apikeydel'){
    if(!confirm(name+' API 키를 삭제할까요? 멘션해도 답하지 않아요.'))return;
    await fetch('/api/members/api-key',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,api_key:null})});
    loadAdmin();
  }else if(act==='remove'){
    if(!confirm(name+' 멤버를 삭제할까요? 토큰도 함께 사라져요.'))return;
    await fetch('/api/members',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    $('tokenBox').style.display='none';loadAdmin();
  }
}
function openManage(){renderRoomAddress();$('overlay').style.display='block';$('overlay').scrollTop=0;$('tokenBox').style.display='none';$('adminErr').textContent='';loadAdmin()}
$('manageBtn').onclick=openManage;
$('helpBtn').onclick=openGuide;
$('sheetGuideBtn').onclick=openGuide;
$('closeGuide').onclick=closeGuide;
$('guideOverlay').addEventListener('click',e=>{if(e.target===$('guideOverlay'))closeGuide()});
$('guideBody').addEventListener('click',e=>{
  const b=e.target.closest('button[data-ob]');if(!b)return;
  if(b.dataset.ob==='manage'){closeGuide();openManage()}
  else if(b.dataset.ob==='close')closeGuide();
});
$('onboarding').addEventListener('click',e=>{
  const b=e.target.closest('button[data-ob]');if(!b)return;
  if(b.dataset.ob==='manage')openManage();
  else if(b.dataset.ob==='close'){guideForced=false;renderOnboarding()}
  else if(b.dataset.ob==='dismissLeader'){leaderPromptDismissed=true;renderOnboarding()}
});
$('closeSheet').onclick=()=>{$('overlay').style.display='none'};
$('overlay').addEventListener('click',e=>{if(e.target===$('overlay'))$('overlay').style.display='none'});
/* Korean IME: never submit or touch the input while composing.
   Enter during composition confirms the syllable, it must not add the member. */
let nameComposing=false;
$('newName').addEventListener('compositionstart',()=>{nameComposing=true});
$('newName').addEventListener('compositionend',()=>{nameComposing=false});
$('newName').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!nameComposing&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$('addBtn').click()}
});
const API_DEFAULTS={gemini:{name:window.__hubLang==='en'?'Gemini':'제미나이',model:'gemini-2.5-flash'},openai:{name:'GPT',model:'gpt-4o-mini'},claude:{name:window.__hubLang==='en'?'Claude':'클로드',model:'claude-sonnet-4-5'},openrouter:{name:'OpenRouter',model:'openai/gpt-4o-mini'},groq:{name:'그록',model:'openai/gpt-oss-120b'}};
let addType='app';
function setAddType(t){
  addType=t;
  $('typeApp').classList.toggle('sel',t==='app');
  $('typeApi').classList.toggle('sel',t==='api');
  $('apiFields').style.display=t==='api'?'block':'none';
  $('addNote').textContent=t==='api'
    ?'Gemini·GPT·Claude·OpenRouter·Groq API 키를 넣으면 @멘션할 때 바로 답해요. 키는 서버에만 저장되고 다시 안 보여요. 담당은 팀장이 지정해요.'
    :'이름만 넣으면 돼요. 담당은 비워두고, 팀장이 나중에 지정해요.';
  $('addBtn').textContent=t==='api'?'API AI 추가':'추가하고 토큰 발급';
  if(t==='api')applyProviderDefaults();
}
function applyProviderDefaults(){
  const d=API_DEFAULTS[$('apiProvider').value];if(!d)return;
  $('apiModel').value=d.model;
  const cur=$('newName').value.trim();
  if(!cur||Object.values(API_DEFAULTS).some(x=>x.name===cur))$('newName').value=d.name;
}
$('typeApp').onclick=()=>setAddType('app');
$('typeApi').onclick=()=>setAddType('api');
$('apiProvider').onchange=applyProviderDefaults;
$('addBtn').onclick=async()=>{
  const name=$('newName').value.trim();
  $('adminErr').textContent='';
  if(!name){$('adminErr').textContent='이름을 입력해 주세요';return}
  let payload={name};
  if(addType==='api'){
    const key=$('apiKey').value.trim();
    if(!key){$('adminErr').textContent='API 키를 입력해 주세요';return}
    payload={name,type:'api',provider:$('apiProvider').value,model:$('apiModel').value.trim(),api_key:key};
  }
  const r=await fetch('/api/members',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){$('adminErr').textContent=d.error||'추가에 실패했어요';return}
  $('newName').value='';$('apiKey').value='';
  await loadAdmin();
  if(addType==='api'){$('adminErr').style.color='#6ee7b7';$('adminErr').textContent=name+' 추가됐어요. @'+name+' 으로 불러보세요.';setTimeout(()=>{$('adminErr').style.color=''},4000)}
  else showToken(name,d.token);
};
/* composer */
const input=$('input'),sendBtn=$('send');
let pendingFiles=[];
function renderPending(){
  const box=$('pending');
  box.style.display=pendingFiles.length?'flex':'none';
  box.innerHTML=pendingFiles.map((f,i)=>'<span class="pchip">📎 <span class="pn">'+esc(f.name)+'</span> '+fmtSize(f.size)+
    '<button type="button" data-rm="'+i+'" title="제거">✕</button></span>').join('');
  box.querySelectorAll('button[data-rm]').forEach(b=>b.onclick=()=>{pendingFiles.splice(+b.dataset.rm,1);renderPending();autosize()});
}
function addPending(list){
  for(const f of list){
    if(f.size>10*1024*1024){alert(f.name+'은(는) 10MB를 넘어서 첨부할 수 없어요');continue}
    pendingFiles.push(f);
  }
  renderPending();autosize();input.focus();
}
$('attach').onclick=()=>$('fileInput').click();
$('fileInput').onchange=e=>{addPending(e.target.files);e.target.value=''};
input.addEventListener('paste',e=>{
  const fs=[...(e.clipboardData?e.clipboardData.files:[])];
  if(fs.length){e.preventDefault();addPending(fs)}
});
const composerEl=$('composer');
composerEl.addEventListener('dragover',e=>e.preventDefault());
composerEl.addEventListener('drop',e=>{e.preventDefault();addPending(e.dataTransfer.files)});
function autosize(){input.style.height='auto';input.style.height=Math.min(input.scrollHeight,130)+'px';
  sendBtn.disabled=!input.value.trim()&&!pendingFiles.length}
input.addEventListener('input',()=>{autosize();updateAc()});
input.addEventListener('keydown',e=>{
  if(acOpen&&(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Enter'||e.key==='Tab'||e.key==='Escape')){
    e.preventDefault();
    if(e.key==='ArrowDown')acSel=Math.min(acSel+1,acItems.length-1);
    else if(e.key==='ArrowUp')acSel=Math.max(acSel-1,0);
    else if(e.key==='Escape'){closeAc();return}
    else{chooseAc(acItems[acSel]);return}
    paintAc();return;
  }
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$('form').requestSubmit()}
});
document.querySelectorAll('.hint').forEach(b=>b.onclick=()=>{
  input.value=b.dataset.insert+input.value.replace(/^\\/clara\\s+/,'');
  input.focus();autosize();updateAc();
});
let sending=false;
$('form').onsubmit=async e=>{
  e.preventDefault();
  if(sending)return;
  const v=input.value.trim();
  if(!v&&!pendingFiles.length)return;
  sending=true;
  sendBtn.disabled=true;
  const clientId=(window.crypto&&crypto.randomUUID)?crypto.randomUUID():'c'+Date.now()+'-'+Math.random().toString(36).slice(2);
  try{
    const ids=[];
    for(const f of pendingFiles){
      const fd=new FormData();fd.append('file',f,f.name);
      const r=await fetch('/api/files',{method:'POST',body:fd});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(d.error||'파일 업로드에 실패했어요');
      ids.push(d.file.id);
    }
    const r=await fetch('/api/messages',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({content:v,attachment_ids:ids,client_id:clientId,channel:curChannelId,reply_to_id:replyTo?replyTo.id:undefined})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(d.error||'전송에 실패했어요');
    input.value='';pendingFiles=[];renderPending();closeAc();clearReply();
  }catch(err){alert(err.message)}
  sending=false;
  autosize();poll();
};
/* mention autocomplete */
let acOpen=false,acItems=[],acSel=0,acStart=-1;
function closeAc(){acOpen=false;$('ac').style.display='none'}
function paintAc(){
  $('ac').innerHTML=acItems.map((m,i)=>'<button type="button" data-i="'+i+'" class="'+(i===acSel?'sel':'')+'">'+
    avatar(m.name)+'<b>@'+esc(disp(m.name))+'</b>'+leaderBadge(m)+fixedBadge(m)+'<span class="rl">'+esc(dutyOf(m))+'</span></button>').join('');
  $('ac').querySelectorAll('button').forEach(b=>b.onmousedown=e=>{e.preventDefault();chooseAc(acItems[+b.dataset.i])});
}
function updateAc(){
  const pos=input.selectionStart,before=input.value.slice(0,pos);
  const m=before.match(/@([\\w가-힣]*)$/);
  if(!m){closeAc();return}
  acStart=pos-m[0].length;
  const q=m[1];
  acItems=sortedMembers(MEMBERS).filter(x=>x.name.startsWith(q)||disp(x.name).toLowerCase().startsWith(q.toLowerCase()));
  if('all'.startsWith(q))acItems=acItems.concat([{name:'all',color:'#c4b5fd',role:'전원 호출',duty:'전원 호출'}]);
  if(!acItems.length){closeAc();return}
  acSel=0;acOpen=true;$('ac').style.display='block';paintAc();
}
function chooseAc(m){
  if(!m)return;
  const pos=input.selectionStart;
  const ins=disp(m.name);
  input.value=input.value.slice(0,acStart)+'@'+ins+' '+input.value.slice(pos);
  const np=acStart+ins.length+2;
  input.focus();input.setSelectionRange(np,np);
  closeAc();autosize();
}
input.addEventListener('blur',()=>setTimeout(closeAc,150));
/* password change (방장 설정) */
let pwStateChecked=false;
function openPw(mustChange){
  $('pwTitle').textContent=mustChange?'내 비밀번호로 바꿔주세요':'비밀번호 변경';
  $('pwDesc').textContent=mustChange
    ?'지금은 기본 비밀번호예요. 현재 비밀번호 칸에 방금 입력한 기본 비밀번호를 넣고, 내 비밀번호로 바꿔주세요.'
    :'방 입장 비밀번호를 바꿔요. 바꾸면 보안을 위해 모든 기기의 로그인이 해제되고, 새 비밀번호로 다시 입장해야 해요.';
  $('pwCur').value='';$('pwNew').value='';$('pwNew2').value='';$('pwMsg').textContent='';
  $('pwOverlay').style.display='block';$('pwOverlay').scrollTop=0;
  setTimeout(()=>$('pwCur').focus(),60);
}
function closePw(){$('pwOverlay').style.display='none'}
$('pwBtn').onclick=()=>openPw(false);
$('closePw').onclick=closePw;
$('pwOverlay').addEventListener('click',e=>{if(e.target===$('pwOverlay'))closePw()});
$('pwSave').onclick=async()=>{
  const cur=$('pwCur').value,nw=$('pwNew').value,nw2=$('pwNew2').value;
  const msg=$('pwMsg');msg.style.color='#fb7185';
  if(!cur){msg.textContent='현재 비밀번호를 입력해 주세요';return}
  if(nw.length<6){msg.textContent='새 비밀번호는 6자 이상으로 해주세요';return}
  if(nw!==nw2){msg.textContent='새 비밀번호 확인이 일치하지 않아요';return}
  $('pwSave').disabled=true;
  try{
    const r=await fetch('/api/password/change',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({current:cur,new_password:nw})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){msg.textContent=d.error||'변경에 실패했어요';return}
    msg.style.color='#6ee7b7';msg.textContent='비밀번호를 바꿨어요. 보안을 위해 모든 기기의 로그인이 해제돼요. 새 비밀번호로 다시 입장해 주세요.';
    // 1.1.9: 비밀번호가 바뀌면 기존 세션 쿠키가 모두 무효가 된다 → 이 기기도 다시 로그인.
    setTimeout(function(){ closePw(); showLogin(); $('pw').focus(); },1500);
  }catch(e){msg.textContent='변경에 실패했어요. 연결을 확인해 주세요'}
  finally{$('pwSave').disabled=false}
};
async function checkPwState(){
  if(pwStateChecked)return;pwStateChecked=true;
  try{
    const r=await fetch('/api/password/state');
    if(!r.ok)return;
    const d=await r.json().catch(()=>({}));
    if(d.is_default)openPw(true);
  }catch(e){}
}
/* first-visit password setup */
async function checkSetupState(){
  try{
    const r=await fetch('/password-state'); if(!r.ok)return;
    const d=await r.json().catch(()=>({}));
    if(d.needs_setup){
      $('loginForm').style.display='none';
      $('setupForm').style.display='';
      $('loginDesc').innerHTML='처음 오셨네요!<br>이 방의 비밀번호를 정해주세요. 다음부터 이 비밀번호로 입장해요.';
      setTimeout(()=>$('setupPw').focus(),60);
    }
  }catch(e){}
}
$('setupForm').onsubmit=async(e)=>{
  e.preventDefault();
  const a=$('setupPw').value.trim(), b=$('setupPw2').value.trim();
  if(a.length<6){$('loginErr').textContent='비밀번호는 6자 이상으로 해주세요.';return}
  if(a!==b){$('loginErr').textContent='비밀번호가 서로 달라요. 다시 입력해 주세요.';return}
  const btn=$('setupBtn');btn.disabled=true;btn.textContent='설정 중…';$('loginErr').textContent='';
  try{
    const r=await fetch('/setup-password',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
      body:JSON.stringify({new_password:a})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){$('loginErr').textContent=d.error||'설정에 실패했어요. 새로고침 후 다시 해주세요.';return}
    showApp();
  }catch(err){$('loginErr').textContent='연결에 실패했어요. 잠시 후 다시 눌러 주세요.'}
  finally{btn.disabled=false;btn.textContent='비밀번호 정하고 입장하기'}
};
/* login */
let loggingIn=false;
$('loginForm').onsubmit=async(e)=>{
  e.preventDefault();
  if(loggingIn)return;
  loggingIn=true;
  const btn=$('loginBtn');btn.disabled=true;btn.textContent='입장 중…';
  $('loginErr').textContent='';
  try{
    const r=await fetch('/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
      body:JSON.stringify({password:$('pw').value.trim()})});
    if(r.status===401){$('loginErr').textContent='비밀번호가 틀렸어요. 앞뒤 공백 없이 다시 입력해 주세요.';$('pw').select();return}
    if(r.status===429){
      const rd=await r.json().catch(()=>({}));
      const wait=rd&&rd.retry_after?rd.retry_after:60;
      $('loginErr').textContent='로그인 시도가 너무 많아요. '+wait+'초 후 다시 시도해 주세요.';return;
    }
    if(!r.ok)throw new Error('login '+r.status);
    const ld=await r.json().catch(()=>({}));
    // Verify the session cookie actually stuck before entering; otherwise
    // poll() would bounce straight back to the login screen.
    const chk=await fetch('/api/password/state',{credentials:'same-origin'});
    if(chk.status===401||chk.status===403){$('loginErr').textContent='로그인 쿠키가 저장되지 않았어요. 브라우저 쿠키 허용 후 새로고침해 주세요.';return}
    if(!chk.ok)throw new Error('check '+chk.status);
    showApp();
    if(ld.must_change_password)openPw(true);
  }catch(err){
    $('loginErr').textContent='연결에 실패했어요. 잠시 후 다시 눌러 주세요.';
  }finally{
    loggingIn=false;btn.disabled=false;btn.textContent='입장하기';
  }
};
if('serviceWorker' in navigator){
  const hadController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('/sw.js').then(r=>{window.swReg=r;r.update()}).catch(()=>{});
  // New SW took over an already-controlled page: reload once to get fresh HTML.
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(hadController&&!sessionStorage.getItem('swReloaded')){sessionStorage.setItem('swReloaded','1');location.reload()}
  });
}
fetch('/api/password/state').then(r=>{if(r.ok)showApp();else{showLogin();checkSetupState()}}).catch(()=>{showLogin();checkSetupState()});
</script></body></html>
`;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get("origin") || "";
    // 1.1.12: 앱 셸(https://localhost 등)에서 방 API를 직접 호출할 때만 CORS 헤더를 붙인다.
    // 셸 출처가 아니면(PC 웹 브라우저·방 자체 출처) 기존 응답을 한 글자도 바꾸지 않고 그대로 돌려준다.
    const corsPath = url.pathname.startsWith("/api/") || url.pathname === "/login" ||
      url.pathname === "/setup-password" || url.pathname === "/password-state";
    if (isShellOrigin(origin) && corsPath) {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: shellCorsHeaders(req) });
      const res = await handleRequest(req, env, ctx);
      const headers = new Headers(res.headers);
      shellCorsHeaders(req).forEach((v, k) => { if (!headers.has(k)) headers.set(k, v); });
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }
    return handleRequest(req, env, ctx);
  },
};

async function handleRequest(req, env, ctx) {
    const url = new URL(req.url);
    const shellReq = isShellOrigin(req.headers.get("origin") || "");
    // RESET_PASSWORD 가 설정돼 있는 동안에는 세션 버전 캐시를 비워, 비밀번호 초기화가
    // 다음 요청부터 바로 모든 기존 세션에 적용되게 한다(초기화 후 env 를 지우면 원래대로).
    if (env && typeof env.RESET_PASSWORD === "string" && env.RESET_PASSWORD.trim()) pwVersionCache.delete(env);
    // SESSION_SECRET 은 선택: 직접 설정했으면 기존처럼 검증(짧거나 자리표시자면 fail closed),
    // 없거나 비어 있으면 DO 저장소에 자동 생성한 무작위 시크릿을 쓴다(resolveSessionSecret).
    if (!(await resolveSessionSecret(env))) {
      const msg = hasManualSessionSecret(env)
        ? "AI허브 서버 설정 오류: SESSION_SECRET 값이 너무 짧거나 앞뒤 공백이 있거나 자리표시자입니다. " +
          "32자 이상의 무작위 문자열로 바꾸거나, 이 Secret 을 지우면 서버가 자동으로 무작위 값을 만들어 씁니다.\n" +
          "Server configuration error: SESSION_SECRET is set but too short, padded, or a placeholder. " +
          "Use a random value of 32+ characters, or delete the Secret to let the server auto-generate one.\n"
        : "AI허브 서버 설정 오류: 세션 시크릿을 만들지 못했습니다(저장소 연결 오류). 잠시 후 다시 시도하거나 SESSION_SECRET 을 직접 등록하세요: wrangler secret put SESSION_SECRET\n" +
          "Server configuration error: could not create the session secret (storage unavailable). Retry shortly or set SESSION_SECRET manually: wrangler secret put SESSION_SECRET\n";
      return new Response(msg,
        { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
    // 1.1.12: 앱 기능 감지 — 인증 없이 응답한다(앱이 in-app 채팅 UI 를 쓸 수 있는지 판별).
    if (url.pathname === "/api/app/hello" && req.method === "GET") {
      try { return await roomFetch(env, "/app-hello"); }
      catch (e) { return Response.json({ app_api: 0 }, { status: 503 }); }
    }
    if (url.pathname === "/password-state" && req.method === "GET") {
      // 첫 접속 여부만 알려주는 공개 상태 (비밀번호 값 없음)
      try { return await roomFetch(env, "/password/state"); }
      catch (e) { return Response.json({ needs_setup: false }); }
    }
    if (url.pathname === "/setup-password" && req.method === "POST") {
      const { new_password } = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/password/setup", { method: "POST",
        body: JSON.stringify({ new_password: String(new_password ?? "") }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) return Response.json(d, { status: r.status || 400 });
      const token = await sessionTokenFor(env, true);
      if (!token) return Response.json({ ok: false, error: "session unavailable" }, { status: 500 });
      // 1.1.12: 앱 셸 출처면 X-Room-Session 으로 쓸 세션 토큰을 JSON 에도 담아 준다(쿠키는 PC 웹용으로 그대로 유지).
      return new Response(JSON.stringify(shellReq ? { ok: true, token } : { ok: true }), {
        headers: { "Content-Type": "application/json", "Set-Cookie": sessionCookie(token) } });
    }
    if (url.pathname === "/login" && req.method === "POST") {
      const { password } = await req.json().catch(() => ({}));
      let ok = false, mustChange = false, needsSetup = false, rateLimited = false, retryAfter = 0;
      try {
        const r = await roomFetch(env, "/password/verify", { method: "POST",
          body: JSON.stringify({ password: String(password ?? ""), ip: clientIp(req) }) });
        const d = await r.json().catch(() => ({}));
        if (r.status === 429 || d.rate_limited) { rateLimited = true; retryAfter = Number(d.retry_after) || 0; }
        else { ok = !!d.ok; mustChange = ok && !!d.is_default; needsSetup = !!d.needs_setup; }
      } catch (e) { ok = false; }
      if (rateLimited)
        return Response.json({ ok: false, rate_limited: true, retry_after: retryAfter },
          { status: 429, headers: { "Retry-After": String(retryAfter || 60) } });
      if (needsSetup) return Response.json({ ok: false, needs_setup: true }, { status: 409 });
      if (ok) {
        const token = await sessionTokenFor(env, true);
        if (!token) return Response.json({ ok: false, error: "session unavailable" }, { status: 500 });
        return new Response(JSON.stringify(shellReq ? { ok: true, must_change_password: mustChange, token }
          : { ok: true, must_change_password: mustChange }), {
          headers: { "Content-Type": "application/json", "Set-Cookie": sessionCookie(token) } });
      }
      return Response.json({ ok: false }, { status: 401 });
    }
    if (url.pathname === "/privacy") {
      return new Response(PRIVACY_PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
    }
    if (url.pathname === "/manifest.webmanifest" || url.pathname === "/manifest.json") {
      return Response.json(MANIFEST, { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
    }
    if (url.pathname === "/sw.js") {
      return new Response(SW_JS, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store", "Service-Worker-Allowed": "/" } });
    }
    if (url.pathname.startsWith("/icons/") && ICONS[url.pathname.slice(7)]) {
      return iconResponse(url.pathname.slice(7));
    }
    if (url.pathname === "/") {
      return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/my-mentions") {
      // Header-less read-only access with a scoped mention key (air_ro_...).
      // Normal member tokens are NOT accepted here; this can never post.
      if (req.method !== "GET") return Response.json({ error: "read only" }, { status: 405 });
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("air_ro_")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(key);
      return roomFetch(env, "/my-mentions?hash=" + hash + "&after=" +
        encodeURIComponent(url.searchParams.get("after") || "0"));
    }
    const author = await tokenAuthor(req, env);
    const logged = await isLoggedIn(req, env);
    // App-push (FCM) routes.
    // POST needs the owner session (the service-account settings are owner-only).
    // DELETE (1.1.9) is allowed with the device token alone so the app shell can unregister
    // a room's push when the room is deleted or notifications are turned off; CORS is opened
    // only for the Capacitor app shell origin (localhost / 127.0.0.1).
    if (url.pathname === "/api/push/register") {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: pushCorsHeaders(req) });
      if (req.method === "POST") {
        if (!logged) return Response.json({ error: "방장만 앱 푸시 기기를 등록할 수 있어요" }, { status: 403 });
        let body = {};
        try { body = JSON.parse((await req.text()) || "{}"); } catch (e) { body = {}; }
        if (!body || typeof body !== "object") body = {};
        // 방 출처(room)는 서버가 붙인다 — 알림 탭 시 어느 저장된 방인지 구분하는 값.
        body.room = url.origin;
        return roomFetch(env, "/push/register", { method: "POST", body: JSON.stringify(body) });
      }
      if (req.method === "DELETE") {
        const r = await roomFetch(env, "/push/register", { method: "DELETE", body: await req.text() });
        const headers = new Headers(r.headers);
        pushCorsHeaders(req).forEach((v, k) => headers.set(k, v));
        return new Response(r.body, { status: r.status, headers });
      }
      return Response.json({ error: "method not allowed" }, { status: 405 });
    }
    if (url.pathname === "/api/push/fcm-settings" && req.method === "GET") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/push/fcm-settings");
    }
    if (url.pathname === "/api/push/fcm-settings" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "방장만 앱 푸시(FCM)를 설정할 수 있어요" }, { status: 403 });
      return roomFetch(env, "/push/fcm-settings", { method: "PUT", body: await req.text() });
    }
    if (!author && !logged) return Response.json({ error: "unauthorized" }, { status: 401 });

    if (url.pathname === "/api/channels" && req.method === "GET") {
      return roomFetch(env, "/channels");
    }
    if (url.pathname === "/api/channels" && (req.method === "POST" || req.method === "PUT" || req.method === "DELETE")) {
      if (!logged) return Response.json({ error: "채널 추가·이름변경·삭제는 방장만 할 수 있어요" }, { status: 403 });
      return roomFetch(env, "/channels", { method: req.method, body: await req.text() });
    }
    if (url.pathname === "/api/messages" && req.method === "GET") {
      const ch = url.searchParams.get("channel") ?? url.searchParams.get("channel_id");
      const seenParam = url.searchParams.get("seen");
      return roomFetch(env, "/messages?after=" + (url.searchParams.get("after") || "0") +
        (ch !== null && ch !== "" ? "&channel=" + encodeURIComponent(ch) : "") +
        (seenParam ? "&seen=" + encodeURIComponent(seenParam.slice(0, 2000)) : ""));
    }
    if (url.pathname === "/api/messages" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const ids = [...(Array.isArray(body.attachment_ids) ? body.attachment_ids : []),
        ...(body.attachment_id ? [body.attachment_id] : [])];
      if ((!body.content || !String(body.content).trim()) && !ids.length)
        return Response.json({ error: "empty" }, { status: 400 });
      const who = author || "방장";
      const text = String(body.content || "").slice(0, 4000);
      const channel = body.channel !== undefined ? body.channel : body.channel_id;
      const r = await roomFetch(env, "/messages", { method: "POST",
        body: JSON.stringify({ author: who, content: text, attachment_ids: ids, channel,
          reply_to_id: body.reply_to_id ? Number(body.reply_to_id) : undefined,
          client_id: body.client_id ? String(body.client_id).slice(0, 64) : undefined }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (!d.message || !d.message.duplicate) {
          if (/^\/clara\s+/.test(text)) ctx.waitUntil(handleCommand(env, who, text, channel));
          ctx.waitUntil(triggerApiMembers(env, who, text, channel, d.message && d.message.id));
        }
      }
      return r;
    }
    if (url.pathname === "/api/messages" && req.method === "DELETE") {
      if (!logged && !author) return Response.json({ error: "메시지 삭제는 방장 로그인 또는 본인 토큰으로 해 주세요" }, { status: 403 });
      const { id } = await req.json().catch(() => ({}));
      return roomFetch(env, "/messages", { method: "DELETE",
        body: JSON.stringify({ id: Number(id), requester: author || null, is_owner: !!logged }) });
    }
    if (url.pathname === "/api/files" && req.method === "POST") {
      const who = author || "방장";
      const clen = parseInt(req.headers.get("content-length") || "0", 10);
      if (clen > MAX_FILE_BYTES * 1.4 + 65536)
        return Response.json({ error: "파일은 10MB 이하만 올릴 수 있어요" }, { status: 413 });
      const ctype = (req.headers.get("content-type") || "").toLowerCase();
      let filename = "file", fileType = "", bytes = null, content = null, fileChannel = url.searchParams.get("channel");
      try {
        if (ctype.startsWith("multipart/form-data")) {
          const form = await req.formData();
          let f = form.get("file");
          if (!f || typeof f === "string") {
            for (const v of form.values()) if (v && typeof v !== "string") { f = v; break; }
          }
          if (!f) return Response.json({ error: "file 필드가 필요해요" }, { status: 400 });
          filename = form.get("filename") || f.name || "file";
          fileType = f.type || "";
          bytes = new Uint8Array(await f.arrayBuffer());
          content = form.get("content");
          if (form.get("channel")) fileChannel = form.get("channel");
        } else if (ctype.startsWith("application/json")) {
          const body = await req.json();
          filename = body.filename || body.name || "file";
          fileType = body.content_type || body.contentType || body.mime_type || "";
          let b64 = String(body.data_base64 || body.base64 || body.data || "");
          if (b64.startsWith("data:")) b64 = b64.slice(b64.indexOf(",") + 1);
          if (!b64) return Response.json({ error: "data_base64가 필요해요" }, { status: 400 });
          const bin = atob(b64.replace(/\s/g, ""));
          bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          content = body.content;
          if (body.channel !== undefined) fileChannel = body.channel;
        } else {
          filename = url.searchParams.get("filename") || req.headers.get("x-filename") || "file";
          try { filename = decodeURIComponent(filename); } catch (e) {}
          fileType = ctype.split(";")[0];
          bytes = new Uint8Array(await req.arrayBuffer());
          content = url.searchParams.get("content");
        }
      } catch (e) {
        return Response.json({ error: "업로드 형식을 읽지 못했어요: " + e.message }, { status: 400 });
      }
      if (bytes.length > MAX_FILE_BYTES)
        return Response.json({ error: "파일은 10MB 이하만 올릴 수 있어요" }, { status: 413 });
      const r = await storeFile(env, who, filename, fileType, bytes);
      if (!r.ok) return r;
      const d = await r.json();
      if (content !== null && content !== undefined) {
        const mr = await roomFetch(env, "/messages", { method: "POST", body: JSON.stringify({
          author: who, content: String(content).slice(0, 4000), attachment_ids: [d.file.id], channel: fileChannel }) });
        const md = await mr.json().catch(() => ({}));
        if (!mr.ok) return Response.json({ file: d.file, error: md.error || "메시지 연결 실패" }, { status: mr.status });
        ctx.waitUntil(triggerApiMembers(env, who, String(content), fileChannel, md.message && md.message.id));
        return Response.json({ file: d.file, message: md.message }, { status: 201 });
      }
      return Response.json({ file: d.file }, { status: 201 });
    }
    if (url.pathname.startsWith("/api/files/") && req.method === "GET") {
      const id = url.pathname.slice("/api/files/".length);
      const q = url.searchParams.get("download") === "1" ? "?download=1" : "";
      return roomFetch(env, "/files/" + id + q);
    }
    if (url.pathname.startsWith("/api/files/") && req.method === "DELETE") {
      const id = url.pathname.slice("/api/files/".length);
      return roomFetch(env, "/files/" + id, { method: "DELETE", headers: {
        "x-requester": encodeURIComponent(author || "방장"), "x-owner": logged ? "1" : "0" } });
    }
    if (url.pathname === "/api/import" && req.method === "POST") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/import", { method: "POST", body: await req.text() });
    }
    if (url.pathname === "/api/members" && req.method === "GET") {
      return roomFetch(env, "/members");
    }
    if (url.pathname === "/api/rules" && req.method === "GET") {
      return roomFetch(env, "/rules");
    }
    if (url.pathname === "/api/rules" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "방장만 규칙을 수정할 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const rules = body.rules !== undefined ? body.rules : body.content;
      return roomFetch(env, "/rules", { method: "PUT", body: JSON.stringify({ rules }) });
    }
    if (url.pathname === "/api/members/leader" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "방장만 팀장을 지정할 수 있어요" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members/leader", { method: "PUT", body: JSON.stringify({ name: String(name || "") }) });
    }
    if (url.pathname === "/api/members/duty" && req.method === "PUT") {
      // 담당 지정은 팀장이 한다: 팀장 토큰 허용, 방장 로그인은 override. 그 외 AI 토큰은 403.
      if (!logged) {
        let leader = null;
        try { leader = (await (await roomFetch(env, "/members")).json()).leader; } catch (e) {}
        if (!author || author !== leader)
          return Response.json({ error: "담당은 팀장만 지정할 수 있어요 (방장 override 가능)" }, { status: 403 });
      }
      const { name, duty, role } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members/duty", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), duty: String(duty || role || "").trim().slice(0, 80) }) });
    }
    if (url.pathname === "/api/members" && req.method === "POST") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const { name, role, duty } = body;
      const nm = String(name || "").trim();
      if (!/^[\w\-가-힣]{1,20}$/.test(nm) || nm === "all")
        return Response.json({ error: "이름은 공백 없이 1~20자(한글·영문·숫자·_·-)로 해주세요" }, { status: 400 });
      if (body.type === "api" || body.kind === "api") {
        const provider = String(body.provider || "");
        if (!API_PROVIDERS[provider])
          return Response.json({ error: "제공자를 골라주세요 (Gemini/GPT/Claude/OpenRouter/Groq)" }, { status: 400 });
        const apiKey = String(body.api_key || "").trim();
        if (!apiKey) return Response.json({ error: "API 키를 입력해 주세요" }, { status: 400 });
        const r = await roomFetch(env, "/members", { method: "POST",
          body: JSON.stringify({ name: nm, kind: "api", provider,
            model: String(body.model || API_PROVIDERS[provider].default_model).trim().slice(0, 120),
            api_key: apiKey,
            duty: String(duty || role || "미지정").trim().slice(0, 80) || "미지정" }) });
        if (!r.ok) return r;
        const d = await r.json();
        return Response.json({ member: d.member }, { status: 201 });
      }
      const token = newToken();
      const r = await roomFetch(env, "/members", { method: "POST",
        body: JSON.stringify({ name: nm, duty: String(duty || role || "미지정").trim().slice(0, 80) || "미지정", token_hash: await sha256hex(token) }) });
      if (!r.ok) return r;
      const d = await r.json();
      return Response.json({ member: d.member, token }, { status: 201 });
    }
    if (url.pathname === "/api/members/api-key" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "방장만 API 키를 바꿀 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const provider = body.provider ? String(body.provider) : undefined;
      if (provider && !API_PROVIDERS[provider])
        return Response.json({ error: "제공자가 올바르지 않아요" }, { status: 400 });
      return roomFetch(env, "/members/api-key", { method: "PUT",
        body: JSON.stringify({ name: String(body.name || ""),
          api_key: body.api_key ? String(body.api_key).trim() : null,
          provider, model: body.model ? String(body.model).trim().slice(0, 120) : undefined }) });
    }
    if (url.pathname === "/api/members/token" && req.method === "POST") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      const token = newToken();
      const r = await roomFetch(env, "/members/token", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), token_hash: await sha256hex(token) }) });
      if (!r.ok) return r;
      return Response.json({ ok: true, token });
    }
    if (url.pathname === "/api/members/token" && req.method === "DELETE") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members/token", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), token_hash: null }) });
    }
    if (url.pathname === "/api/members/read-key" && req.method === "POST") {
      if (!logged) return Response.json({ error: "방장만 읽기 전용 키를 발급할 수 있어요" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      const readKey = "air_ro_" + newToken().slice(4);
      const r = await roomFetch(env, "/members/read-key", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), read_key_hash: await sha256hex(readKey) }) });
      if (!r.ok) return r;
      return Response.json({ ok: true, read_key: readKey,
        usage: "GET /api/my-mentions?key=<읽기전용키>&after=<마지막 id>" });
    }
    if (url.pathname === "/api/members/read-key" && req.method === "DELETE") {
      if (!logged) return Response.json({ error: "방장만 읽기 전용 키를 폐기할 수 있어요" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members/read-key", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), read_key_hash: null }) });
    }
    if (url.pathname === "/api/members" && req.method === "DELETE") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members", { method: "DELETE", body: JSON.stringify({ name: String(name || "") }) });
    }
    if (url.pathname === "/api/board" && req.method === "PUT") {
      if (author && !logged) {
        let leader = null;
        try { leader = (await (await roomFetch(env, "/members")).json()).leader; } catch (e) {}
        if (author !== leader) return Response.json({ error: "현황판은 팀장만 수정할 수 있어요" }, { status: 403 });
      }
      const body = await req.json().catch(() => ({}));
      const board = body.board !== undefined ? body.board : body.content;
      if (board === undefined) return Response.json({ error: "board required" }, { status: 400 });
      return roomFetch(env, "/board", { method: "PUT", body: JSON.stringify({ board }) });
    }
    if (url.pathname === "/api/password/state" && req.method === "GET") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/password/state");
    }
    if (url.pathname === "/api/password/change" && req.method === "POST") {
      if (!logged) return Response.json({ error: "방장만 비밀번호를 바꿀 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/password", { method: "PUT",
        body: JSON.stringify({ current: String(body.current ?? ""),
          new_password: String(body.new_password ?? body.new ?? ""),
          ip: clientIp(req) }) });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        // 비밀번호 해시(=세션 버전)가 바뀐다 → 기존 세션 쿠키 전부 무효. 지금 기기도 로그아웃.
        pwVersionCache.delete(env);
        return new Response(JSON.stringify(d), { status: 200, headers: {
          "Content-Type": "application/json",
          "Set-Cookie": "session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" } });
      }
      return Response.json(d, { status: r.status || 400 });
    }
    if (url.pathname === "/api/push/key" && req.method === "GET") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/push/key");
    }
    if (url.pathname === "/api/push/subscribe" && (req.method === "POST" || req.method === "DELETE")) {
      if (!logged) return Response.json({ error: "방장만 알림 기기를 등록할 수 있어요" }, { status: 403 });
      return roomFetch(env, "/push/subscribe", { method: req.method, body: await req.text() });
    }
    if (url.pathname === "/api/push/test" && req.method === "POST") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/push/test", { method: "POST", body: "{}" });
    }
    if (url.pathname === "/api/settings" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/settings", { method: "PUT", body: await req.text() });
    }
    if (url.pathname.startsWith("/img/")) return roomFetch(env, url.pathname);
    return new Response("not found", { status: 404 });
}
