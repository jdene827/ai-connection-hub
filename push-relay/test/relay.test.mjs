// AI허브 무료 푸시 중계 Worker — 단위 테스트 (Node 20+, 내장 node:test · WebCrypto)
// 실행: cd push-relay && node --test test/
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  RELAY_VERSION,
  NOTIFICATION_TITLE,
  NOTIFICATION_BODY,
  MAX_BODY_BYTES,
  MAX_TOKENS,
  buildFcmMessage,
  handleRequest,
  resetRelayCaches,
  signServiceAccountJwt,
  validateNotifyPayload,
  checkAppKey,
  appKeyState,
  RATE_LIMIT_MAX,
} from "../src/index.js";

const BASE = "https://aihub-push-relay.lastgoose7.workers.dev";
const OAUTH_URL = "https://oauth2.googleapis.com/token";
const TOKEN_A = "fTokenA:APA91bA-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TOKEN_B = "fTokenB:APA91bB-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

// ── 테스트용 서비스 계정 (WebCrypto RSA 키쌍을 그 자리에서 만든다) ───────────────────────
function toPem(der, label) {
  const b64 = Buffer.from(new Uint8Array(der))
    .toString("base64")
    .replace(/(.{64})/g, "$1\n")
    .trim();
  return "-----BEGIN " + label + "-----\n" + b64 + "\n-----END " + label + "-----";
}

const keyPair = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const pkcs8Pem = toPem(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey), "PRIVATE KEY");

function makeServiceAccountJson() {
  return JSON.stringify({
    type: "service_account",
    project_id: "ai-connection-hub-d8032",
    client_email: "push-relay@ai-connection-hub-d8032.iam.gserviceaccount.com",
    private_key: pkcs8Pem,
    token_uri: OAUTH_URL,
  });
}

function makeEnv(extra = {}) {
  return { FCM_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(), ...extra };
}

/** 가짜 fetch: OAuth 토큰 발급 + FCM messages:send 를 흉내 낸다. */
function makeFetch(options = {}) {
  const calls = [];
  const fn = async (input, init = {}) => {
    const url = String(input);
    const headers = new Headers(init.headers || {});
    let body = init.body;
    try {
      body = JSON.parse(init.body);
    } catch {
      /* form-urlencoded (OAuth) */
    }
    calls.push({ url, method: init.method || "GET", headers, body });
    if (url === OAUTH_URL) {
      if (options.oauthFail) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      return new Response(JSON.stringify({ access_token: "access-123", expires_in: 3600, token_type: "Bearer" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/messages:send")) {
      const token = body && body.message && body.message.token;
      if (options.unregistered && options.unregistered.includes(token)) {
        return new Response(
          JSON.stringify({
            error: { status: "NOT_FOUND", message: "Requested entity was not found.", details: [{ errorCode: "UNREGISTERED" }] },
          }),
          { status: 404 },
        );
      }
      if (options.mismatch && options.mismatch.includes(token)) {
        return new Response(
          JSON.stringify({ error: { status: "PERMISSION_DENIED", details: [{ errorCode: "SENDER_ID_MISMATCH" }] } }),
          { status: 403 },
        );
      }
      if (options.fcmFail) return new Response(JSON.stringify({ error: { status: "UNAVAILABLE" } }), { status: 503 });
      return new Response(JSON.stringify({ name: "projects/ai-connection-hub-d8032/messages/1" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  fn.calls = calls;
  fn.fcmCalls = () => calls.filter((c) => c.url.includes("/messages:send"));
  fn.oauthCalls = () => calls.filter((c) => c.url === OAUTH_URL);
  return fn;
}

function notifyRequest(payload, headers = {}) {
  return new Request(BASE + "/v1/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

beforeEach(() => {
  resetRelayCaches();
});

// ── /health ─────────────────────────────────────────────────────────────────────────
test("GET /health → 200 {ok:true, relay:1}", async () => {
  const res = await handleRequest(new Request(BASE + "/health"), {});
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/json/);
  assert.deepEqual(await res.json(), { ok: true, relay: RELAY_VERSION });
  assert.equal(RELAY_VERSION, 1);
});

test("POST /health → 405 + Allow: GET, HEAD", async () => {
  const res = await handleRequest(new Request(BASE + "/health", { method: "POST" }), {});
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET, HEAD");
});

test("모르는 경로 → 404", async () => {
  const res = await handleRequest(new Request(BASE + "/nope"), {});
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { ok: false, error: "not_found" });
});

// ── 메서드 · CORS ─────────────────────────────────────────────────────────────────────
test("GET /v1/notify → 405 + Allow: POST, OPTIONS", async () => {
  const res = await handleRequest(new Request(BASE + "/v1/notify", { method: "GET" }), {});
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "POST, OPTIONS");
});

test("OPTIONS /v1/notify → 204, Access-Control-Allow-Origin 없음(브라우저 교차 출처 차단)", async () => {
  const res = await handleRequest(new Request(BASE + "/v1/notify", { method: "OPTIONS" }), {});
  assert.equal(res.status, 204);
  assert.match(res.headers.get("access-control-allow-methods") || "", /POST/);
  assert.match(res.headers.get("access-control-allow-headers") || "", /X-Relay-Key/i);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("Content-Type 이 application/json 이 아니면 415", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(
    new Request(BASE + "/v1/notify", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ tokens: [TOKEN_A] }),
    }),
    makeEnv(),
    fetchMock,
  );
  assert.equal(res.status, 415);
  assert.equal(fetchMock.calls.length, 0);
});

// ── WebCrypto JWT ────────────────────────────────────────────────────────────────────
test("RS256 서비스 계정 JWT: 헤더·클레임·서명이 올바르다", async () => {
  const sa = {
    project_id: "ai-connection-hub-d8032",
    client_email: "push-relay@ai-connection-hub-d8032.iam.gserviceaccount.com",
    private_key: pkcs8Pem,
    token_uri: OAUTH_URL,
  };
  const now = 1_800_000_000;
  const jwt = await signServiceAccountJwt(sa, now);
  const parts = jwt.split(".");
  assert.equal(parts.length, 3);
  const dec = (p) => JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  const header = dec(parts[0]);
  const claims = dec(parts[1]);
  assert.deepEqual(header, { alg: "RS256", typ: "JWT" });
  assert.equal(claims.iss, sa.client_email);
  assert.equal(claims.scope, "https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(claims.aud, OAUTH_URL);
  assert.equal(claims.iat, now);
  assert.equal(claims.exp, now + 3600);
  const sigOk = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    keyPair.publicKey,
    Buffer.from(parts[2], "base64url"),
    new TextEncoder().encode(parts[0] + "." + parts[1]),
  );
  assert.equal(sigOk, true, "서명이 공개키로 검증돼야 한다");
});

// ── 정상 흐름 ─────────────────────────────────────────────────────────────────────────
test("POST /v1/notify 정상: 고정 문구 + data{type,room_hint} 만 FCM 으로 나간다", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A], room_hint: "abcd1234ef567890", count: 1 }), makeEnv(), fetchMock);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.equal(out.sent, 1);
  assert.equal(out.failed, 0);
  assert.equal(out.total, 1);

  assert.equal(fetchMock.oauthCalls().length, 1);
  const fcm = fetchMock.fcmCalls();
  assert.equal(fcm.length, 1);
  assert.equal(fcm[0].url, "https://fcm.googleapis.com/v1/projects/ai-connection-hub-d8032/messages:send");
  assert.equal(fcm[0].headers.get("authorization"), "Bearer access-123");

  const sent = fcm[0].body.message;
  assert.equal(sent.token, TOKEN_A);
  assert.deepEqual(sent.notification, { title: NOTIFICATION_TITLE, body: "새 메시지가 도착했어요" });
  assert.deepEqual(sent.data, { type: "new_message", room_hint: "abcd1234ef567890" });
  assert.equal(sent.android.priority, "high");
});

test("room_hint 가 없으면 data 에 room_hint 키가 없다", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), makeEnv(), fetchMock);
  assert.equal(res.status, 200);
  const sent = fetchMock.fcmCalls()[0].body.message;
  assert.deepEqual(sent.data, { type: "new_message" });
  assert.equal("room_hint" in sent.data, false);
});

test("액세스 토큰은 모듈 메모리에 캐시된다 — 요청 2번에 OAuth 1번", async () => {
  const fetchMock = makeFetch();
  const env = makeEnv();
  for (let i = 0; i < 2; i++) {
    const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), env, fetchMock);
    assert.equal(res.status, 200);
  }
  assert.equal(fetchMock.oauthCalls().length, 1);
  assert.equal(fetchMock.fcmCalls().length, 2);
});

// ── 개인정보 차단: 허용 키 외에는 즉시 거부 ─────────────────────────────────────────────
test("본문·작성자·첨부 URL 등 허용되지 않은 필드는 400 으로 거부하고 FCM 을 부르지 않는다", async () => {
  const forbidden = [
    { content: "비밀 대화 내용" },
    { body: "제목/본문 시도" },
    { title: "제목 시도" },
    { author: "작성자 이름" },
    { sender: "뮤즈" },
    { text: "텍스트" },
    { message: "메시지" },
    { attachment_url: "https://example.com/file.pdf" },
    { url: "https://example.com" },
    { room: "https://ai-room.lastgoose7.workers.dev" },
    { data: { type: "new_message" } },
  ];
  for (const extra of forbidden) {
    const fetchMock = makeFetch();
    const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A], ...extra }), makeEnv(), fetchMock);
    assert.equal(res.status, 400, JSON.stringify(extra));
    assert.deepEqual(await res.json(), { ok: false, error: "unexpected_fields" });
    assert.equal(fetchMock.calls.length, 0, "거부된 요청은 외부 호출 0건");
  }
});

test("FCM 본문에는 대화 내용·작성자·첨부 URL 이 전혀 들어가지 않는다", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A], room_hint: "0123456789abcdef" }), makeEnv(), fetchMock);
  assert.equal(res.status, 200);
  const raw = JSON.stringify(fetchMock.fcmCalls()[0].body);
  assert.equal(/content|author|attachment|http/i.test(raw.replace(/https:\/\/fcm\.googleapis\.com\/v1|\/messages:send/g, "")), false);
  assert.equal(raw.includes(NOTIFICATION_BODY), true);
  assert.equal(raw.includes("새 메시지가 도착했어요"), true);
});

// ── 토큰 검증 · 20개 제한 ─────────────────────────────────────────────────────────────
test("tokens 21개 → 400 too_many_tokens, 외부 호출 0건", async () => {
  const fetchMock = makeFetch();
  const tokens = Array.from({ length: MAX_TOKENS + 1 }, (_, i) => "fTok" + String(i).padStart(3, "0") + ":APA91b" + "x".repeat(30));
  const res = await handleRequest(notifyRequest({ tokens }), makeEnv(), fetchMock);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, error: "too_many_tokens" });
  assert.equal(fetchMock.calls.length, 0);
});

test("tokens 20개는 허용된다", async () => {
  const fetchMock = makeFetch();
  const tokens = Array.from({ length: MAX_TOKENS }, (_, i) => "fTok" + String(i).padStart(3, "0") + ":APA91b" + "x".repeat(30));
  const res = await handleRequest(notifyRequest({ tokens }), makeEnv(), fetchMock);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.sent, MAX_TOKENS);
  assert.equal(fetchMock.fcmCalls().length, MAX_TOKENS);
});

test("중복 토큰은 한 번만 보낸다", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A, TOKEN_A, " " + TOKEN_A + " "] }), makeEnv(), fetchMock);
  assert.equal(res.status, 200);
  assert.equal(fetchMock.fcmCalls().length, 1);
});

test("잘못된 tokens → 400 invalid_tokens", async () => {
  const fetchMock = makeFetch();
  const bads = [
    { tokens: [] },
    { tokens: "not-array" },
    { tokens: [123] },
    { tokens: ["short"] },
    { tokens: ["has space in token value"] },
    { tokens: ["a".repeat(513)] },
    {},
  ];
  for (const body of bads) {
    const res = await handleRequest(notifyRequest(body), makeEnv(), fetchMock);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal((await res.json()).error, "invalid_tokens");
  }
  assert.equal(fetchMock.calls.length, 0);
});

// ── room_hint · count ────────────────────────────────────────────────────────────────
test("room_hint 는 20자 이하 [A-Za-z0-9_-] 만 허용", async () => {
  const fetchMock = makeFetch();
  assert.equal(validateNotifyPayload(JSON.stringify({ tokens: [TOKEN_A], room_hint: "a".repeat(20) })).ok, true);
  for (const hint of ["a".repeat(21), "한글힌트", "has space", "bad/slash", 123, {}]) {
    const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A], room_hint: hint }), makeEnv(), fetchMock);
    assert.equal(res.status, 400, JSON.stringify(hint));
    assert.equal((await res.json()).error, "invalid_room_hint");
  }
  assert.equal(fetchMock.calls.length, 0);
});

test("count 는 1~100 정수만 허용(기본 1)", async () => {
  const fetchMock = makeFetch();
  for (const count of [0, -1, 1.5, "1", 101]) {
    const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A], count }), makeEnv(), fetchMock);
    assert.equal(res.status, 400, JSON.stringify(count));
    assert.equal((await res.json()).error, "invalid_count");
  }
  assert.equal(fetchMock.calls.length, 0);
  const okRes = await handleRequest(notifyRequest({ tokens: [TOKEN_A], count: 100 }), makeEnv(), fetchMock);
  assert.equal(okRes.status, 200);
});

// ── 4KB 바디 제한 ─────────────────────────────────────────────────────────────────────
test("바디가 4KB 를 넘으면 413 payload_too_large", async () => {
  const fetchMock = makeFetch();
  const big = JSON.stringify({ tokens: [TOKEN_A], room_hint: "a".repeat(MAX_BODY_BYTES) });
  assert.equal(new TextEncoder().encode(big).byteLength > MAX_BODY_BYTES, true);
  const res = await handleRequest(notifyRequest(big), makeEnv(), fetchMock);
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { ok: false, error: "payload_too_large" });
  assert.equal(fetchMock.calls.length, 0);
});

test("Content-Length 헤더가 4KB 를 넘으면 읽기 전에 413", async () => {
  const fetchMock = makeFetch();
  const req = notifyRequest({ tokens: [TOKEN_A] }, { "Content-Length": String(MAX_BODY_BYTES + 1) });
  const res = await handleRequest(req, makeEnv(), fetchMock);
  assert.equal(res.status, 413);
  assert.equal(fetchMock.calls.length, 0);
});

test("JSON 이 아니거나 객체가 아니면 400", async () => {
  const fetchMock = makeFetch();
  for (const [body, error] of [
    ["{not json", "invalid_json"],
    ["[1,2,3]", "invalid_body"],
    ["null", "invalid_body"],
    ['"str"', "invalid_body"],
  ]) {
    const res = await handleRequest(notifyRequest(body), makeEnv(), fetchMock);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, error);
  }
  assert.equal(fetchMock.calls.length, 0);
});

// ── 공유 키 (RELAY_APP_KEY / X-Relay-Key) ───────────────────────────────────────────
test("RELAY_APP_KEY 가 있으면 X-Relay-Key 헤더가 맞아야 통과", async () => {
  const fetchMock = makeFetch();
  const env = makeEnv({ RELAY_APP_KEY: "secret-relay-key-123" });
  const noKey = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), env, fetchMock);
  assert.equal(noKey.status, 401);
  assert.equal((await noKey.json()).error, "unauthorized");
  const wrong = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "X-Relay-Key": "wrong" }), env, fetchMock);
  assert.equal(wrong.status, 401);
  assert.equal(fetchMock.calls.length, 0);
  const right = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "X-Relay-Key": "secret-relay-key-123" }), env, fetchMock);
  assert.equal(right.status, 200);
  assert.equal(fetchMock.fcmCalls().length, 1);
});

test("checkAppKey: 키가 없으면 헤더 없이도 통과(선택 기능)", () => {
  const req = new Request(BASE + "/v1/notify", { method: "POST" });
  assert.equal(checkAppKey(req, {}), true);
  assert.equal(checkAppKey(req, { RELAY_APP_KEY: "" }), true);
});

// ── FCM 오류 처리 ────────────────────────────────────────────────────────────────────
test("FCM 서비스 계정이 없으면 503 fcm_not_configured, 외부 호출 0건", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), {}, fetchMock);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, error: "fcm_not_configured" });
  assert.equal(fetchMock.calls.length, 0);
});

test("OAuth 실패 → 502 fcm_auth_failed", async () => {
  const fetchMock = makeFetch({ oauthFail: true });
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), makeEnv(), fetchMock);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { ok: false, error: "fcm_auth_failed" });
  assert.equal(fetchMock.fcmCalls().length, 0);
});

test("죽은 토큰(UNREGISTERED)은 invalid_tokens 로 돌려준다", async () => {
  const fetchMock = makeFetch({ unregistered: [TOKEN_B] });
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A, TOKEN_B] }), makeEnv(), fetchMock);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.equal(out.sent, 1);
  assert.equal(out.failed, 1);
  assert.deepEqual(out.invalid_tokens, [TOKEN_B]);
});

test("다른 Firebase 프로젝트 토큰(403 SENDER_ID_MISMATCH)은 invalid 가 아니다", async () => {
  const fetchMock = makeFetch({ mismatch: [TOKEN_A] });
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), makeEnv(), fetchMock);
  assert.equal(res.status, 502);
  const out = await res.json();
  assert.equal(out.ok, false);
  assert.equal(out.sent, 0);
  assert.deepEqual(out.invalid_tokens, []);
});

test("FCM 이 모두 실패하면 502 ok:false", async () => {
  const fetchMock = makeFetch({ fcmFail: true });
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), makeEnv(), fetchMock);
  assert.equal(res.status, 502);
  const out = await res.json();
  assert.equal(out.ok, false);
  assert.equal(out.failed, 1);
});

// ── buildFcmMessage 단독 검사 ─────────────────────────────────────────────────────────
test("buildFcmMessage: 고정 문구, data 는 type·room_hint 만, 토큰 문자열 길이 제한", () => {
  const msg = buildFcmMessage(TOKEN_A, "0123456789abcdef");
  assert.equal(msg.message.notification.body, "새 메시지가 도착했어요");
  assert.equal(msg.message.notification.title, "AI허브");
  assert.deepEqual(Object.keys(msg.message.data).sort(), ["room_hint", "type"]);
  const longHint = buildFcmMessage(TOKEN_A, "z".repeat(40));
  assert.equal(longHint.message.data.room_hint.length, 20);
});

// ── 1.1.31 교차검토: 레이트 리밋·fail-closed 옵션 ──────────────────────────────────────
test("레이트 리밋: 같은 IP 에서 1분 30회를 넘으면 429 rate_limited + Retry-After, 다른 IP 는 영향 없음", async () => {
  const fetchMock = makeFetch();
  const env = makeEnv();
  for (let i = 0; i < RATE_LIMIT_MAX; i++) {
    const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "cf-connecting-ip": "203.0.113.7" }), env, fetchMock);
    assert.equal(res.status, 200, "request " + i);
  }
  const over = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "cf-connecting-ip": "203.0.113.7" }), env, fetchMock);
  assert.equal(over.status, 429);
  const body = await over.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, "rate_limited");
  assert.ok(body.retry_after >= 1 && body.retry_after <= 60);
  assert.ok(over.headers.get("retry-after"));
  const other = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "cf-connecting-ip": "203.0.113.8" }), env, fetchMock);
  assert.equal(other.status, 200);
});

test("appKeyState: 키 미설정은 open(운영 호환), RELAY_REQUIRE_AUTH=1 · 키 없음은 not_configured", () => {
  const req = new Request(BASE + "/v1/notify", { method: "POST" });
  assert.equal(appKeyState(req, {}), "open");
  assert.equal(appKeyState(req, { RELAY_REQUIRE_AUTH: "1" }), "not_configured");
  assert.equal(appKeyState(req, { RELAY_REQUIRE_AUTH: "true" }), "not_configured");
  assert.equal(appKeyState(req, { RELAY_APP_KEY: "k" }), "unauthorized");
  assert.equal(appKeyState(new Request(BASE + "/v1/notify", { method: "POST", headers: { "X-Relay-Key": "k" } }), { RELAY_APP_KEY: "k" }), "ok");
});

test("RELAY_REQUIRE_AUTH=1 · RELAY_APP_KEY 미설정 → 503 relay_auth_not_configured (fail closed), 외부 호출 0건", async () => {
  const fetchMock = makeFetch();
  const res = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }), makeEnv({ RELAY_REQUIRE_AUTH: "1" }), fetchMock);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, error: "relay_auth_not_configured" });
  assert.equal(fetchMock.calls.length, 0);
});

test("키 미설정 기본 모드(운영 호환)는 열린 대신 경고 로그를 한 번만 남긴다", async () => {
  const fetchMock = makeFetch();
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...a) => warnings.push(a.join(" "));
  try {
    const res1 = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "cf-connecting-ip": "198.51.100.9" }), makeEnv(), fetchMock);
    const res2 = await handleRequest(notifyRequest({ tokens: [TOKEN_A] }, { "cf-connecting-ip": "198.51.100.9" }), makeEnv(), fetchMock);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
  } finally {
    console.warn = origWarn;
  }
  assert.equal(warnings.filter((w) => w.includes("RELAY_APP_KEY")).length, 1);
});
