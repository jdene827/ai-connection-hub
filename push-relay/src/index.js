/**
 * AI허브 - AI Hub — 무료 푸시 중계 Worker (aihub-push-relay)
 *
 * 방 서버(worker.js)가 새 메시지를 저장할 때 "새 메시지가 도착했다"는 **신호만** 받아
 * Firebase Cloud Messaging(FCM HTTP v1)으로 앱 기기에 알림을 보낸다.
 *
 * 설계 원칙
 *  - 무상태(stateless): Durable Object · KV · D1 을 전혀 쓰지 않는다. (Cloudflare 무료 한도에서
 *    방 저장소(DO) 사용량을 1%도 쓰지 않는다.) 요청 1건 = OAuth 토큰(캐시되면 0건) + 토큰 수만큼 FCM 호출.
 *  - 개인정보 0%: 요청에서 받는 값은 tokens · room_hint · count 뿐이다. 대화 본문·작성자 이름·
 *    첨부 URL 같은 필드가 하나라도 있으면 400 으로 **거부**한다(무시하고 버리지 않고 아예 통과시키지 않는다).
 *    FCM 알림 문구도 고정("새 메시지가 도착했어요"), data 도 { type: "new_message", room_hint } 뿐이다.
 *  - 남용 방어: 요청당 토큰 최대 20개 · 바디 최대 4KB · POST 만 허용 · 브라우저 교차 출처(CORS) 차단 ·
 *    선택적 공유 키(RELAY_APP_KEY → X-Relay-Key 헤더).
 *  - FCM 인증: Cloudflare Secret `FCM_SERVICE_ACCOUNT_JSON`(서비스 계정 키 JSON)으로 WebCrypto RS256 JWT 를
 *    서명해 OAuth2 액세스 토큰을 받고, 서명 키·액세스 토큰은 **모듈 메모리**에만 캐시한다.
 *
 * 엔드포인트
 *  - GET  /health      → 200 {"ok":true,"relay":1}
 *  - POST /v1/notify   → { "tokens": ["..."], "room_hint": "선택(<=20자)", "count": 1 }
 *                        → 200 { ok, relay, sent, failed, total, invalid_tokens }
 *  - OPTIONS /v1/notify → 204 (Access-Control-Allow-Origin 을 주지 않아 브라우저 교차 출처 호출을 막는다)
 */

export const RELAY_VERSION = 1;
export const MAX_BODY_BYTES = 4096;
export const MAX_TOKENS = 20;
export const MAX_TOKEN_LEN = 512;
export const ROOM_HINT_MAX = 20;
export const NOTIFICATION_TITLE = "AI허브";
export const NOTIFICATION_BODY = "새 메시지가 도착했어요";
export const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
export const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
export const DEFAULT_FCM_ENDPOINT = "https://fcm.googleapis.com/v1";

// ── [1.1.31 · 교차검토] 남용 방어 ─────────────────────────────────────────────────
// 무상태 Worker 라 저장소 없이, Worker 인스턴스 메모리에서 IP 별 1분 30회로 제한한다(느끼는 한도).
// RELAY_APP_KEY 가 비어 있으면(운영 초기) 열린 모드로 두되 (1) 요청 횟수 제한 · 2) 경고 로그를 남긴다.
// RELAY_APP_KEY 미설정을 503 으로 막으려면 RELAY_REQUIRE_AUTH=1 을 함께 설정한다(초석).
export const RATE_LIMIT_WINDOW_MS = 60000;
export const RATE_LIMIT_MAX = 30;
const rateHits = new Map();
let warnedOpenMode = false;

/** 요청 바디에서 허용하는 키는 이 세 개뿐이다. 그 밖의 키(본문·작성자·첨부 URL 등)는 400 으로 거부한다. */
export const ALLOWED_KEYS = Object.freeze(["tokens", "room_hint", "count"]);

const TOKEN_RE = /^[A-Za-z0-9:._-]+$/;
const ROOM_HINT_RE = /^[A-Za-z0-9_-]*$/;
const MAX_COUNT = 100;

// ── 모듈 메모리 캐시 (DO·KV 아님 — Worker 인스턴스가 살아 있는 동안만 유지) ──────────────
let cachedSigner = null; // { key: CryptoKey, projectId, clientEmail, pem }
let cachedAccessToken = null; // { cacheKey, token, exp }

/** 테스트에서 모듈 메모리 캐시를 비운다. (운영 코드에서는 쓰지 않는다) */
export function resetRelayCaches() {
  cachedSigner = null;
  cachedAccessToken = null;
  rateHits.clear();
  warnedOpenMode = false;
}

export function parseServiceAccount(env) {
  const raw = env && typeof env.FCM_SERVICE_ACCOUNT_JSON === "string" ? env.FCM_SERVICE_ACCOUNT_JSON.trim() : "";
  if (!raw) return null;
  let sa;
  try {
    sa = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!sa || typeof sa !== "object" || Array.isArray(sa)) return null;
  const projectId = String(sa.project_id || "").trim();
  const clientEmail = String(sa.client_email || "").trim();
  const privateKey = String(sa.private_key || "").trim();
  if (!projectId || !clientEmail || !privateKey) return null;
  const tokenUri = String(sa.token_uri || DEFAULT_TOKEN_URI).trim() || DEFAULT_TOKEN_URI;
  return { project_id: projectId, client_email: clientEmail, private_key: privateKey, token_uri: tokenUri };
}

// ── WebCrypto helpers ────────────────────────────────────────────────────────────────
export function b64urlEncode(bytes) {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlEncodeText(text) {
  return b64urlEncode(new TextEncoder().encode(String(text)));
}

export function pemToDer(pem) {
  const b64 = String(pem || "")
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function signerFor(sa) {
  if (
    cachedSigner &&
    cachedSigner.projectId === sa.project_id &&
    cachedSigner.clientEmail === sa.client_email &&
    cachedSigner.pem === sa.private_key
  ) {
    return cachedSigner;
  }
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  cachedSigner = { key, projectId: sa.project_id, clientEmail: sa.client_email, pem: sa.private_key };
  return cachedSigner;
}

/**
 * 서비스 계정 키로 Google OAuth2 용 RS256 JWT 를 만든다.
 * claim: iss(client_email) · scope(firebase.messaging) · aud(token_uri) · iat · exp(+1시간)
 */
export async function signServiceAccountJwt(sa, nowSec) {
  const iat = Number.isFinite(nowSec) ? Math.floor(nowSec) : Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: sa.client_email,
    scope: FCM_SCOPE,
    aud: /^https:\/\//.test(sa.token_uri || "") ? sa.token_uri : DEFAULT_TOKEN_URI,
    iat,
    exp: iat + 3600,
  };
  const unsigned = b64urlEncodeText(JSON.stringify(header)) + "." + b64urlEncodeText(JSON.stringify(claims));
  const { key } = await signerFor(sa);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  return unsigned + "." + b64urlEncode(sig);
}

/** OAuth2 액세스 토큰을 받는다. 모듈 메모리에 만료 60초 전까지 캐시한다. */
export async function getAccessToken(env, fetchImpl = fetch, parsedSa) {
  const sa = parsedSa || parseServiceAccount(env);
  if (!sa) throw new Error("fcm_not_configured");
  const now = Math.floor(Date.now() / 1000);
  const cacheKey =
    sa.project_id + "|" + sa.client_email + "|" + sa.private_key.length + "|" + sa.private_key.slice(-48);
  if (cachedAccessToken && cachedAccessToken.cacheKey === cacheKey && cachedAccessToken.exp > now + 60) {
    return { token: cachedAccessToken.token, sa };
  }
  const jwt = await signServiceAccountJwt(sa, now);
  const tokenUri = /^https:\/\//.test(sa.token_uri || "") ? sa.token_uri : DEFAULT_TOKEN_URI;
  const res = await fetchImpl(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:
      "grant_type=" +
      encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") +
      "&assertion=" +
      encodeURIComponent(jwt),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data || !data.access_token) throw new Error("oauth_" + res.status);
  const expiresIn = Number(data.expires_in) || 3600;
  cachedAccessToken = { cacheKey, token: String(data.access_token), exp: now + expiresIn };
  return { token: cachedAccessToken.token, sa };
}

// ── 요청 검증 ────────────────────────────────────────────────────────────────────────
/**
 * POST /v1/notify 본문을 검증한다.
 * 허용 키: tokens · room_hint · count. 그 밖의 키가 있으면 즉시 거부(unexpected_fields).
 */
export function validateNotifyPayload(text) {
  const raw = String(text ?? "");
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes > MAX_BODY_BYTES) return { ok: false, status: 413, error: "payload_too_large" };
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "invalid_body" };
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_KEYS.includes(key)) return { ok: false, status: 400, error: "unexpected_fields" };
  }
  if (!Array.isArray(body.tokens)) return { ok: false, status: 400, error: "invalid_tokens" };
  if (body.tokens.length > MAX_TOKENS) return { ok: false, status: 400, error: "too_many_tokens" };

  const seen = new Set();
  const tokens = [];
  for (const t of body.tokens) {
    if (typeof t !== "string") return { ok: false, status: 400, error: "invalid_tokens" };
    const v = t.trim();
    if (v.length < 10 || v.length > MAX_TOKEN_LEN || !TOKEN_RE.test(v)) {
      return { ok: false, status: 400, error: "invalid_tokens" };
    }
    if (!seen.has(v)) {
      seen.add(v);
      tokens.push(v);
    }
  }
  if (!tokens.length) return { ok: false, status: 400, error: "invalid_tokens" };

  let roomHint = "";
  if (body.room_hint !== undefined && body.room_hint !== null) {
    if (typeof body.room_hint !== "string") return { ok: false, status: 400, error: "invalid_room_hint" };
    roomHint = body.room_hint.trim();
    if (roomHint.length > ROOM_HINT_MAX || !ROOM_HINT_RE.test(roomHint)) {
      return { ok: false, status: 400, error: "invalid_room_hint" };
    }
  }

  let count = 1;
  if (body.count !== undefined && body.count !== null) {
    if (typeof body.count !== "number" || !Number.isInteger(body.count) || body.count < 1 || body.count > MAX_COUNT) {
      return { ok: false, status: 400, error: "invalid_count" };
    }
    count = body.count;
  }
  return { ok: true, tokens, room_hint: roomHint, count };
}

/** FCM HTTP v1 messages:send 본문. 알림 문구는 고정, data 는 type 과 room_hint 뿐이다. */
export function buildFcmMessage(token, roomHint = "") {
  const hint = typeof roomHint === "string" ? roomHint.trim().slice(0, ROOM_HINT_MAX) : "";
  const data = { type: "new_message" };
  if (hint) data.room_hint = hint;
  return {
    message: {
      token,
      notification: { title: NOTIFICATION_TITLE, body: NOTIFICATION_BODY },
      data,
      android: {
        priority: "high",
        notification: {
          sound: "default",
          tag: "aihub-new-message" + (hint ? "-" + hint : ""),
        },
      },
    },
  };
}

/** 토큰 1개에 FCM 메시지를 보낸다. 토큰이 죽었으면 invalid=true. 던지지 않는다. */
export async function sendToFcm({
  sa,
  accessToken,
  token,
  roomHint = "",
  fetchImpl = fetch,
  fcmEndpoint = DEFAULT_FCM_ENDPOINT,
}) {
  const endpoint = String(fcmEndpoint || DEFAULT_FCM_ENDPOINT).replace(/\/+$/, "");
  const url = endpoint + "/projects/" + encodeURIComponent(sa.project_id) + "/messages:send";
  let res;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + accessToken },
      body: JSON.stringify(buildFcmMessage(token, roomHint)),
    });
  } catch {
    return { ok: false, status: 0, invalid: false };
  }
  if (res.ok) return { ok: true };
  const text = await res.text().catch(() => "");
  const invalid =
    res.status === 404 ||
    /UNREGISTERED/.test(text) ||
    (/INVALID_ARGUMENT/.test(text) && /registration token/i.test(text));
  return { ok: false, status: res.status, invalid };
}

// ── 공유 키 · 응답 helpers ────────────────────────────────────────────────────────────
function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** env.RELAY_APP_KEY 가 있으면 X-Relay-Key 헤더가 같아야 통과. 없으면 열려 있다(선택 기능). */
export function checkAppKey(request, env) {
  const st = appKeyState(request, env);
  return st === "ok" || st === "open";
}

function relayAppKey(env) {
  return env && typeof env.RELAY_APP_KEY === "string" ? env.RELAY_APP_KEY.trim() : "";
}

function requireRelayAuth(env) {
  const v = env && env.RELAY_REQUIRE_AUTH !== undefined && env.RELAY_REQUIRE_AUTH !== null
    ? String(env.RELAY_REQUIRE_AUTH).trim().toLowerCase() : "";
  return v === "1" || v === "true" || v === "on" || v === "yes";
}

/**
 * 공유 키 상태: "ok" | "unauthorized" | "open"(키 품선택) | "not_configured"(RELAY_REQUIRE_AUTH=1 인데 키 없음).
 * 운영 중인 중계 Worker 는 RELAY_APP_KEY 없이 먼저 배포됐기 때문에 "open" 은 계속 허용하되,
 * 요청 횟수 제한과 경고 로그로 오남용을 줄인다.
 */
export function appKeyState(request, env) {
  const expected = relayAppKey(env);
  if (!expected) return requireRelayAuth(env) ? "not_configured" : "open";
  const got = String(request.headers.get("x-relay-key") || "").trim();
  if (!got) return "unauthorized";
  return timingSafeEqual(got, expected) ? "ok" : "unauthorized";
}

function clientIpOf(request) {
  const direct = request.headers.get("cf-connecting-ip") || "";
  const fwd = request.headers.get("x-forwarded-for") || "";
  const ip = String(direct || fwd.split(",")[0] || "unknown").trim();
  return ip.slice(0, 64) || "unknown";
}

/** IP 별 1분 슬라이딩 창. { allowed:true } 또는 { allowed:false, retry_after } 반환. */
export function checkRateLimit(request, now = Date.now()) {
  const key = clientIpOf(request);
  const hits = (rateHits.get(key) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_MAX) {
    rateHits.set(key, hits);
    const retry = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - hits[0])) / 1000));
    return { allowed: false, retry_after: retry };
  }
  hits.push(now);
  rateHits.set(key, hits);
  // 인스턴스 메모리 무한 증가 방지: 오래된 항목을 정리한다.
  if (rateHits.size > 5000) {
    for (const [k, v] of rateHits) {
      const fresh = v.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (!fresh.length) rateHits.delete(k); else rateHits.set(k, fresh);
    }
  }
  return { allowed: true };
}

function warnOpenModeOnce(request) {
  if (warnedOpenMode) return;
  warnedOpenMode = true;
  try {
    console.warn(
      "[aihub-push-relay] RELAY_APP_KEY is not set — /v1/notify is running in OPEN (unauthenticated) mode. " +
        "Set the RELAY_APP_KEY secret on this Worker and the same value as PUSH_RELAY_KEY on the room server, " +
        "or set RELAY_REQUIRE_AUTH=1 to fail closed (503) until then. ip=" + clientIpOf(request),
    );
  } catch {
    /* logging must never break delivery */
  }
}

function jsonResponse(status, body, headers) {
  const h = new Headers(headers || {});
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

function methodNotAllowed(allow) {
  return jsonResponse(405, { ok: false, error: "method_not_allowed" }, { Allow: allow });
}

/**
 * CORS 사전 요청 응답. Access-Control-Allow-Origin 을 **일부러 넣지 않는다** —
 * 이 Worker 는 방 서버(서버→서버)가 부르는 API 라 브라우저에서 교차 출처로 부를 수 없어야 한다.
 */
function preflightResponse() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Relay-Key",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    },
  });
}

// ── 요청 처리 ────────────────────────────────────────────────────────────────────────
export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return jsonResponse(400, { ok: false, error: "bad_request" });
  }

  if (url.pathname === "/health") {
    if (request.method === "GET" || request.method === "HEAD") {
      return jsonResponse(200, { ok: true, relay: RELAY_VERSION });
    }
    return methodNotAllowed("GET, HEAD");
  }

  if (url.pathname === "/v1/notify") {
    if (request.method === "OPTIONS") return preflightResponse();
    if (request.method !== "POST") return methodNotAllowed("POST, OPTIONS");

    // [1.1.31] 공유 키 검사 전에 IP 별 요청 횟수 제한을 둔다(키 대입·FCM 비용 남용 방지).
    const rl = checkRateLimit(request);
    if (!rl.allowed) {
      return jsonResponse(429, { ok: false, error: "rate_limited", retry_after: rl.retry_after }, {
        "Retry-After": String(rl.retry_after),
      });
    }
    const keyState = appKeyState(request, env);
    if (keyState === "not_configured") {
      console.error("[aihub-push-relay] RELAY_REQUIRE_AUTH is on but RELAY_APP_KEY is missing — refusing /v1/notify (503).");
      return jsonResponse(503, { ok: false, error: "relay_auth_not_configured" });
    }
    if (keyState === "unauthorized") return jsonResponse(401, { ok: false, error: "unauthorized" });
    if (keyState === "open") warnOpenModeOnce(request);

    const ct = String(request.headers.get("content-type") || "").toLowerCase();
    if (ct && !ct.startsWith("application/json")) {
      return jsonResponse(415, { ok: false, error: "unsupported_media_type" });
    }
    const declared = Number(request.headers.get("content-length") || "0");
    if (declared > MAX_BODY_BYTES) return jsonResponse(413, { ok: false, error: "payload_too_large" });

    let text = "";
    try {
      text = await request.text();
    } catch {
      return jsonResponse(400, { ok: false, error: "invalid_body" });
    }
    const parsed = validateNotifyPayload(text);
    if (!parsed.ok) return jsonResponse(parsed.status, { ok: false, error: parsed.error });

    const sa = parseServiceAccount(env);
    if (!sa) return jsonResponse(503, { ok: false, error: "fcm_not_configured" });

    let access;
    try {
      access = await getAccessToken(env, fetchImpl, sa);
    } catch {
      return jsonResponse(502, { ok: false, error: "fcm_auth_failed" });
    }

    const results = await Promise.all(
      parsed.tokens.map(async (token) => {
        const r = await sendToFcm({
          sa,
          accessToken: access.token,
          token,
          roomHint: parsed.room_hint,
          fetchImpl,
        });
        return { token, ...r };
      }),
    );
    const sent = results.filter((r) => r.ok).length;
    const failed = results.length - sent;
    const invalid = results.filter((r) => !r.ok && r.invalid).map((r) => r.token);
    return jsonResponse(sent > 0 ? 200 : 502, {
      ok: sent > 0,
      relay: RELAY_VERSION,
      sent,
      failed,
      total: results.length,
      invalid_tokens: invalid,
    });
  }

  return jsonResponse(404, { ok: false, error: "not_found" });
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, fetch);
  },
};
