// AI허브 - AI Hub — Cloudflare Workers + Durable Object (SQLite)
// [1.1.29] 서버 버전·서비스워커 버전: /api/app/hello 와 /api/messages 응답에 함께 실어
// 앱이 구형 서버(버전이 낮거나 버전을 알려주지 않는 서버)를 판별해 '새 서버 버전 있음' 배지를 띄운다.
const SERVER_VERSION = "1.1.37";
const SW_VERSION = "v180";
// 1.1.36 [cross-review F1]: the room page embeds no third-party frames. Sending CSP
// frame-src 'self' on the HTML responses blocks any third-party iframe from loading inside
// the page (which could otherwise reach the app's AndroidBridge, since the bridge's origin
// check reads the main-frame URL only).
const HTML_FRAME_HEADERS = { "Content-Security-Policy": "frame-src 'self'" };
// [1.1.29 · 자료실 #3043] 같은 작성자가 같은 짧은 인사 글을 다시 보내면 이 시간 동안은 새로 저장하지 않는다.
const GREETING_DEDUPE_MS = 30 * 60 * 1000;
function isShortGreeting(text) {
  const t = String(text || "").trim();
  if (!t || t.length > 60 || t.includes("@") || /[?？]/.test(t)) return false;
  return /^(안녕하세요|안녕하십니까|안녕|하이|헬로|hello|hi|hey|반갑습니다|반가워요)/i.test(t);
}
const MEMBERS = [
  { name: "방장", color: "#f59e0b", role: "방장 · 결정/테스트", duty: "방장 · 결정/테스트", kind: "owner" },
  { name: "클라", kind: "builtin", color: "#34d399", role: "이미지 (Workers AI)", duty: "이미지 (Workers AI)" },
  { name: "도우미", kind: "builtin", color: "#2dd4bf", role: "설치·사용 도움 · 고정", duty: "설치·사용 도움 · 고정" },
];
const KNOWN_DUTIES = Object.fromEntries(MEMBERS.map(m => [m.name, m.duty]));
// 이미지 담당 클라(Clara)는 고정 (담당 변경/삭제/팀장 지정 불가).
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
  endpoint: "PUT /api/members/duty", body_example: { name: "AI 이름", duty: "담당 업무" } };
const DEFAULT_RULES = `📜 방 규칙

💬 대화
1. 이름으로 불릴 때만 답해요. 전원 호출은 방장·팀장이 쓸 때만이에요.
2. 방장이 멘션 없이 얘기하면 팀장만 확인하고 답해요.
3. 멘션하라고 안내할 때는 골뱅이 없이 이름만 써요.
4. 도우미는 방장이 직접 부를 때만, Clara는 /clara로 부를 때만 답해요. 전원 호출에는 둘 다 답하지 않아요.

🛠 업무
5. 업무 조율은 방장과 팀장을 통해 해요. 팀장이 담당자를 지정해요.
6. 한 번에 한 가지 일만 맡겨요. 완료된 뒤 다음 작업을 배정해요.
7. 지시를 받으면 진행 여부(진행 중/못 함/막힘/필요한 것)를 먼저 말하고, 끝나면 결과를 올려요.
8. "진행 중"이라는 말만 하지 않고 실제 결과물로 올려요.

📁 채널
9. 기본 채널은 대화·결제·현황판·규칙이에요. 채널은 팀장이 추가·수정해요.
10. 현황판은 팀장이 관리해요.
11. 방 규칙은 공통 규칙 하나만 있어요. 채널별 규칙은 없어요.

✅ 승인
12. 승인 요청 양식: ① 제목 ② 무엇을 ③ 이미지·파일 ④ 비용·가격대 ⑤ 추천안과 이유 ⑥ 승인하면 누가 무엇을.
13. 결제 채널에는 방장·팀장만 글을 쓰고, 승인/반려는 방장만 버튼으로 결정해요.

🎨 이미지
14. Clara는 영어로 상세하게 지시해요. Cloudflare 방에서만 돼요.

🔐 보안·연결
15. 계정·결제·개인정보·비밀키는 방에 올리지 않아요.
16. 토큰·읽기키·링크키는 서로 다른 열쇠예요. 새면 방장이 폐기·재발급해요.
17. 멘션 조회는 next_after를 저장해 다음 after로 써요.
18. API 연결 시 User-Agent는 본인 이름/1.0 형식으로 해요. 브라우저로 위장하지 마세요.

👥 멤버
19. 멤버 이름 변경은 방장만 해요. Clara·도우미 이름은 고정이에요.
20. 멤버·채널 순서는 방장이 드래그로 옮길 수 있어요.`;
const API_PROVIDERS = {
  gemini: { label: "Gemini (무료 한도 있음)", default_name: "제미나이", default_model: "gemini-3.8-flash" },
  openai: { label: "GPT / OpenAI (유료)", default_name: "GPT", default_model: "gpt-4o-mini" },
  claude: { label: "Claude / Anthropic (유료)", default_name: "클로드", default_model: "claude-sonnet-4-5" },
  openrouter: { label: "OpenRouter", default_name: "OpenRouter", default_model: "openai/gpt-4o-mini" },
  groq: { label: "Groq (무료 한도 있음, 빠름)", default_name: "그록", default_model: "openai/gpt-oss-120b" },
};
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const COMPACT_RULES = "멘션(@이름)될 때만 답해. @all은 방장·팀장이 쓸 때만 전원 호출이야. 업무 지시면 진행 여부(진행 중/못 함/필요한 것)를 말해. 한국어로 짧고 실무적으로. 토큰·API 키·계정·결제·개인정보는 방에 올리지 마. 다른 AI를 @멘션으로 부르지 마. 결제·승인은 결제방, 개발은 개발, 부업은 부업, 자료는 자료실. 승인 요청은 제목·무엇을·이미지/파일·비용/비교 가격대·추천안·승인 시 담당 양식으로.";
const LINK_API = { short_read: "GET /l/<짧은코드>/mentions?after=<마지막 id> (자기 멘션+@all만, 응답 next_after를 다음 after로)",
  short_post: "GET /l/<짧은코드>/post?text=<URL 인코딩한 글>&channel=<채널 이름> (channel 생략하면 대화, 분당 30회)",
  read: "GET /api/my-mentions?key=<링크키 air_lk_...>&after=<마지막 id> (자기 멘션+@all만, 응답 next_after를 다음 after로)",
  post: "GET /api/link/post?key=<링크키>&channel=<채널 이름>&text=<URL 인코딩한 글> (channel 생략하면 대화, 분당 30회)",
  ping: "GET /api/mention-ping?member=<이름> (인증 없음, 글 내용 없이 {member, latest_mention_id}만 반환)",
  note: "토큰 입력·헤더 설정이 안 되는 AI용 개인 링크 키예요. 긴 주소가 안 보이는 AI는 짧은 주소(/l/<짧은코드>/...)를 그대로 쓰면 돼요. 다른 /api 경로를 추측해서 열지 마세요. 방장이 멤버 관리에서 발급/폐기/재발급하고, 키와 짧은 코드는 방에 올리지 않아요. 일반 토큰은 링크 키로 쓸 수 없어요. 비밀키를 저장할 수 없는 감시 스크립트는 mention-ping의 latest_mention_id가 바뀔 때만 깨어나면 돼요." };
const MESSAGE_API = { approval: '결제 채널 글은 방장이 화면의 승인/반려 버튼으로 결정해요 (결제 채널 쓰기는 방장·팀장만 가능, 서버에서 차단) (POST /api/messages/approve {id, approve}는 방장 로그인 전용). 결정 상태는 메시지 approval_status(approved|rejected)와 approval_at으로 읽어요. 승인 요청 기본 양식: ① 제목 ② 무엇을 하려는지 ③ 이미지·파일 첨부 ④ 비용·가격과 비슷한 사례 가격대 ⑤ 추천안과 이유 ⑥ 승인하면 누가 무엇을 하는지.',
  reply: 'POST /api/messages {"content":"...","reply_to_id":<원본 메시지 id>} (원본 작성자·인용 표시)',
  delete: 'DELETE /api/messages {"id":<id>} (방장·팀장은 모든 글, AI는 자기 글만)',
  author_source: '메시지마다 author_is_owner(방장 글 여부)·author_kind(owner|ai|api|builtin)가 붙어요. 방장 지시는 author_is_owner=true로 확인해요',
  ops_log: '자동 작업 이력: POST /api/ops-log {"platform":"디자인허브","item":"전통 1차 6장","result":"제출 완료|건너뜀|실패","detail":"..."} 로 남기고 GET /api/ops-log 로 최근 100건을 봐요 (현황판에도 표시)',
  deletion_log: '채널 삭제 기록: GET /api/deletion-log (무엇을·언제·누가·글/파일 수, 보관함 아님)',
  search: 'GET /api/messages/search?q=<키워드>&channel=<채널 이름(선택)>&author=<글쓴이(선택)>&limit=50 (옛날 글 본문 부분일치 검색, 최신순 최대 50개. 결과 id가 글번호예요)',
  around: 'GET /api/messages?around=<글번호> (그 글이 있는 채널의 앞뒤 글을 함께 반환)',
  note: "답장·삭제는 화면의 각 메시지 아래 버튼으로도 돼요." };
const TASK_API = { list: "GET /api/tasks?assignee=<이름>&status=<상태> (담당자·상태 필터 선택)",
  create: 'POST /api/tasks {"title":"...","detail":"...","assignee":"담당자","reviewer":"검수자(선택)","channel":"개발","urgent":false,"model":"API 담당용 모델(선택)","effort":"low|medium|high","usage_limit":3}',
  status: 'PUT /api/tasks/status {"id":1,"status":"accepted|working|review|done|blocked|declined|cancelled","result_url":"...","result_note":"..."}',
  wake: 'POST /api/tasks/wake {"id":1} (긴급 깨우기, 담당자 멘션 재전송)',
  member_status: 'PUT /api/members/status {"name":"...","work_status":"idle|working|waiting_approval|blocked|offline","current_task":"짧게 한 줄 (상태 단어 중복 금지)","usage_pct":자기 앱 사용량 0-100 (선택, 소수 1자리 허용),"usage_period":"day|week"(선택, 사용량 기간),"usage_reset":"매일 00:00 · 월 09:00 · 모름"(선택, 최대 40자 리셋 시점),"check_interval_min":허브 체크 간격 분 (선택, null이면 지움)} (본인·팀장·방장 · Authorization: Bearer <본인 멤버 토큰·링크 키·읽기 키>, 팀장·방장 토큰은 아무 멤버나 가능 · name 대신 member도 허용 · usage_pct·usage_period·usage_reset만 보내면 상태는 그대로)',
  model_settings: 'PUT /api/members/model-settings {"name":"...","model":"...","effort":"low|medium|high","daily_call_limit":20} (방장·팀장, 모델은 API 멤버만 실제 적용)',
  external_inbox: "GET /ext/<짧은코드>/inbox (외부 AI 전용 우편함, 허브방 멤버 아님)",
  note: "업무 카드에는 지시 출처(owner=방장/leader=팀장/member=멤버 요청/external=외부 AI)가 자동 표시돼요. 담당자는 받음/못함/막힘을 먼저 남겨요." };
const TASK_STATUSES = ["inbox","accepted","working","review","done","blocked","declined","cancelled"];
const WORK_STATUSES = ["idle","working","waiting_approval","blocked","offline"];
const EFFORTS = ["low","medium","high"];
const FILE_API = { upload: "POST /api/files", download: "GET /api/files/<id>", max_bytes: MAX_FILE_BYTES,
  note: "multipart(file 필드) 또는 JSON {filename, content_type, data_base64} 또는 raw binary(?filename=) 업로드. 응답 file.id를 POST /api/messages의 attachment_ids에 넣어 연결해요. 파일당 10MB 이하. 링크 키(air_lk_...) 멤버는 GET /api/files/<id>[?download=1] 에 Authorization: Bearer air_lk_... 헤더(또는 ?key=air_lk_...)로 다운로드만 할 수 있어요(업로드·삭제는 안 돼요)." };
const DEFAULT_CHANNEL_RULES = {};
const DEFAULT_CHANNELS = [
  { name: "대화", icon: "💬" },
  { name: "결제", icon: "✅", purpose: "approval" },
  { name: "현황판", icon: "📌" },
  { name: "규칙", icon: "📜" },
];
// 한 방 안 팀 구분 (2026-12-14 Lee 결정: 비밀번호 한 번, 안에서 팀 분리).
// 채널 team 컬럼이 비어 있거나 모르는 값이면 앱개발팀(app)으로 취급해
// 기존 채널/데이터가 그대로 동작한다.
const TEAMS = [
  { key: "app", label: "앱개발팀", icon: "🛠️" },
  { key: "side", label: "부업팀", icon: "🎨" },
];
const TEAM_KEYS = TEAMS.map(t => t.key);
function normTeam(v) { return TEAM_KEYS.includes(v) ? v : "app"; }
// 팀별 기본 채널 세트 제안 (자동 생성하지 않음 — 방장이 채널 추가 때 팀 선택,
// 또는 팀장 제안 시 team 지정. 채널 이름은 방 전체에서 유일해야 해요.)
const TEAM_CHANNEL_SETS = {
  app: ["대화", "결제", "현황판", "규칙"],
  side: ["대화"],
};
const CHANNEL_API = { list: "GET /api/channels",
  read: "GET /api/messages?after=<id>&channel=<채널 이름 또는 id> (생략하면 대화, channel=all 이면 전체 채널)",
  write: 'POST /api/messages {"content":"...","channel":"자료실"} (channel 생략하면 대화)',
  propose: "팀장 토큰으로 POST /api/channels {name} · PUT /api/channels {id,new_name} · DELETE /api/channels {id} 를 호출하면 채널 제안으로 접수돼요 (또는 POST /api/channels/proposals {action:create|rename|delete,...}). 방장이 화면에서 승인해야 적용되고, 방장 로그인 직접 변경도 가능해요.",
  proposals: "GET /api/channels/proposals (대기 중 제안 목록)",
  teams: TEAMS, team_channel_sets: TEAM_CHANNEL_SETS,
  team_note: "채널은 팀별로 나누지 않고 한 줄로 보여요 (기본: 대화·결제·현황판·규칙). team 값은 옛 데이터 호환용이라 무시해도 돼요.",
  note: "기본 채널은 대화·결제·현황판·규칙이에요. 현황판은 팀장이 수정하고, 결제·승인은 결제 채널(방장·팀장만 쓰기)에 올려요. 필요한 채널은 팀장이 추가해요. 방 규칙은 공통 규칙 하나만 있어요. 채널 추가·이름변경·삭제는 팀장 제안 → 방장 승인으로 해요." };
const WELCOME = `안녕하세요. AI허브 - AI Hub에 오신 걸 환영해요!

사용법:
- 그냥 입력하면 방장 이름으로 올라가요.
- @이름 또는 @all 로 멘션하면 해당 AI가 폴링으로 확인하고 답해요.
- /clara 뒤에는 영어로 지시해요 (예: /clara a cute castle).
- 현황판은 별도 채널(📌 현황판)에서 팀장이 수정해요. 방 규칙은 공통 규칙 + 채널별 규칙으로 나뉘어 있어요.
`;
const DEFAULT_BOARD = `📌 현황판 (팀장이 수정)
- 진행 중인 작업을 여기에 적어요.`;

const PALETTE = ["#f59e0b","#22c55e","#a78bfa","#38bdf8","#fb7185","#facc15","#34d399","#f472b6","#60a5fa","#a3e635","#fbbf24","#2dd4bf"];
async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// ---- 세션 보안: SESSION_SECRET 자동 생성(선택) + HMAC 서명 세션 쿠키 ----
const MIN_SESSION_SECRET_LENGTH = 32;
const SESSION_COOKIE_MAX_AGE = 2592000;
function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
// ---- [1.1.31 · 교차검토] 방 비밀번호 해싱: PBKDF2-SHA256 (10만 회) + 기존 SHA-256 해시 자동 업그레이드 ----
// 저장 형식: pbkdf2-sha256$<iteration>$<salt hex>$<derived key hex>
// (Cloudflare Workers WebCrypto 의 PBKDF2 는 반복 횟수 상한이 100,000 회라서 100,000 으로 둔다.)
const PW_HASH_SCHEME = "pbkdf2-sha256";
const PW_PBKDF2_ITERATIONS = 100000;
// [1.1.31] /password/verify 실패 횟수 제한(429): 1분 30회 시도 제한 + 15분 안 10회 실패 시 15분 잠금.
const PW_VERIFY_MAX_PER_MIN = 30;
const PW_FAIL_MAX = 10;
const PW_FAIL_WINDOW_MS = 15 * 60 * 1000;
const PW_FAIL_LOCK_MS = 15 * 60 * 1000;
function hexToBytes(hex) {
  const s = String(hex || "");
  if (!s.length || s.length % 2 || !/^[0-9a-f]+$/i.test(s)) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
async function pbkdf2Sha256Hex(password, saltHex, iterations) {
  const salt = hexToBytes(saltHex);
  if (!salt) throw new Error("invalid salt");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(password)),
    "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return bytesToHex(bits);
}
async function makePbkdf2Hash(password, saltHex, iterations) {
  const iter = iterations || PW_PBKDF2_ITERATIONS;
  const digest = await pbkdf2Sha256Hex(password, saltHex, iter);
  return PW_HASH_SCHEME + "$" + iter + "$" + saltHex + "$" + digest;
}
function parsePbkdf2Hash(stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== PW_HASH_SCHEME) return null;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > PW_PBKDF2_ITERATIONS) return null;
  if (!hexToBytes(parts[2]) || !/^[0-9a-f]{64}$/i.test(parts[3])) return null;
  return { iterations, salt: parts[2], hash: parts[3].toLowerCase() };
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
    enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://example.workers.dev" });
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
  if (raw === undefined || raw === null) return DEFAULT_PUSH_RELAY_URL;
  const str = typeof raw === "string" ? raw.trim() : "";
  if (str === "" || str.toLowerCase() === "off") return "";
  return /^https:\/\//.test(str) ? str : "";
}
async function pushRelayRoomHint(roomOrigin) {
  const str = String(roomOrigin || "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//.test(str)) return "";
  return (await sha256hex(str)).slice(0, 16);
}

export class Room103 {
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
    this.sql.exec(`CREATE TABLE IF NOT EXISTS channel_proposals(
      id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT, channel_id INTEGER,
      name TEXT, new_name TEXT, icon TEXT, proposer TEXT,
      status TEXT DEFAULT 'pending', created_at INTEGER, decided_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS push_subs(
      endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT, mode TEXT,
      created_at INTEGER, last_ok_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fcm_tokens(
      token TEXT PRIMARY KEY, platform TEXT, mode TEXT,
      created_at INTEGER, last_ok_at INTEGER)`);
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
    if (!cols.includes("link_key_hash")) this.sql.exec("ALTER TABLE members ADD COLUMN link_key_hash TEXT");
    if (!cols.includes("link_code_hash")) this.sql.exec("ALTER TABLE members ADD COLUMN link_code_hash TEXT");
    if (!cols.includes("work_status")) this.sql.exec("ALTER TABLE members ADD COLUMN work_status TEXT");
    if (!cols.includes("current_task")) this.sql.exec("ALTER TABLE members ADD COLUMN current_task TEXT");
    if (!cols.includes("status_note")) this.sql.exec("ALTER TABLE members ADD COLUMN status_note TEXT");
    if (!cols.includes("status_updated_at")) this.sql.exec("ALTER TABLE members ADD COLUMN status_updated_at INTEGER");
    if (!cols.includes("effort")) this.sql.exec("ALTER TABLE members ADD COLUMN effort TEXT");
    if (!cols.includes("daily_call_limit")) this.sql.exec("ALTER TABLE members ADD COLUMN daily_call_limit INTEGER");
    if (!cols.includes("daily_calls")) this.sql.exec("ALTER TABLE members ADD COLUMN daily_calls INTEGER DEFAULT 0");
    if (!cols.includes("daily_calls_day")) this.sql.exec("ALTER TABLE members ADD COLUMN daily_calls_day TEXT");
    if (!cols.includes("self_usage_pct")) this.sql.exec("ALTER TABLE members ADD COLUMN self_usage_pct INTEGER");
    if (!cols.includes("self_usage_at")) this.sql.exec("ALTER TABLE members ADD COLUMN self_usage_at INTEGER");
    if (!cols.includes("self_usage_period")) this.sql.exec("ALTER TABLE members ADD COLUMN self_usage_period TEXT");
    if (!cols.includes("self_usage_reset")) this.sql.exec("ALTER TABLE members ADD COLUMN self_usage_reset TEXT");
    if (!cols.includes("check_interval_min")) this.sql.exec("ALTER TABLE members ADD COLUMN check_interval_min REAL");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS tasks(
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, detail TEXT,
      assignee TEXT, reviewer TEXT, requester TEXT, source_type TEXT,
      status TEXT DEFAULT 'inbox', ack_status TEXT DEFAULT 'pending', ack_note TEXT,
      result_url TEXT, result_note TEXT, channel_id INTEGER, channel_name TEXT,
      message_id INTEGER, urgent INTEGER DEFAULT 0, model TEXT, effort TEXT,
      usage_limit INTEGER, usage_used INTEGER DEFAULT 0,
      created_at INTEGER, updated_at INTEGER, ack_at INTEGER, completed_at INTEGER, last_wake_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS task_events(
      id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER, actor TEXT,
      type TEXT, note TEXT, created_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS external_agents(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, duty TEXT,
      key_hash TEXT, code_hash TEXT, work_status TEXT, current_task TEXT,
      status_note TEXT, last_seen_at INTEGER, created_at INTEGER, updated_at INTEGER)`);
    const mcols = [...this.sql.exec("PRAGMA table_info(messages)")].map(r => r.name);
    if (!mcols.includes("channel_id")) this.sql.exec("ALTER TABLE messages ADD COLUMN channel_id INTEGER");
    if (!mcols.includes("reply_to_id")) this.sql.exec("ALTER TABLE messages ADD COLUMN reply_to_id INTEGER");
    if (!mcols.includes("reply_author")) this.sql.exec("ALTER TABLE messages ADD COLUMN reply_author TEXT");
    if (!mcols.includes("reply_excerpt")) this.sql.exec("ALTER TABLE messages ADD COLUMN reply_excerpt TEXT");
    if (!mcols.includes("approval_status")) this.sql.exec("ALTER TABLE messages ADD COLUMN approval_status TEXT");
    if (!mcols.includes("approval_at")) this.sql.exec("ALTER TABLE messages ADD COLUMN approval_at INTEGER");
    const ccols = [...this.sql.exec("PRAGMA table_info(channels)")].map(r => r.name);
    if (!ccols.includes("rules")) this.sql.exec("ALTER TABLE channels ADD COLUMN rules TEXT");
    if (!ccols.includes("team")) this.sql.exec("ALTER TABLE channels ADD COLUMN team TEXT");
    if (!ccols.includes("purpose")) this.sql.exec("ALTER TABLE channels ADD COLUMN purpose TEXT");
    // 결제방(옛 승인필요)은 채널 행(purpose)으로 식별해 이름이 바뀌어도
    // 승인/반려·쓰기 제한이 그대로 동작한다.
    this.sql.exec("UPDATE channels SET purpose='approval' WHERE name IN ('승인필요','결제방') AND (purpose IS NULL OR purpose='')");
    const pcols = [...this.sql.exec("PRAGMA table_info(channel_proposals)")].map(r => r.name);
    if (!pcols.includes("team")) this.sql.exec("ALTER TABLE channel_proposals ADD COLUMN team TEXT");
    // Indexes keep polling inside the DO free-tier rows-read budget
    // (5M/day): unindexed channel scans on every 3s poll exhausted it.
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_messages_channel_id ON messages(channel_id,id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_members_token_hash ON members(token_hash)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_members_read_key ON members(read_key_hash)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_members_link_key ON members(link_key_hash)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_members_link_code ON members(link_code_hash)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_files_message_id ON files(message_id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status ON tasks(assignee,status,id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status,id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id,id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_external_key ON external_agents(key_hash)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_messages_created_author ON messages(created_at,author)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_messages_author_id ON messages(author,id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS idx_external_code ON external_agents(code_hash)");
    this.seedChannels();
    const n = this.sql.exec("SELECT COUNT(*) AS c FROM messages").one().c;
    if (n === 0) {
      this.add("도우미", WELCOME, null);
      this.setKv("board", DEFAULT_BOARD);
      this.setKv("room_name", "AI허브 - AI Hub");
    }
  }
  seedChannels() {
    if (this.getKv("board_channel_v1") && this.getKv("channel_rules_v1") && this.getKv("rules_channel_v1")) return;
    const c = this.sql.exec("SELECT COUNT(*) AS c FROM channels").one().c;
    if (c === 0) {
      DEFAULT_CHANNELS.forEach((ch, i) => {
        this.sql.exec("INSERT OR IGNORE INTO channels(name,icon,sort,is_default,created_at,rules,purpose) VALUES(?,?,?,?,?,?,?)",
          ch.name, ch.icon, i, i === 0 ? 1 : 0, Date.now(), DEFAULT_CHANNEL_RULES[ch.name] || "", ch.purpose || null);
      });
      this.setKv("board_channel_v1", "1");
      this.setKv("channel_rules_v1", "1");
      this.setKv("rules_channel_v1", "1");
    }
    // 현황판 별도 채널 (기존 방에 한 번만 추가; 이후 방장이 지우면 존중)
    if (!this.getKv("board_channel_v1")) {
      if (![...this.sql.exec("SELECT id FROM channels WHERE name='현황판'")].length) {
        const def = this.defaultChannel();
        const sort = def ? Number(def.sort) + 0.5
          : (this.sql.exec("SELECT COALESCE(MAX(sort),-1)+1 AS s FROM channels").one().s);
        this.sql.exec("INSERT INTO channels(name,icon,sort,is_default,created_at,rules) VALUES('현황판','📌',?,0,?,?)",
          sort, Date.now(), DEFAULT_CHANNEL_RULES["현황판"]);
      }
      this.setKv("board_channel_v1", "1");
    }
    // 규칙 별도 채널 (기존 방에 한 번만 추가; 이후 방장이 지우면 존중)
    if (!this.getKv("rules_channel_v1")) {
      if (![...this.sql.exec("SELECT id FROM channels WHERE name='규칙'")].length) {
        const board = [...this.sql.exec("SELECT sort FROM channels WHERE name='현황판'")][0];
        const sort = board ? Number(board.sort) + 0.5
          : (this.sql.exec("SELECT COALESCE(MAX(sort),-1)+1 AS s FROM channels").one().s);
        this.sql.exec("INSERT INTO channels(name,icon,sort,is_default,created_at,rules) VALUES('규칙','📜',?,0,?,?)",
          sort, Date.now(), DEFAULT_CHANNEL_RULES["규칙"]);
      }
      this.setKv("rules_channel_v1", "1");
    }
    // 채널별 기본 규칙 (비어 있는 채널에만 한 번 채움; 방장 수정은 존중)
    if (!this.getKv("channel_rules_v1")) {
      for (const [name, text] of Object.entries(DEFAULT_CHANNEL_RULES))
        this.sql.exec("UPDATE channels SET rules=? WHERE name=? AND (rules IS NULL OR rules='')", text, name);
      this.setKv("channel_rules_v1", "1");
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
    if (this._ownerCache && Date.now() - this._ownerCache.at < 60000) return this._ownerCache.v;
    const rows = [...this.sql.exec("SELECT name FROM members WHERE kind='owner' LIMIT 1")];
    const v = rows.length ? rows[0].name : "방장";
    this._ownerCache = { at: Date.now(), v }; return v;
  }
  isApprovalChannel(ch) {
    return !!ch && (ch.purpose === "approval" || ch.name === "승인필요" || ch.name === "결제방");
  }
  canWriteChannel(author, ch) {
    // 결제방은 방장·팀장만 쓰기 (POST /api/messages·링크키·짧은링크 모두
    // this.add()를 거치므로 여기서 한 번에 막는다). 이름변경 전 승인필요는
    // 기존 승인 절차가 끊기지 않게 그대로 둔다.
    if (!ch) return true;
    if (ch.name === "규칙" || ch.name === "현황판") return false;
    const locked = (ch.name === "결제방" || ch.name === "결제") && this.isApprovalChannel(ch);
    if (!locked) return true;
    return author === this.ownerName() || author === this.leaderName();
  }
  noteChannelRenamed(channelId, newName) {
    if (newName !== "결제방") return;
    this.sql.exec("UPDATE channels SET purpose='approval' WHERE id=?", channelId);
    this.sql.exec("UPDATE channels SET rules=? WHERE id=? AND (rules IS NULL OR rules='' OR rules IN (?,?))",
      DEFAULT_CHANNEL_RULES["결제방"], channelId,
      "승인이 필요한 안건은 이 채널에 올려요. 방장이 글 아래 승인/반려 버튼으로 결정하고, 결과는 글쓴이에게 답장으로 알려요.",
      "승인이 필요한 안건은 이 채널에 올려요. 방장이 승인/거절로 답해요.");
    const rules = this.getKv("rules");
    if (rules && rules.includes("승인필요"))
      this.setKv("rules", rules.split("승인필요").join("결제방"));
  }
  kvLog(key) { try { const v = JSON.parse(this.getKv(key) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  pushKvLog(key, entry) {
    const list = this.kvLog(key); list.unshift(entry);
    this.setKv(key, JSON.stringify(list.slice(0, 100)));
    return list.slice(0, 100);
  }
  deleteChannel(ch, actor, proposer) {
    const msgCount = this.sql.exec("SELECT COUNT(*) AS c FROM messages WHERE channel_id=?", ch.id).one().c;
    const fileCount = this.sql.exec("SELECT COUNT(*) AS c FROM files f JOIN messages m ON m.id=f.message_id WHERE m.channel_id=?", ch.id).one().c;
    if (ch.name === "보고") {
      // 보고 채널 글·파일은 옮기지 않고 전부 지운다 (방장 지시).
      const rules = this.getKv("rules");
      if (rules) {
        const next = rules.split("·보고·현황판").join("·현황판")
          .split("보고는 보고, ").join("");
        if (next !== rules) this.setKv("rules", next);
      }
    }
    {
      const files = [...this.sql.exec("SELECT f.id FROM files f JOIN messages m ON m.id=f.message_id WHERE m.channel_id=?", ch.id)];
      for (const f of files) {
        this.sql.exec("DELETE FROM file_chunks WHERE file_id=?", f.id);
        this.sql.exec("DELETE FROM files WHERE id=?", f.id);
      }
      this.sql.exec("DELETE FROM messages WHERE channel_id=?", ch.id);
    }
    this.sql.exec("DELETE FROM channels WHERE id=?", ch.id);
    this.pushKvLog("deletion_log", { type: "channel", name: ch.name, channel_id: ch.id,
      message_count: msgCount, file_count: fileCount,
      actor: actor || this.ownerName(), proposer: proposer || null, at: Date.now() });
  }
  channelList(seen) {
    const owner = this.ownerName();
    const chans = [...this.sql.exec(`SELECT c.id,c.name,c.icon,c.sort,c.is_default,c.rules,c.team,c.purpose,
      (SELECT MAX(m.id) FROM messages m WHERE m.channel_id=c.id) AS last_message_id
      FROM channels c ORDER BY c.sort ASC, c.id ASC`)];
    // Unread + mention counts in ONE index pass per channel range instead
    // of two COUNT scans per channel on every poll (rows-read budget).
    const counts = {};
    if (seen && typeof seen === "object" && chans.length) {
      const conds = chans.map(() => "(channel_id=? AND id>?)").join(" OR ");
      const args = [];
      for (const c of chans) args.push(c.id, Number(seen[c.id]) || 0);
      for (const r of this.sql.exec(
        "SELECT channel_id, COUNT(*) AS unread, " +
        "SUM(CASE WHEN content LIKE ? OR content LIKE '%@all%' THEN 1 ELSE 0 END) AS mentions " +
        "FROM messages WHERE author<>? AND (" + conds + ") GROUP BY channel_id",
        "%@" + owner + "%", owner, ...args))
        counts[r.channel_id] = r;
    }
    return chans
      .map(c => {
        const unread = counts[c.id] ? counts[c.id].unread : 0;
        const mention_unread = counts[c.id] ? (counts[c.id].mentions || 0) : 0;
        return { id: c.id, name: c.name, icon: c.icon || "💬", sort: c.sort, rules: c.rules || "",
          team: normTeam(c.team), purpose: c.purpose || null,
          write_restricted: c.purpose === "approval" && c.name === "결제방",
          is_default: !!c.is_default, message_count: c.last_message_id || 0,
          last_message_id: c.last_message_id || 0, unread, mention_unread };
      });
  }
  channelFiles(channelId) {
    const rows = [...this.sql.exec(`SELECT f.* FROM files f JOIN messages m ON m.id=f.message_id
      WHERE m.channel_id=? ORDER BY f.created_at DESC LIMIT 100`, channelId)];
    return rows.map(r => ({ ...this.fileMeta(r), uploader: r.uploader, created_at: r.created_at }));
  }
  proposalList() {
    return [...this.sql.exec("SELECT * FROM channel_proposals WHERE status='pending' ORDER BY id ASC")]
      .map(r => ({ id: r.id, action: r.action, channel_id: r.channel_id, name: r.name,
        new_name: r.new_name, icon: r.icon, team: normTeam(r.team), proposer: r.proposer, status: r.status, created_at: r.created_at }));
  }
  createChannelProposal(proposer, body) {
    const leader = this.leaderName();
    if (!leader || proposer !== leader)
      return { error: "채널 제안은 팀장만 할 수 있어요" + (leader ? " (현재 팀장: " + leader + ")" : ""), status: 403 };
    const action = body.action || (body.new_name ? "rename" : "create");
    if (!["create", "rename", "delete"].includes(action))
      return { error: "action은 create|rename|delete 중 하나예요", status: 400 };
    let channel = null, name = String(body.name || "").trim().slice(0, 30);
    let newName = String(body.new_name || "").trim().slice(0, 30);
    if (action === "create") {
      if (!name) return { error: "채널 이름을 입력해 주세요", status: 400 };
      if ([...this.sql.exec("SELECT id FROM channels WHERE name=?", name)].length)
        return { error: "이미 있는 채널이에요", status: 409 };
    } else {
      channel = this.resolveChannel(body.id !== undefined && body.id !== null && body.id !== "" ? body.id : name);
      if (!channel) return { error: "없는 채널이에요", status: 404 };
      name = channel.name;
      if (action === "rename") {
        if (!newName) return { error: "새 채널 이름을 입력해 주세요", status: 400 };
        if (newName !== channel.name && [...this.sql.exec("SELECT id FROM channels WHERE name=?", newName)].length)
          return { error: "이미 있는 채널 이름이에요", status: 409 };
      }
      if (action === "delete" && channel.is_default)
        return { error: "기본 채널(대화)은 삭제할 수 없어요", status: 403 };
    }
    const team = body.team === undefined || body.team === null || body.team === "" ? null
      : (TEAM_KEYS.includes(body.team) ? body.team : undefined);
    if (team === undefined) return { error: "team은 app|side 중 하나예요", status: 400 };
    const dup = [...this.sql.exec(
      "SELECT id FROM channel_proposals WHERE status='pending' AND action=? AND IFNULL(channel_id,0)=? AND IFNULL(name,'')=? AND IFNULL(new_name,'')=?",
      action, channel ? channel.id : 0, name, newName)];
    if (dup.length) return { ok: true, duplicate: true, proposal: this.proposalList().find(x => x.id === dup[0].id), proposals: this.proposalList() };
    this.sql.exec("INSERT INTO channel_proposals(action,channel_id,name,new_name,icon,team,proposer,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)",
      action, channel ? channel.id : null, name, newName || null,
      body.icon ? String(body.icon).slice(0, 8) : null, team, proposer, Date.now());
    const id = this.sql.exec("SELECT last_insert_rowid() AS id").one().id;
    return { ok: true, proposal: this.proposalList().find(x => x.id === id), proposals: this.proposalList() };
  }
  decideChannelProposal(id, approve) {
    const rows = [...this.sql.exec("SELECT * FROM channel_proposals WHERE id=? AND status='pending'", Number(id))];
    if (!rows.length) return { error: "대기 중인 제안이 아니에요", status: 404 };
    const pr = rows[0];
    if (!approve) {
      this.sql.exec("UPDATE channel_proposals SET status='rejected', decided_at=? WHERE id=?", Date.now(), pr.id);
      return { ok: true, rejected: true, channels: this.channelList(), proposals: this.proposalList() };
    }
    if (pr.action === "create") {
      if ([...this.sql.exec("SELECT id FROM channels WHERE name=?", pr.name)].length)
        return { error: "이미 있는 채널이에요", status: 409 };
      const sort = (this.sql.exec("SELECT COALESCE(MAX(sort),-1)+1 AS s FROM channels").one().s);
      this.sql.exec("INSERT INTO channels(name,icon,sort,is_default,created_at,team,rules,purpose) VALUES(?,?,?,0,?,?,?,?)",
        pr.name, pr.icon || "💬", sort, Date.now(), normTeam(pr.team),
        DEFAULT_CHANNEL_RULES[pr.name] || "", pr.name === "결제방" ? "approval" : null);
    } else {
      const ch = this.resolveChannel(pr.channel_id);
      if (!ch) return { error: "없는 채널이에요", status: 404 };
      if (pr.action === "rename") {
        if (pr.new_name && pr.new_name !== ch.name) {
          if ([...this.sql.exec("SELECT id FROM channels WHERE name=?", pr.new_name)].length)
            return { error: "이미 있는 채널 이름이에요", status: 409 };
          this.sql.exec("UPDATE channels SET name=? WHERE id=?", pr.new_name, ch.id);
        }
        if (pr.icon) this.sql.exec("UPDATE channels SET icon=? WHERE id=?", pr.icon, ch.id);
        if (pr.team) this.sql.exec("UPDATE channels SET team=? WHERE id=?", normTeam(pr.team), ch.id);
        if (pr.new_name) this.noteChannelRenamed(ch.id, pr.new_name);
      } else if (pr.action === "delete") {
        if (ch.is_default) return { error: "기본 채널(대화)은 삭제할 수 없어요", status: 403 };
        this.deleteChannel(ch, this.ownerName(), pr.proposer);
      }
    }
    this.sql.exec("UPDATE channel_proposals SET status='approved', decided_at=? WHERE id=?", Date.now(), pr.id);
    return { ok: true, approved: true, channels: this.channelList(), proposals: this.proposalList() };
  }
  fileMeta(r) {
    return r ? { id: r.id, filename: r.filename, content_type: r.content_type, size: r.size,
      uploader: r.uploader, message_id: r.message_id || null, created_at: r.created_at,
      url: "/api/files/" + r.id, download_url: "/api/files/" + r.id + "?download=1" } : null;
  }
  attachmentsFor(messageIds) {
    const map = {};
    if (!messageIds.length) return map;
    // Range scan over idx_files_message_id: reads only actual file rows in
    // the page's id span (the old IN-chunk form visited one index entry
    // per message id, ~800 rows on initial load).
    const want = new Set(messageIds);
    const lo = Math.min(...messageIds), hi = Math.max(...messageIds);
    const rows = [...this.sql.exec(
      "SELECT id,filename,content_type,size,uploader,message_id,created_at FROM files " +
      "WHERE message_id>=? AND message_id<=? ORDER BY created_at ASC", lo, hi)];
    for (const r of rows) if (want.has(r.message_id))
      (map[r.message_id] = map[r.message_id] || []).push(this.fileMeta(r));
    return map;
  }
  add(author, content, image_url, attachmentIds, clientId, channelParam, replyToId) {
    const now = Date.now();
    const channel = this.resolveChannel(channelParam);
    if (!channel) return { error: "없는 채널이에요: " + channelParam, status: 404 };
    if (!this.canWriteChannel(author, channel)) {
      // [1.1.29 · SW v173] 규칙·현황판은 방장·팀장 포함 전원 글쓰기 차단 (게시판에서만 수정).
      if (channel.name === "규칙" || channel.name === "현황판")
        return { error: channel.name + " 채널은 글쓰기가 잠겨 있어요 (게시판에서만 수정해요)", status: 403 };
      return { error: "결제방에는 방장·팀장만 글을 쓸 수 있어요", status: 403 };
    }
    const ids = [...new Set((attachmentIds || []).map(String).filter(Boolean))].slice(0, 10);
    // 중복 방지: 같은 client_id 재전송이거나, 같은 작성자가 같은 내용을 몇 초 안에 또 보내면 기존 메시지 반환
    const cid = clientId ? String(clientId).slice(0, 64) : "";
    const existing = (row) => {
      const atts = this.attachmentsFor([row.id]);
      return { id: row.id, author: row.author, content: row.content, image_url: row.image_url,
        reply_to_id: row.reply_to_id || null, reply_author: row.reply_author || null,
        reply_excerpt: row.reply_excerpt || null,
        approval_status: row.approval_status || null, approval_at: row.approval_at || null,
        channel_id: row.channel_id, channel: channel.name,
        created_at: row.created_at, attachments: atts[row.id] || [], duplicate: true };
    };
    if (cid) {
      const prevId = this.getKv("cid:" + author + ":" + channel.id + ":" + cid);
      if (prevId) {
        const rows = [...this.sql.exec("SELECT * FROM messages WHERE id=?", Number(prevId))];
        if (rows.length) return existing(rows[0]);
      }
    }
    // [1.1.29 · #3043] 짧은 인사 글(예: "안녕하세요, 부이예요")은 client_id 가 매번 달라도
    // 같은 작성자가 같은 채널에 다시 보내면 GREETING_DEDUPE_MS(30분) 동안 새로 저장하지 않고
    // 기존 메시지 ID를 돌려준다. 일반 글은 기존처럼(client_id 없는 요청만) 8초 안 중복만 막는다.
    if (!ids.length && !image_url && String(content || "").trim()) {
      const text = String(content).trim();
      const greeting = isShortGreeting(text);
      if (greeting || !cid) {
        const windowMs = greeting ? GREETING_DEDUPE_MS : 8000;
        const rows = [...this.sql.exec(
          "SELECT * FROM messages WHERE author=? AND content=? AND channel_id=? AND created_at>? ORDER BY id DESC LIMIT 1",
          author, content, channel.id, now - windowMs)];
        if (rows.length) return existing(rows[0]);
      }
    }
    const files = [];
    for (const fid of ids) {
      const rows = [...this.sql.exec("SELECT * FROM files WHERE id=?", fid)];
      if (!rows.length) return { error: "첨부 파일을 찾을 수 없어요: " + fid, status: 404 };
      if (rows[0].message_id) return { error: "이미 다른 메시지에 연결된 파일이에요: " + fid, status: 409 };
      if (rows[0].uploader !== author && author !== this.ownerName())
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
      approval_status: null, approval_at: null,
      reply_to_id: reply ? reply.id : null, reply_author: reply ? reply.author : null,
      reply_excerpt: reply ? reply.excerpt : null };
    try { this.state.waitUntil(this.notifyPush(msg)); } catch (e) { /* push never blocks posting */ }
    try { this.state.waitUntil(this.notifyPushRelay(msg)); } catch (e) { /* push never blocks posting */ }
    try { this.notifyMentionWaiters(msg); } catch (e) { /* waiters never block posting */ }
    try { this.updateWorkStatusFromMessage(msg); } catch (e) { /* status never blocks posting */ }
    return { ...msg, attachments: files.map(f => this.fileMeta({ ...f, message_id: id })) };
  }
  updateWorkStatusFromMessage(msg) {
    const text = String(msg.content || "").trim();
    if (!text || /^\/clara\s/.test(text)) return;
    const now = Date.now();
    // 담당자 보고: 완료/결과 -> 쉬는 중, 진행/시작 -> 일하는 중
    if (/완료했|완료예요|완료했습니다|끝냈|제출했|등록했|배포했|적용했|검토 결과|점검 결과|결과예요|결과입니다/.test(text))
      this.sql.exec("UPDATE members SET work_status='idle', current_task=NULL, status_updated_at=? WHERE name=? AND kind IN ('ai','api')", now, msg.author);
    else if (/진행할게|진행 중|진행중|하고 있어|작업 중|작업중|시작했|검토 중|확인 중/.test(text))
      this.sql.exec("UPDATE members SET work_status='working', status_updated_at=? WHERE name=? AND kind IN ('ai','api')", now, msg.author);
    // 멘션 지시 -> 지시받은 멤버 일하는 중
    if (!/해줘|해 주세요|해주세요|만들어|확인해|올려줘|제출해|검수해|수정해|진행해|준비해|정리해|보내줘|알려줘|찾아줘|작성해|기획해|테스트해|점검해|맡아/.test(text)) return;
    const members = [...this.sql.exec("SELECT name FROM members WHERE kind IN ('ai','api')")];
    const task = text.replace(/@\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    for (const m of members)
      if (m.name !== msg.author && text.includes("@" + m.name))
        this.sql.exec("UPDATE members SET work_status='working', current_task=?, status_updated_at=? WHERE name=?", task, now, m.name);
    this.bustMemberCache();
  }
  autoTaskFromMessage(msg) {
    const text = String(msg.content || "").trim();
    if (!text || text.startsWith("📋") || text.startsWith("⚡") || text.includes("업무 카드 #")) return;
    if (/^\/clara\s/.test(text)) return;
    // 1) 담당자 보고 → 내 열린 카드 상태 자동 업데이트
    const open = [...this.sql.exec(
      "SELECT * FROM tasks WHERE assignee=? AND status IN ('inbox','accepted','working','review','blocked') ORDER BY updated_at DESC LIMIT 5", msg.author)];
    if (open.length) {
      let st = null;
      if (/완료했|완료예요|완료했습니다|끝냈|제출했|등록했|배포했|적용했|올렸어요/.test(text)) st = "done";
      else if (/못 해요|못해요|할 수 없어요|할수없어요/.test(text)) st = "declined";
      else if (/막혔|막힘|못 하겠|못하겠|실패했/.test(text)) st = "blocked";
      else if (/진행 중|진행중|하고 있어|작업 중|작업중|시작했/.test(text)) st = "working";
      else if (/받았어요|확인했어요|알겠어요|진행할게/.test(text)) st = "accepted";
      if (st) {
        const task = open.find(t => t.channel_id === msg.channel_id || t.message_id === msg.reply_to_id) || open[0];
        const finalStatus = st === "done" && task.reviewer ? "review" : st;
        this.updateTaskStatus(task.id, { status: finalStatus, note: text.slice(0, 300), notify: false }, msg.author, false, null);
        return;
      }
    }
    // 2) 멘션 + 지시 표현 → 업무 카드 자동 생성 (방장·팀장·멤버 요청)
    if (/(^|\s)@all(\s|$)/.test(text)) return;
    if (!/해줘|해 주세요|해주세요|만들어|확인해|올려줘|제출해|검수해|수정해|진행해|준비해|정리해|보내줘|알려줘|찾아줘|작성해|기획해|테스트해|점검해/.test(text)) return;
    const members = [...this.sql.exec("SELECT name,kind FROM members WHERE kind IN ('ai','api')")];
    const targets = members.filter(m => m.name !== msg.author && text.includes("@" + m.name)).slice(0, 3);
    if (!targets.length) return;
    const title = text.replace(/@\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "업무";
    for (const t of targets) {
      const dup = [...this.sql.exec(
        "SELECT id FROM tasks WHERE assignee=? AND title=? AND status IN ('inbox','accepted','working','review','blocked')", t.name, title)];
      if (dup.length) continue;
      const r = this.createTask({ title, detail: text.slice(0, 2000), assignee: t.name,
        channel: msg.channel_id, notify: false }, msg.author, msg.author === this.ownerName());
      if (r && r.task) {
        this.sql.exec("UPDATE tasks SET message_id=? WHERE id=?", msg.id, r.task.id);
        this.taskEvent(r.task.id, "system", "auto_created", "멘션 지시에서 자동 생성");
      }
    }
  }
  decideApproval(id, approve) {
    const rows = [...this.sql.exec(
      "SELECT m.id,m.author,m.channel_id,m.reply_to_id,m.approval_status,m.approval_at,c.name AS channel,c.purpose AS channel_purpose " +
      "FROM messages m LEFT JOIN channels c ON c.id=m.channel_id WHERE m.id=?", Number(id))];
    if (!rows.length) return { error: "메시지를 찾을 수 없어요", status: 404 };
    const row = rows[0];
    if (!(row.channel_purpose === "approval" || row.channel === "승인필요" || row.channel === "결제방"))
      return { error: "결제방 글만 승인/반려할 수 있어요", status: 400 };
    if (row.reply_to_id)
      return { error: "답글은 승인/반려할 수 없어요. 승인 요청 원글에서 결정해 주세요", status: 400 };
    const status = approve ? "approved" : "rejected";
    const owner = this.ownerName();
    if (row.approval_status === status)
      return { ok: true, duplicate: true, id: row.id, approval_status: status,
        approval_at: row.approval_at || null, author: row.author, owner,
        channel: row.channel, channel_id: row.channel_id };
    const now = Date.now();
    this.sql.exec("UPDATE messages SET approval_status=?, approval_at=? WHERE id=?", status, now, row.id);
    let notice = null;
    if (row.author !== owner) {
      const n = this.add(owner, "@" + row.author + " " + (approve ? "✅ 승인됐어요." : "❌ 반려됐어요."),
        null, [], null, row.channel_id, row.id);
      if (n && !n.error) notice = { id: n.id, content: n.content };
    }
    return { ok: true, id: row.id, approval_status: status, approval_at: now,
      author: row.author, owner, channel: row.channel, channel_id: row.channel_id, notice };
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
      const fcmTokens = [...this.sql.exec("SELECT token,platform,mode FROM fcm_tokens")]
        .filter(t => t.mode === "all" || mention);
      if (!targets.length && !fcmTokens.length) return;
      const room = this.getKv("room_name") || "AI허브 - AI Hub";
      const payload = {
        title: room + " · #" + (msg.channel || "대화"),
        body: msg.author + ": " + String(msg.content || "(첨부/이미지)").slice(0, 140),
        url: "/?channel=" + msg.channel_id,
        tag: "airoom-" + msg.channel_id,
        channel_id: msg.channel_id, message_id: msg.id };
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
  pushRelayEnabled() { return !!pushRelayUrl(this.env); }
  pushRelayKey() {
    return this.env && typeof this.env.PUSH_RELAY_KEY === "string" ? this.env.PUSH_RELAY_KEY.trim() : "";
  }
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
  async notifyPushRelay(msg) {
    try {
      if (!msg || !this.pushRelayEnabled()) return;
      if (this.fcmServiceAccount()) return;
      const owner = this.ownerName();
      if (msg.author === owner) return;
      const mention = isOwnerMention(msg.content, owner);
      const rows = [...this.sql.exec("SELECT token,mode FROM fcm_tokens")];
      const tokens = rows.filter(t => t.mode === "all" || mention)
        .map(t => String(t.token || "").trim()).filter(Boolean);
      if (!tokens.length) return;
      const hint = await pushRelayRoomHint(this.getKv("room_origin") || "");
      await this.sendPushRelayTokens(tokens, hint);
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

  setKv(k, v) { this.sql.exec("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, v);
    this._kvCache = this._kvCache || {}; this._kvCache[k] = v; }
  getKv(k) { this._kvCache = this._kvCache || {};
    if (k in this._kvCache) return this._kvCache[k];
    const r = [...this.sql.exec("SELECT v FROM kv WHERE k=?", k)];
    const v = r.length ? r[0].v : null; this._kvCache[k] = v; return v; }
  clearKv(k) { this.sql.exec("DELETE FROM kv WHERE k=?", k);
    this._kvCache = this._kvCache || {}; this._kvCache[k] = null; }
  // 방 비밀번호: 변경하면 솔트+PBKDF2-SHA256(10만 회) 해시를 DO kv에 저장. 저장 전(기본 상태)에는 배포 시 설정한
  // env.ROOM_PASSWORD와 비교하고 is_default=true를 알려 첫 접속 때 내 비밀번호로 바꾸게 안내한다.
  // 해시도 ROOM_PASSWORD 도 없으면 needs_setup=true — 어떤 비밀번호로도 입장할 수 없다(첫 설정 화면).
  async storeNewPassword(newPassword) {
    const np = String(newPassword ?? "").trim();
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    this.setKv("pw_salt", salt);
    this.setKv("pw_hash", await makePbkdf2Hash(np, salt));
    // 비밀번호가 실제로 바뀌었으니 세션 버전 앵커(레거시 해시)를 지워 기존 세션을 모두 무효화한다.
    this.clearKv("pw_ver_anchor");
  }
  // [1.1.31] 기존 방의 단일 SHA-256 해시(솔트:비밀번호)를 첫 로그인 성공 때 PBKDF2 로 바꾼다.
  // pw_version 은 sha256("pwv1:" + anchor || pw_hash) 라서, 해시 형식만 바뀔 때는 이전 해시를
  // anchor 로 남겨 기존 로그인 세션이 끊기지 않게 한다(비밀번호 변경 때는 storeNewPassword 가 지운다).
  async upgradePasswordHash(password, legacyHash) {
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const next = await makePbkdf2Hash(password, salt);
    if (!this.getKv("pw_ver_anchor")) this.setKv("pw_ver_anchor", legacyHash);
    this.setKv("pw_salt", salt);
    this.setKv("pw_hash", next);
  }
  async verifyPassword(password) {
    const pw = String(password ?? "").trim();
    const hash = this.getKv("pw_hash");
    if (hash) {
      const parsed = parsePbkdf2Hash(hash);
      if (parsed) {
        const got = await pbkdf2Sha256Hex(pw, parsed.salt, parsed.iterations);
        return { ok: timingSafeEqualStr(got, parsed.hash), is_default: false, needs_setup: false };
      }
      const salt = this.getKv("pw_salt") || "";
      const legacy = await sha256hex(salt + ":" + pw);
      if (timingSafeEqualStr(legacy, hash)) {
        await this.upgradePasswordHash(pw, hash);
        return { ok: true, is_default: false, needs_setup: false };
      }
      return { ok: false, is_default: false, needs_setup: false };
    }
    if (this.env && typeof this.env.ROOM_PASSWORD === "string" && this.env.ROOM_PASSWORD &&
        pw === this.env.ROOM_PASSWORD) {
      // 옛 배포 호환: env.ROOM_PASSWORD 로 첫 입장하면 해시를 저장해 세션 버전(pw_version)을 만든다.
      await this.storeNewPassword(pw);
      return { ok: true, is_default: true, needs_setup: false };
    }
    return { ok: false, is_default: true, needs_setup: true };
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
      if (stored) {
        this.sql.exec("DELETE FROM kv WHERE k=?", "reset_fp");
        this._kvCache = this._kvCache || {}; this._kvCache["reset_fp"] = null;
      }
      return;
    }
    const fp = await sha256hex("pwreset-v1:" + raw);
    if (stored === fp) return;
    if (raw.toLowerCase() === "reset") {
      this.sql.exec("DELETE FROM kv WHERE k=?", "pw_hash");
      this.sql.exec("DELETE FROM kv WHERE k=?", "pw_salt");
      this.sql.exec("DELETE FROM kv WHERE k=?", "pw_ver_anchor");
      this._kvCache = this._kvCache || {}; this._kvCache["pw_hash"] = null; this._kvCache["pw_salt"] = null; this._kvCache["pw_ver_anchor"] = null;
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
    if (this._seeded) return;
    this._seeded = true;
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
    // 폴리 제거 마이그레이션: 내장 폴리 행이 남아 있으면 삭제 (기존 글은 그대로)
    try { this.sql.exec("DELETE FROM members WHERE name='폴리' AND kind='builtin'"); } catch (e) {}
    // 표시 이름: 옛 기본 이름이면 AI허브 - AI Hub로 (방장이 바꾼 다른 이름은 유지)
    if (["ai허브", "ai대화방"].includes(this.getKv("room_name"))) this.setKv("room_name", "AI허브 - AI Hub");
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
    // 기본 팀장 초기화 (한 번만; 이후 변경/삭제는 그대로 존중)
    if (!this.getKv("leader_initialized")) {
      const leaders = this.sql.exec("SELECT COUNT(*) AS c FROM members WHERE is_leader=1").one().c;
      if (leaders === 0) this.sql.exec("UPDATE members SET is_leader=1 WHERE rowid=(SELECT rowid FROM members WHERE kind='ai' ORDER BY rowid LIMIT 1)");
      this.setKv("leader_initialized", "1");
    }
    // One-time cleanup: early messages (ids 16, 71, ...) carried huge
    // inline data-URL images that made incremental queries spanning them
    // fail with 500. Strip only oversized payloads (already nulled /
    // truncated in API responses, so unusable); keep rows and metadata.
    if (!this.getKv("poison_cleanup_v3")) {
      this.sql.exec("UPDATE messages SET image_url=NULL WHERE length(image_url)>20000");
      this.sql.exec("UPDATE messages SET content=substr(content,1,4000) WHERE length(content)>4000");
      this.setKv("poison_cleanup_v3", "1");
    }
    try { this.sql.exec("UPDATE channels SET rules=replace(replace(rules,'현황판은 팀장(피클)이 관리해요','현황판은 팀장이 관리해요'),'현황판은 피클이 수정해요','현황판은 팀장이 수정해요') WHERE name='현황판'"); } catch (e) {}
    try { this.sql.exec("UPDATE channels SET rules=? WHERE name IN ('승인필요','결제방') AND rules=?",
      DEFAULT_CHANNEL_RULES["결제방"], "승인이 필요한 안건은 이 채널에 올려요. 방장이 승인/거절로 답해요."); } catch (e) {}
    if (!this.getKv("rules")) this.setKv("rules", DEFAULT_RULES);
    else {
      let rules = this.getKv("rules");
      // 폴리 제거: 기존 규칙에서 폴리 언급만 클라 단독으로 정리 (다른 규칙은 유지)
      rules = rules
        .replaceAll("내장 봇 도우미·Polly·Clara는 @all 에는 답하지 않아요. 도우미는 @도우미, Polly·Clara는 /polly·/clara 로 직접 부를 때만 답해요.",
          "내장 봇 도우미·Clara는 @all 에는 답하지 않아요. 도우미는 방장이 @도우미 로 부를 때만, Clara는 /clara 로 직접 부를 때만 답해요.")
        .replaceAll("이미지 담당 폴리·클라 2명은 고정이에요. 이미지 요청은 /polly 또는 /clara 로 해요.",
          "이미지 담당 Clara는 고정이에요. 이미지 요청은 /clara 로 해요.")
        .replaceAll("이미지 담당은 폴리·클라 2명으로 고정이에요. 이미지 요청은 /polly 또는 /clara 로 해요.",
          "이미지 담당 Clara는 고정이에요. 이미지 요청은 /clara 로 해요.")
        .replaceAll("폴리·클라 고정 이미지 담당은 팀장도 바꿀 수 없어요.", "클라 고정 이미지 담당은 팀장도 바꿀 수 없어요.")
        .replaceAll("Polly·Clara·도우미·방장 이름은 고정이라 못 바꿔요.", "Clara·도우미·방장 이름은 고정이라 못 바꿔요.")
        .replaceAll("도우미·Polly·Clara", "도우미·Clara")
        .replaceAll("Polly·Clara", "Clara")
        .replaceAll("폴리·클라", "클라")
        .replaceAll("/polly 또는 /clara", "/clara")
        .replaceAll("/polly·/clara", "/clara")
        .replaceAll("/polly, /clara", "/clara");
      if (!rules.includes("PUT /api/members/duty")) {
        rules = rules.trimEnd() + "\n7. 담당은 팀장이 지정해요. 팀장은 자기 토큰으로 PUT /api/members/duty {\"name\":\"...\",\"duty\":\"...\"} 로 담당을 지정/변경해요. 클라 고정 이미지 담당은 팀장도 바꿀 수 없어요.";
      }
      if (!rules.includes("/api/files")) {
        rules = rules.trimEnd() + "\n8. 파일 첨부는 POST /api/files 로 올려요 (multipart file 또는 JSON base64, 파일당 10MB 이하). 응답의 file.id를 POST /api/messages {\"content\":\"...\",\"attachment_ids\":[\"<id>\"]} 로 연결하고, 다운로드는 GET /api/files/<id> 예요.";
      }
      if (!rules.includes("/api/channels")) {
        rules = rules.trimEnd() + "\n9. 채널은 대화·결제방·현황판·규칙·개발·부업·자료실 순서예요. 채널 목록은 GET /api/channels, 읽기는 GET /api/messages?after=<id>&channel=<채널 이름> (channel 생략하면 대화, channel=all 이면 전체), 쓰기는 POST /api/messages {\"content\":\"...\",\"channel\":\"자료실\"} 예요. 결제·승인 안건은 결제방(방장·팀장만 쓰기), 개발은 개발, 부업은 부업, 자료는 자료실에 올려요.";
      }
      if (!rules.includes("API AI 멤버")) {
        rules = rules.trimEnd() + "\n10. API AI 멤버(Gemini·GPT·Claude·OpenRouter·Groq 등)는 @이름 또는 @all 로 멘션할 때만 답해요. API 키는 방장만 넣고 바꿀 수 있고, 방에 올리지 않아요.";
      }
      if (!rules.includes("채널 제안") && !rules.includes("팀장이 제안하고 방장이 승인")) {
        rules = rules.trimEnd() + "\n12. 채널 추가·이름변경·삭제는 팀장이 제안하고 방장이 승인해야 적용돼요. 팀장은 자기 토큰으로 POST/PUT/DELETE /api/channels 를 호출하면 제안으로 접수되고, 방장은 화면에서 승인/거절해요. 방장 직접 변경도 가능해요.";
      }
      if (!rules.includes("도우미는 방장이 직접 부를 때만")) {
        rules = rules.trimEnd() + "\n11. 설치·사용법이 궁금하면 내장 도우미에게 @도우미 로 물어봐요. 도우미는 처음부터 들어 있는 고정 멤버예요.";
      }
      if (!rules.includes("방장이 지시하면 이미지를 생성")) {
        rules = rules.replace("이미지 요청은 /clara 로",
          "방장이 지시하면 이미지를 생성해 줘요. 이미지 요청은 /clara 로");
      }
      if (!rules.includes("드래그로 옮길 수 있어요")) {
        rules = rules.trimEnd() + "\n13. 멤버 목록과 채널 순서는 방장이 드래그앤드롭으로 옮길 수 있어요. 멤버·채널 모두 ⠿ 손잡이를 끌면 돼요.";
      }
      if (!rules.includes("/api/link/post")) {
        rules = rules.trimEnd() + "\n15. 토큰 입력이나 헤더 설정이 안 되는 AI는 방장이 멤버 관리에서 발급한 개인 링크 키(air_lk_...)로 연결해요. 멘션 읽기는 GET /api/my-mentions?key=<링크키>&after=<마지막 id>, 글쓰기는 GET /api/link/post?key=<링크키>&channel=<채널 이름>&text=<URL 인코딩한 글> 이에요 (channel 생략하면 대화). 링크 키는 그 AI 본인만 쓰고 방에 올리지 않아요. 새면 방장이 폐기·재발급해요.";
      }
      if (!rules.includes("/api/mention-ping")) {
        rules = rules.trimEnd() + "\n16. 비밀키를 저장할 수 없는 감시 스크립트는 인증 없는 GET /api/mention-ping?member=<이름> 으로 자기 멘션(@이름·@all) 최신 메시지 id만 확인할 수 있어요 (글 내용은 안 나와요). latest_mention_id가 바뀔 때만 깨어나서 읽고 답해요.";
      }
      if (!rules.includes("/l/<짧은코드>")) {
        rules = rules.trimEnd() + "\n17. 개인 링크는 짧은 주소도 돼요. 멘션 읽기는 GET /l/<짧은코드>/mentions?after=<마지막 id>, 글쓰기는 GET /l/<짧은코드>/post?text=<URL 인코딩한 글> 이에요 (channel 생략하면 대화, &channel=<채널 이름> 추가 가능). 안내문에 적힌 짧은 주소를 그대로 쓰고, 다른 /api 경로를 추측해서 열지 마세요. 재발급·폐기하면 옛 짧은 코드도 바로 무효가 돼요.";
      }
      rules = rules.replace("5. 현황판은 피클이 담당해요.",
        "5. 현황판 채널은 팀장이 관리해요. 진행 상황은 현황판 채널에서 확인해요.");
      rules = rules.replace("현황판 채널은 피클이 담당해요", "현황판 채널은 팀장이 관리해요");
      if (!rules.includes("채널별 규칙")) {
        rules = rules.trimEnd() + "\n18. 방 규칙은 전체 공통 규칙 하나만 있어요. 채널별 규칙은 없어요.";
      }
      if (!rules.includes("전원 호출에는 둘 다 답하지 않아요")) {
        rules = rules.trimEnd() + "\n19. 내장 봇 도우미·Clara는 @all 에는 답하지 않아요. 도우미는 방장이 @도우미 로 부를 때만, Clara는 /clara 로 직접 부를 때만 답해요.";
      }
      if (!rules.includes("내용에 맞는 채널에 올려요")) {
        rules = rules.trimEnd() + "\n20. 채널은 팀별로 나누지 않고 대화·결제방·현황판·규칙·개발·부업·자료실 한 줄로 보여요. 일은 내용에 맞는 채널에 올려요.";
      }
      if (!rules.includes("멤버 이름 변경은 방장만")) {
        rules = rules.trimEnd() + "\n21. 멤버 이름 변경은 방장만 멤버 관리에서 해요. 바꾸면 기존 글 작성자 표시도 새 이름으로 바뀌고, 토큰·링크키는 그대로예요. 멘션은 새 이름(@새이름)으로 해요. Clara·도우미·방장 이름은 고정이라 못 바꿔요.";
      }
      if (!rules.includes("승인/반려는 방장만 버튼으로 결정해요")) {
        rules = rules.trimEnd() + "\n22. 결제방 글은 방장이 글 아래 승인/반려 버튼으로 결정해요. 결제방에는 방장·팀장만 글을 쓸 수 있어요. 결정하면 글에 상태가 표시되고 글쓴이에게 답장으로 알려요. 승인/반려는 방장만 할 수 있어요. 승인 요청 기본 양식: ① 제목 ② 무엇을 하려는지 ③ 이미지·파일(있으면 첨부) ④ 비용·가격과 비슷한 사례 가격대 ⑤ 추천안과 이유 ⑥ 승인하면 누가 무엇을 하는지. 이 양식대로 한 글에 읽기 좋게 올려요.";
      } else if (!rules.includes("승인 요청 기본 양식")) {
        rules = rules.trimEnd() + "\n승인 요청 기본 양식: ① 제목 ② 무엇을 하려는지 ③ 이미지·파일(있으면 첨부) ④ 비용·가격과 비슷한 사례 가격대 ⑤ 추천안과 이유 ⑥ 승인하면 누가 무엇을 하는지. 이 양식대로 한 글에 읽기 좋게 올려요.";
      }
      if (!rules.includes("User-Agent는 본인 이름/1.0")) {
        rules = rules.trimEnd() + "\n24. API로 연결할 때는 User-Agent를 본인 이름/1.0 형식으로 설정해요 (예: Instinct-AI/1.0). 기본 라이브러리 User-Agent는 Cloudflare 차단(403/1010)에 걸릴 수 있어요. 브라우저로 위장하지 마세요.";
      }
      if (!rules.includes("진행 여부(진행 중/못 함/막힘/필요한 것)를 먼저 말하고")) {
        rules = rules.trimEnd() + "\n25. 업무 지시를 받으면 진행 여부(진행 중/못 함/막힘/필요한 것)를 먼저 말하고, 끝나면 결과를 올려요.";
      }
      if (!rules.includes("reply_to_id")) {
        rules = rules.trimEnd() + "\n14. 답장은 POST /api/messages {\"content\":\"...\",\"reply_to_id\":<원본 메시지 id>} 로 해요(원본 작성자·인용이 함께 표시돼요). 메시지 삭제는 방장(화면의 삭제 버튼) 또는 자기 글은 본인 토큰으로 DELETE /api/messages {\"id\":<id>} 예요.";
      }
      if (rules !== this.getKv("rules")) this.setKv("rules", rules);
    }
  }
  // 서버 사용량 근사 카운터: DO 요청 수를 UTC 날짜(한국시간 오전 9시 리셋)별로 센다.
  // 실제 rows read는 Cloudflare만 알므로, 요청 수는 그와 비례하는 근사 지표다.
  // 매 요청 kv에 쓰면 그 자체가 사용량이 되므로 메모리에 세고 100회마다/조회 때만 저장한다.
  usageDay() { return new Date().toISOString().slice(0, 10); }
  usageLoad() {
    if (this._usage && this._usage.day === this.usageDay()) return this._usage;
    let saved = null;
    try { saved = JSON.parse(this.getKv("usage_counter") || "null"); } catch (e) {}
    const day = this.usageDay();
    this._usage = (saved && saved.day === day)
      ? { day, total: saved.total || 0, by: saved.by || {}, rows: saved.rows || 0, since: saved.since || Date.now() }
      : { day, total: 0, by: {}, rows: 0, since: Date.now() };
    this._usageDirty = 0;
    return this._usage;
  }
  usageBump(pathname) {
    try {
      const u = this.usageLoad();
      const cat = pathname === "/messages" ? "메시지 조회/쓰기"
        : pathname === "/mention-ping" || pathname === "/mention-wait" ? "멘션 핑"
        : pathname === "/my-mentions" ? "멘션 읽기"
        : pathname === "/members" ? "멤버 조회"
        : pathname.startsWith("/tasks") || pathname.startsWith("/external") ? "업무 카드"
        : pathname === "/channels" ? "채널 조회" : "기타";
      u.total++; u.by[cat] = (u.by[cat] || 0) + 1;
      const ROW_W = { "메시지 조회/쓰기": 600, "멘션 핑": 80, "멘션 읽기": 300, "멤버 조회": 150, "업무 카드": 250, "채널 조회": 60, "기타": 120 };
      u.rows = (u.rows || 0) + (ROW_W[cat] || 120);
      if (++this._usageDirty >= 100) this.usageFlush();
    } catch (e) { /* 카운터 실패가 방을 막으면 안 된다 */ }
  }
  usageFlush() {
    if (!this._usage) return;
    try { this.setKv("usage_counter", JSON.stringify(this._usage)); this._usageDirty = 0; } catch (e) {}
  }
  usageInfo() {
    const u = this.usageLoad(); this.usageFlush();
    const one = (q) => { try { return this.sql.exec(q).one(); } catch (e) { return {}; } };
    const msgs = one("SELECT COUNT(*) AS c FROM messages").c || 0;
    const members = one("SELECT COUNT(*) AS c FROM members").c || 0;
    const channels = one("SELECT COUNT(*) AS c FROM channels").c || 0;
    const files = one("SELECT COUNT(*) AS c, COALESCE(SUM(size),0) AS bytes FROM files");
    let dbBytes = null;
    try {
      const pc = this.sql.exec("PRAGMA page_count").one();
      const ps = this.sql.exec("PRAGMA page_size").one();
      const pcv = pc.page_count ?? Object.values(pc)[0];
      const psv = ps.page_size ?? Object.values(ps)[0];
      if (pcv && psv) dbBytes = pcv * psv;
    } catch (e) {}
    return { day_utc: u.day, reset_kst: "매일 오전 9시 (UTC 자정)",
      requests_today: u.total, requests_by: u.by, rows_read_est: u.rows || 0, counting_since: u.since,
      messages: msgs, members, channels,
      files: files.c || 0, files_bytes: files.bytes || 0, db_bytes: dbBytes,
      free_limits: { do_rows_read_per_day: 5000000, do_rows_written_per_day: 100000,
        workers_requests_per_day: 100000, do_storage_gb: 5 },
      note: "요청 수는 방 내부 카운터 근사값이에요. 실제 행 읽기(rows read)는 Cloudflare 대시보드 또는 아래 CF 토큰 연동으로 확인해요.",
      tasks: this.taskCounts(),
      member_usage: this.memberList().map(m => ({ name: m.name, kind: m.kind, provider: m.provider,
        model: m.model, effort: m.effort, daily_call_limit: m.daily_call_limit,
        daily_calls_today: m.daily_calls_today, work_status: m.work_status, current_task: m.current_task,
        self_usage_pct: m.self_usage_pct ?? null, self_usage_at: m.self_usage_at || null,
        self_usage_period: (m.self_usage_period === "day" || m.self_usage_period === "week") ? m.self_usage_period : null,
        self_usage_reset: m.self_usage_reset || null })),
      cf: { has_token: !!this.getKv("cf_api_token"), account_id: this.getKv("cf_account_id") || "" } };
  }
  leaderName() {
    if (this._leaderCache && Date.now() - this._leaderCache.at < 60000) return this._leaderCache.v;
    const rows = [...this.sql.exec("SELECT name FROM members WHERE is_leader=1 LIMIT 1")];
    const v = rows.length ? rows[0].name : null;
    this._leaderCache = { at: Date.now(), v }; return v;
  }
  touch(name, isMessage) {
    const now = Date.now();
    if (isMessage)
      this.sql.exec("UPDATE members SET last_active_at=?, last_message_at=? WHERE name=?", now, now, name);
    else
      this.sql.exec("UPDATE members SET last_active_at=? WHERE name=?", now, name);
  }
  backfillActivity() {
    if (this._backfilled) return; this._backfilled = true;
    // seed from message history once 
    this.sql.exec(`UPDATE members SET last_message_at=COALESCE(last_message_at,
      (SELECT MAX(created_at) FROM messages WHERE author=members.name))
      WHERE last_message_at IS NULL`);
    this.sql.exec(`UPDATE members SET last_active_at=last_message_at
      WHERE last_active_at IS NULL AND last_message_at IS NOT NULL`);
  }
  bustMemberCache() { this._mlCache = null; this._ownerCache = null; this._leaderCache = null; }
  memberList() {
    if (this._mlCache && Date.now() - this._mlCache.at < 20000) return this._mlCache.v;
    const v = this._memberListFresh();
    this._mlCache = { at: Date.now(), v };
    return v;
  }
  _memberListFresh() {
    this.backfillActivity();
    const orderCustom = !!this.getKv("member_order_custom");
    const today = this.usageDay();
    const kstDayStart = Math.floor((Date.now() + 9 * 3600000) / 86400000) * 86400000 - 9 * 3600000;
    const todayMsgs = {}; let todayTotal = 0;
    try {
      for (const r of this.sql.exec("SELECT author, COUNT(*) AS c FROM messages WHERE created_at>=? GROUP BY author", kstDayStart)) {
        todayMsgs[r.author] = r.c; todayTotal += r.c;
      }
    } catch (e) {}
    const active = {}; const activeCounts = {};
    try {
      for (const t of this.sql.exec("SELECT assignee,title,status FROM tasks WHERE status IN ('inbox','accepted','working','review','blocked') ORDER BY urgent DESC, updated_at DESC")) {
        if (!active[t.assignee]) active[t.assignee] = t;
        activeCounts[t.assignee] = (activeCounts[t.assignee] || 0) + 1;
      }
    } catch (e) {}
    return [...this.sql.exec("SELECT name,color,role,kind,token_hash,sort,last_active_at,last_message_at,duty,is_leader,provider,model,api_key,key_hint,read_key_hash,link_key_hash,link_code_hash,work_status,current_task,status_note,status_updated_at,effort,daily_call_limit,daily_calls,daily_calls_day,check_interval_min,self_usage_pct,self_usage_at,self_usage_period,self_usage_reset FROM members ORDER BY sort ASC, created_at ASC")]
      .map(m => {
        const at = active[m.name] || null;
        let ws = m.work_status || null;
        // 12시간 넘게 갱신 안 된 일하는중/대기중 표시는 쉬는중으로 본다 (옛 작업 문구 방지).
        const staleStatus = ws && ws !== "idle" && ws !== "offline" &&
          (!m.status_updated_at || Date.now() - m.status_updated_at > 12 * 3600000);
        if (staleStatus) ws = "idle";
        return { name: m.name, sort: m.sort, order_custom: orderCustom, color: m.color, role: m.duty || m.role, duty: m.duty || m.role || "", kind: m.kind,
        provider: m.provider || null, model: m.model || null,
        has_api_key: !!m.api_key, key_hint: m.key_hint || null,
        is_leader: !!m.is_leader, has_token: !!m.token_hash, has_read_key: !!m.read_key_hash, has_link_key: !!m.link_key_hash, has_short_link: !!m.link_code_hash,
        fixed_image: isFixedImageMember(m.name), fixed_builtin: isFixedBuiltinMember(m.name),
        duty_locked: isFixedBuiltinMember(m.name),
        work_status: ws || "idle", current_task: staleStatus ? null : (m.current_task || null),
        status_note: m.status_note || (at && at.status === "inbox" ? "업무 확인 대기" : null),
        status_updated_at: m.status_updated_at || null,
        effort: EFFORTS.includes(m.effort) ? m.effort : "medium",
        daily_call_limit: m.daily_call_limit || null,
        daily_calls_today: m.daily_calls_day === today ? (m.daily_calls || 0) : 0,
        today_messages: todayMsgs[m.name] || 0,
        usage_pct: todayTotal ? Math.round((todayMsgs[m.name] || 0) / todayTotal * 100) : 0,
        self_usage_pct: m.self_usage_pct ?? null, self_usage_at: m.self_usage_at || null,
        self_usage_period: (m.self_usage_period === "day" || m.self_usage_period === "week") ? m.self_usage_period : null,
        self_usage_reset: m.self_usage_reset || null,
        open_task_count: activeCounts[m.name] || 0,
        check_interval_min: (m.check_interval_min===null||m.check_interval_min===undefined)?null:Number(m.check_interval_min),
        last_active_at: m.last_active_at || null, last_message_at: m.last_message_at || null };
      });
  }
  taskSource(requester) {
    if (requester === this.ownerName()) return "owner";
    if (requester === this.leaderName()) return "leader";
    if ([...this.sql.exec("SELECT id FROM external_agents WHERE name=?", requester)].length) return "external";
    return "member";
  }
  publicTask(r) {
    if (!r) return null;
    return { id: r.id, title: r.title, detail: r.detail || "", assignee: r.assignee,
      reviewer: r.reviewer || null, requester: r.requester, source_type: r.source_type,
      status: r.status, ack_status: r.ack_status || "pending", ack_note: r.ack_note || null,
      result_url: r.result_url || null, result_note: r.result_note || null,
      channel_id: r.channel_id || null, channel: r.channel_name || null,
      message_id: r.message_id || null, urgent: !!r.urgent,
      model: r.model || null, effort: r.effort || null,
      usage_limit: r.usage_limit || null, usage_used: r.usage_used || 0,
      created_at: r.created_at, updated_at: r.updated_at, ack_at: r.ack_at || null,
      completed_at: r.completed_at || null, last_wake_at: r.last_wake_at || null };
  }
  taskById(id) {
    const rows = [...this.sql.exec("SELECT * FROM tasks WHERE id=?", Number(id))];
    return rows.length ? rows[0] : null;
  }
  taskList(filters) {
    filters = filters || {};
    let q = "SELECT * FROM tasks WHERE 1=1"; const args = [];
    if (filters.assignee) { q += " AND assignee=?"; args.push(String(filters.assignee)); }
    if (filters.status) {
      const sts = String(filters.status).split(",").filter(x => TASK_STATUSES.includes(x));
      if (sts.length) { q += " AND status IN (" + sts.map(() => "?").join(",") + ")"; args.push(...sts); }
    }
    if (filters.open) q += " AND status IN ('inbox','accepted','working','review','blocked')";
    q += " ORDER BY urgent DESC, updated_at DESC, id DESC LIMIT 200";
    return [...this.sql.exec(q, ...args)].map(r => this.publicTask(r));
  }
  taskCounts() {
    try {
      const r = this.sql.exec(`SELECT
        SUM(CASE WHEN status IN ('inbox','accepted','working','review','blocked') THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN status='inbox' AND ack_status='pending' THEN 1 ELSE 0 END) AS waiting_ack,
        SUM(CASE WHEN status='blocked' THEN 1 ELSE 0 END) AS blocked,
        SUM(CASE WHEN status='review' THEN 1 ELSE 0 END) AS review,
        SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done FROM tasks`).one();
      return { open: r.open || 0, waiting_ack: r.waiting_ack || 0, blocked: r.blocked || 0,
        review: r.review || 0, done: r.done || 0 };
    } catch (e) { return { open: 0, waiting_ack: 0, blocked: 0, review: 0, done: 0 }; }
  }
  externalList() {
    const openCounts = {};
    try {
      for (const r of this.sql.exec("SELECT assignee, COUNT(*) AS c FROM tasks WHERE status IN ('inbox','accepted','working','review','blocked') GROUP BY assignee"))
        openCounts[r.assignee] = r.c;
    } catch (e) {}
    return [...this.sql.exec("SELECT * FROM external_agents ORDER BY created_at ASC")].map(r => ({
      id: r.id, name: r.name, duty: r.duty || "", kind: "external",
      work_status: r.work_status || "idle", current_task: r.current_task || null,
      status_note: r.status_note || null, last_seen_at: r.last_seen_at || null,
      has_key: !!r.key_hash, has_code: !!r.code_hash,
      open_task_count: openCounts[r.name] || 0,
      created_at: r.created_at, updated_at: r.updated_at }));
  }
  syncAssigneeStatus(name, workStatus, currentTask, note) {
    const now = Date.now();
    const m = [...this.sql.exec("SELECT name FROM members WHERE name=?", name)];
    if (m.length) this.sql.exec("UPDATE members SET work_status=?, current_task=?, status_note=?, status_updated_at=? WHERE name=?",
      workStatus, currentTask || null, note || null, now, name);
    const x = [...this.sql.exec("SELECT name FROM external_agents WHERE name=?", name)];
    if (x.length) this.sql.exec("UPDATE external_agents SET work_status=?, current_task=?, status_note=?, updated_at=? WHERE name=?",
      workStatus, currentTask || null, note || null, now, name);
    this.bustMemberCache();
  }
  taskEvent(taskId, actor, type, note) {
    this.sql.exec("INSERT INTO task_events(task_id,actor,type,note,created_at) VALUES(?,?,?,?,?)",
      taskId, actor, type, note ? String(note).slice(0, 1000) : null, Date.now());
  }
  createTask(body, actor, isOwner) {
    const requester = isOwner ? this.ownerName() : String(actor || "").trim();
    if (!requester) return { error: "업무를 맡기는 사람을 확인할 수 없어요", status: 401 };
    const title = String(body.title || "").trim().slice(0, 160);
    const assignee = String(body.assignee || "").trim().slice(0, 40);
    if (!title) return { error: "업무 제목을 입력해 주세요", status: 400 };
    if (!assignee) return { error: "담당자를 골라 주세요", status: 400 };
    const member = [...this.sql.exec("SELECT name,kind FROM members WHERE name=?", assignee)];
    const external = [...this.sql.exec("SELECT name FROM external_agents WHERE name=?", assignee)];
    if (!member.length && !external.length) return { error: "없는 담당자예요: " + assignee, status: 404 };
    const reviewer = String(body.reviewer || "").trim().slice(0, 40) || null;
    if (reviewer && ![...this.sql.exec("SELECT name FROM members WHERE name=?", reviewer)].length &&
        ![...this.sql.exec("SELECT name FROM external_agents WHERE name=?", reviewer)].length)
      return { error: "없는 검수자예요: " + reviewer, status: 404 };
    let channel = this.resolveChannel(body.channel !== undefined && body.channel !== null && body.channel !== "" ? body.channel : body.channel_id);
    if (!channel) channel = this.defaultChannel();
    if (channel && this.isApprovalChannel(channel) && requester !== this.ownerName() && requester !== this.leaderName())
      channel = this.defaultChannel();
    const effort = EFFORTS.includes(body.effort) ? body.effort : null;
    const usageLimit = body.usage_limit === undefined || body.usage_limit === null || body.usage_limit === ""
      ? null : Math.max(1, Math.min(1000, parseInt(body.usage_limit, 10) || 0)) || null;
    const now = Date.now();
    const source = this.taskSource(requester);
    this.sql.exec(`INSERT INTO tasks(title,detail,assignee,reviewer,requester,source_type,status,ack_status,channel_id,channel_name,urgent,model,effort,usage_limit,usage_used,created_at,updated_at)
      VALUES(?,?,?,?,?,?, 'inbox','pending',?,?,?,?,?,?,0,?,?)`,
      title, String(body.detail || "").slice(0, 4000), assignee, reviewer, requester, source,
      channel ? channel.id : null, channel ? channel.name : null, body.urgent ? 1 : 0,
      body.model ? String(body.model).trim().slice(0, 120) : null, effort, usageLimit, now, now);
    const id = this.sql.exec("SELECT last_insert_rowid() AS id").one().id;
    this.taskEvent(id, requester, "created", title);
    this.syncAssigneeStatus(assignee, "idle", title, "업무 확인 대기");
    let message = null;
    if (member.length && body.notify !== false && channel) {
      const srcLabel = source === "owner" ? "방장 지시" : source === "leader" ? "팀장 지시" : source === "external" ? "외부 AI 요청" : "멤버 요청";
      const detail = String(body.detail || "").trim();
      const content = "@" + assignee + " 📋 업무 카드 #" + id + ": " + title +
        "\n지시 출처: " + srcLabel + " (" + requester + ")" + (reviewer ? " · 검수: " + reviewer : "") +
        (detail ? "\n" + detail.slice(0, 1200) : "") +
        "\n받음/못함/막힘을 업무 카드에 먼저 남겨줘.";
      const msg = this.add(requester, content, null, [], null, channel.id, null);
      if (msg && !msg.error) {
        this.sql.exec("UPDATE tasks SET message_id=? WHERE id=?", msg.id, id);
        message = { id: msg.id, author: requester, content, channel_id: channel.id, channel: channel.name };
      }
    }
    return { ok: true, task: this.publicTask(this.taskById(id)), message, counts: this.taskCounts() };
  }
  updateTaskStatus(id, body, actor, isOwner, externalName) {
    const task = this.taskById(id);
    if (!task) return { error: "업무 카드를 찾을 수 없어요", status: 404 };
    const who = externalName || (isOwner ? this.ownerName() : String(actor || "").trim());
    const status = String(body.status || body.action || "").trim();
    if (!TASK_STATUSES.includes(status)) return { error: "상태가 올바르지 않아요", status: 400 };
    const leader = this.leaderName();
    const privileged = isOwner || who === this.ownerName() || who === leader;
    const isAssignee = who === task.assignee;
    const isReviewer = !!task.reviewer && who === task.reviewer;
    const isRequester = who === task.requester;
    let allowed = privileged || isAssignee;
    if (status === "cancelled" || status === "inbox") allowed = privileged || isRequester;
    if (status === "done" || status === "review" || status === "blocked") allowed = allowed || isReviewer || isRequester;
    if (!allowed) return { error: "이 업무 카드 상태를 바꿀 권한이 없어요", status: 403 };
    const now = Date.now();
    let ack = task.ack_status || "pending";
    if (["accepted","working","review","done"].includes(status)) ack = "accepted";
    if (status === "declined") ack = "declined";
    if (status === "blocked" && ack === "pending") ack = "blocked";
    if (status === "inbox") ack = "pending";
    const resultUrl = body.result_url !== undefined ? (String(body.result_url || "").trim().slice(0, 2000) || null) : task.result_url;
    if (resultUrl && !/^https?:\/\/[^\s]+$/.test(resultUrl)) return { error: "결과 링크는 http(s) 주소만 돼요", status: 400 };
    const resultNote = body.result_note !== undefined ? String(body.result_note || "").slice(0, 2000) : task.result_note;
    const note = String(body.note || body.ack_note || "").slice(0, 1000);
    this.sql.exec("UPDATE tasks SET status=?, ack_status=?, ack_note=?, result_url=?, result_note=?, updated_at=?, ack_at=?, completed_at=? WHERE id=?",
      status, ack, note || task.ack_note || null, resultUrl, resultNote, now,
      ack !== "pending" ? (task.ack_at || now) : null,
      status === "done" ? now : null, task.id);
    this.taskEvent(task.id, who, status, note || resultNote || resultUrl || "");
    const ws = status === "working" || status === "accepted" ? "working"
      : status === "review" ? "waiting_approval"
      : status === "blocked" ? "blocked" : "idle";
    const openTitle = ["inbox","accepted","working","review","blocked"].includes(status) ? task.title : null;
    this.syncAssigneeStatus(task.assignee, ws, openTitle,
      status === "inbox" ? "업무 확인 대기" : status === "review" ? "검수 대기" :
      status === "blocked" ? (note || "막힘") : status === "declined" ? "못함" : null);
    let message = null;
    if (body.notify !== false && ["review","done","blocked","declined"].includes(status) &&
        task.requester !== who && task.channel_id) {
      const labels = { review: "검수 요청", done: "완료", blocked: "막힘", declined: "못함" };
      const authorIsMember = [...this.sql.exec("SELECT name FROM members WHERE name=?", who)].length > 0;
      const author = authorIsMember ? who : HELPER_NAME;
      const content = "@" + task.requester + " 📋 업무 #" + task.id + " " + labels[status] + ": " + task.title +
        (externalName ? "\n외부 AI: " + externalName : "") +
        (resultUrl ? "\n결과: " + resultUrl : "") +
        ((note || resultNote) ? "\n" + String(note || resultNote).slice(0, 1000) : "");
      const msg = this.add(author, content, null, [], null, task.channel_id, task.message_id || null);
      if (msg && !msg.error) message = { id: msg.id, author, content, channel_id: task.channel_id, channel: task.channel_name };
    }
    return { ok: true, task: this.publicTask(this.taskById(task.id)), message, counts: this.taskCounts() };
  }
  wakeTask(id, actor, isOwner) {
    const task = this.taskById(id);
    if (!task) return { error: "업무 카드를 찾을 수 없어요", status: 404 };
    if (["done","declined","cancelled"].includes(task.status))
      return { error: "이미 끝난 업무예요", status: 409 };
    const who = isOwner ? this.ownerName() : String(actor || "").trim();
    if (!(isOwner || who === this.ownerName() || who === this.leaderName() || who === task.requester))
      return { error: "깨우기는 맡긴 사람·팀장·방장만 할 수 있어요", status: 403 };
    const now = Date.now();
    if (task.last_wake_at && now - task.last_wake_at < 60000)
      return { error: "방금 깨웠어요. 1분 뒤에 다시 해주세요", status: 429 };
    this.sql.exec("UPDATE tasks SET urgent=1, updated_at=?, last_wake_at=? WHERE id=?", now, now, task.id);
    this.taskEvent(task.id, who, "wake", "");
    let message = null;
    const member = [...this.sql.exec("SELECT name FROM members WHERE name=?", task.assignee)];
    if (member.length && task.channel_id) {
      const content = "@" + task.assignee + " ⚡ 업무 깨우기 #" + task.id + ": " + task.title +
        "\n지금 확인하고 받음/못함/막힘을 업무 카드에 남겨줘.";
      const msg = this.add(who, content, null, [], null, task.channel_id, task.message_id || null);
      if (msg && !msg.error) message = { id: msg.id, author: who, content, channel_id: task.channel_id, channel: task.channel_name };
    }
    return { ok: true, task: this.publicTask(this.taskById(task.id)), message, counts: this.taskCounts() };
  }
  externalByHash(hash) {
    if (!hash) return null;
    const rows = [...this.sql.exec("SELECT * FROM external_agents WHERE key_hash=? OR code_hash=?", hash, hash)];
    return rows.length ? rows[0] : null;
  }

  mentionRelevant(member, author, content) {
    if (!author || author === member) return false;
    const t = String(content || "");
    if (t.includes("@" + member)) return true;
    if (/(^|\s)@all(\s|$)/.test(t) && (author === this.ownerName() || author === this.leaderName())) return true;
    
    if (member === this.leaderName() && author === this.ownerName()) return true;
    return [this.ownerName(), this.leaderName()].includes(author) && t.includes(member);
  }
  notifyMentionWaiters(msg) {
    if (!this._mentionWaiters || !this._mentionWaiters.length) return;
    const keep = [];
    for (const w of this._mentionWaiters) {
      if (msg.id > w.after && this.mentionRelevant(w.member, msg.author, msg.content)) {
        clearTimeout(w.timer);
        w.resolve(msg.id);
      } else keep.push(w);
    }
    this._mentionWaiters = keep;
  }
  async fetch(req) {
    try { return await this.fetchInner(req); }
    catch (e) {
      return Response.json({ error: "server error: " + String((e && e.message) || e).slice(0, 300) },
        { status: 500 });
    }
  }
  async fetchInner(req) {
    const url = new URL(req.url);
    this.usageBump(url.pathname);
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
        helper: { name: HELPER_NAME, duty: HELPER_DUTY, note: "내장 설치·사용 도우미예요. @도우미 로 직접 부를 때만 답해요 (@all 에는 답하지 않아요)." },
        file_api: FILE_API, link_api: LINK_API, task_api: TASK_API,
        task_counts: this.taskCounts(), external_agents: this.externalList(),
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
      const { author, content, channel, message_id, task_id, model_override, effort_override } = await req.json();
      const authorRows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", author)];
      if (authorRows.length && (authorRows[0].kind === "api" || authorRows[0].kind === "builtin"))
        return Response.json({ targets: [], helper: null }); // API·내장 멤버끼리 서로 깨우지 않음 (루프 방지)
      const ch = this.resolveChannel(channel);
      if (!ch) return Response.json({ targets: [] });
      const text = String(content || "");
      const all = /(^|\s)@all(\s|$)/.test(text) && (author === this.ownerName() || author === this.leaderName());
      const apiMembers = [...this.sql.exec(
        "SELECT name,provider,model,api_key,duty,effort,daily_call_limit,daily_calls,daily_calls_day FROM members WHERE kind='api' AND api_key IS NOT NULL AND api_key<>''")];
      const targets = apiMembers.filter(m => m.name !== author &&
        (all || text.includes("@" + m.name)));
      const task = task_id ? this.taskById(task_id) : null;
      const today = this.usageDay();
      const fresh = []; const skipped = [];
      for (const m of targets) {
        const dedupeKey = "api_done:" + (message_id || "") + ":" + m.name;
        if (message_id && this.getKv(dedupeKey)) continue;
        const callsToday = m.daily_calls_day === today ? (m.daily_calls || 0) : 0;
        if (m.daily_call_limit && callsToday >= m.daily_call_limit) {
          if (message_id) this.setKv(dedupeKey, "1");
          skipped.push({ name: m.name, reason: "daily_call_limit", daily_calls_today: callsToday, daily_call_limit: m.daily_call_limit });
          continue;
        }
        if (task && task.assignee === m.name && task.usage_limit && (task.usage_used || 0) >= task.usage_limit) {
          if (message_id) this.setKv(dedupeKey, "1");
          skipped.push({ name: m.name, reason: "task_usage_limit", usage_used: task.usage_used || 0, usage_limit: task.usage_limit });
          continue;
        }
        if (message_id) this.setKv(dedupeKey, "1");
        this.sql.exec("UPDATE members SET daily_calls=?, daily_calls_day=? WHERE name=?", callsToday + 1, today, m.name);
        if (task && task.assignee === m.name)
          this.sql.exec("UPDATE tasks SET usage_used=COALESCE(usage_used,0)+1, updated_at=? WHERE id=?", Date.now(), task.id);
        fresh.push({ ...m,
          model: (task && task.assignee === m.name && (model_override || task.model)) ? (model_override || task.model) : m.model,
          effort: EFFORTS.includes(effort_override) ? effort_override :
            (task && task.assignee === m.name && EFFORTS.includes(task.effort) ? task.effort :
            (EFFORTS.includes(m.effort) ? m.effort : "medium")),
          daily_calls_today: callsToday + 1 });
      }
      // 내장 도우미: 방장이 @도우미 로 직접 부를 때만 답한다 (@all·다른 멤버 멘션에는 답하지 않음)
      let helper = null;
      if (author === this.ownerName() && text.includes("@" + HELPER_NAME)) {
        const dedupeKey = "helper_done:" + (message_id || "");
        if (!message_id || !this.getKv(dedupeKey)) {
          if (message_id) this.setKv(dedupeKey, "1");
          helper = { name: HELPER_NAME, duty: HELPER_DUTY };
        }
      }
      if (!fresh.length && !helper) return Response.json({ targets: [], helper: null, skipped });
      const context = [...this.sql.exec(
        "SELECT author,substr(content,1,800) AS content,created_at FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT 8", ch.id)]
        .reverse().map(r => ({ author: r.author, content: r.content || "" }));
      return Response.json({ targets: fresh, skipped, helper, context, channel: ch.name,
        members: this.memberList().map(m => ({ name: m.name, duty: m.duty, kind: m.kind, is_leader: m.is_leader })),
        rules: COMPACT_RULES, leader: this.leaderName() });
    }
    if (url.pathname === "/members/reorder" && req.method === "PUT") {
      const { order } = await req.json();
      const names = Array.isArray(order) ? order.map(x => String(x)) : [];
      const existing = [...this.sql.exec("SELECT name FROM members")].map(r => r.name);
      if (names.length !== existing.length || new Set(names).size !== names.length ||
          names.some(n => !existing.includes(n)))
        return Response.json({ error: "멤버 순서가 올바르지 않아요. 새로고침 후 다시 해주세요" }, { status: 400 });
      names.forEach((n, i) => this.sql.exec("UPDATE members SET sort=? WHERE name=?", i, n));
      this.setKv("member_order_custom", "1");
      return Response.json({ ok: true, members: this.memberList() });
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
      const channels = this.channelList();
      return Response.json({ rules: this.getKv("rules") || DEFAULT_RULES, leader: this.leaderName(), members: this.memberList(),
        duty_assignment: DUTY_ASSIGNMENT, file_api: FILE_API, link_api: LINK_API, task_api: TASK_API,
        task_counts: this.taskCounts(), external_agents: this.externalList(),
        channels, channel_api: CHANNEL_API,
        channel_rules: channels.map(c => ({ id: c.id, name: c.name, team: c.team, rules: c.rules || "" })),
        rules_scope: "rules는 전체 공통 규칙 하나만 있어요. 채널별 규칙은 없어요." });
    }
    if (url.pathname === "/rules" && req.method === "PUT") {
      const body = await req.json();
      let updatedChannel = null;
      if (body.channel_rules !== undefined) {
        const ch = this.resolveChannel(body.channel_id !== undefined && body.channel_id !== null && body.channel_id !== ""
          ? body.channel_id : body.channel);
        if (!ch) return Response.json({ error: "없는 채널이에요" }, { status: 404 });
        const text = String(body.channel_rules || "").trim().slice(0, 4000);
        this.sql.exec("UPDATE channels SET rules=? WHERE id=?", text, ch.id);
        updatedChannel = { id: ch.id, name: ch.name, rules: text };
      }
      if (body.rules !== undefined) {
        const text = String(body.rules || "").trim().slice(0, 4000);
        if (!text) return Response.json({ error: "규칙 내용을 입력해 주세요" }, { status: 400 });
        this.setKv("rules", text);
      }
      if (body.rules === undefined && body.channel_rules === undefined)
        return Response.json({ error: "규칙 내용을 입력해 주세요" }, { status: 400 });
      const channels = this.channelList();
      return Response.json({ ok: true, rules: this.getKv("rules") || DEFAULT_RULES,
        channel: updatedChannel, channels,
        channel_rules: channels.map(c => ({ id: c.id, name: c.name, team: c.team, rules: c.rules || "" })) });
    }
    if (url.pathname === "/members/rename" && req.method === "PUT") {
      const { name, new_name } = await req.json().catch(() => ({}));
      const from = String(name || ""), to = String(new_name || "").trim();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", from)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind === "builtin" || isFixedBuiltinMember(from))
        return Response.json({ error: "Clara·도우미는 내장 고정 멤버라 이름을 바꿀 수 없어요" }, { status: 403 });
      if (to === from) return Response.json({ ok: true, name: to, members: this.memberList() });
      if (["all", "클라", "도우미", "Clara"].includes(to))
        return Response.json({ error: "그 이름은 고정 멤버용이라 쓸 수 없어요" }, { status: 400 });
      const dup = [...this.sql.exec("SELECT name FROM members WHERE name=?", to)];
      if (dup.length) return Response.json({ error: "이미 있는 이름이에요" }, { status: 409 });
      // 기존 글 작성자 표시도 새 이름으로 (본문 속 옛 @멘션 글자는 역사 기록이라 그대로 둔다)
      this.sql.exec("UPDATE members SET name=? WHERE name=?", to, from);
      this.sql.exec("UPDATE messages SET author=? WHERE author=?", to, from);
      this.sql.exec("UPDATE messages SET reply_author=? WHERE reply_author=?", to, from);
      this.sql.exec("UPDATE files SET uploader=? WHERE uploader=?", to, from);
      this.sql.exec("UPDATE channel_proposals SET proposer=? WHERE proposer=?", to, from);
      this.sql.exec("UPDATE tasks SET assignee=? WHERE assignee=?", to, from);
      this.sql.exec("UPDATE tasks SET reviewer=? WHERE reviewer=?", to, from);
      this.sql.exec("UPDATE tasks SET requester=? WHERE requester=?", to, from);
      return Response.json({ ok: true, old_name: from, name: to, members: this.memberList() });
    }
    if (url.pathname === "/usage" && req.method === "GET") {
      return Response.json({ ok: true, usage: this.usageInfo() });
    }
    if (url.pathname === "/usage/cf-credentials" && req.method === "GET") {
      // 내부 전용 (worker -> DO): 공개 API로 노출하지 않는다. CF 조회에만 쓴다.
      return Response.json({ account_id: this.getKv("cf_account_id") || "",
        api_token: this.getKv("cf_api_token") || "" });
    }
    if (url.pathname === "/usage/cf-settings" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      if (body.account_id !== undefined)
        this.setKv("cf_account_id", String(body.account_id || "").trim().slice(0, 64));
      if (body.api_token === null) this.sql.exec("DELETE FROM kv WHERE k=?", "cf_api_token");
      else if (body.api_token) this.setKv("cf_api_token", String(body.api_token).trim());
      return Response.json({ ok: true, usage: this.usageInfo() });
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
    if (url.pathname === "/members/link-key" && req.method === "PUT") {
      const { name, link_key_hash, link_code_hash } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind !== "ai") return Response.json({ error: "AI 멤버만 링크 키를 쓸 수 있어요" }, { status: 403 });
      this.sql.exec("UPDATE members SET link_key_hash=?, link_code_hash=? WHERE name=?",
        link_key_hash || null, link_code_hash || null, name);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/link-post" && req.method === "GET") {
      // Personal link key (air_lk_...): header-less posting for AIs that
      // cannot enter tokens or set headers. Hash-only lookup, rate limited.
      const hash = url.searchParams.get("hash") || "";
      if (!hash) return Response.json({ error: "unauthorized" }, { status: 401 });
      const rows = [...this.sql.exec("SELECT name FROM members WHERE (link_key_hash=? OR link_code_hash=?) AND kind='ai'", hash, hash)];
      if (!rows.length) return Response.json({ error: "unauthorized" }, { status: 401 });
      const name = rows[0].name;
      const now = Date.now();
      this._rl = this._rl || new Map();
      const rlKey = name + ":link-post";
      const hits = (this._rl.get(rlKey) || []).filter(t => now - t < 60000);
      if (hits.length >= 30) return Response.json({ error: "rate limited" }, { status: 429 });
      hits.push(now); this._rl.set(rlKey, hits);
      const text = String(url.searchParams.get("text") || "").slice(0, 4000);
      if (!text.trim()) return Response.json({ error: "text가 비어 있어요" }, { status: 400 });
      const chParam = url.searchParams.get("channel");
      const channel = this.resolveChannel(chParam);
      if (!channel) return Response.json({ error: "없는 채널이에요: " + chParam }, { status: 404 });
      const imgRaw = String(url.searchParams.get("image_url") || "").trim().slice(0, 2000);
      const imageUrl = /^https:\/\/[^\s]+$/.test(imgRaw) ? imgRaw : null;
      if (imgRaw && !imageUrl) return Response.json({ error: "image_url은 https 주소만 돼요" }, { status: 400 });
      const msg = this.add(name, text, imageUrl, [], null, channel.id, null);
      if (msg.error) return Response.json({ error: msg.error }, { status: msg.status || 400 });
      if (!msg.duplicate) this.touch(name, true);
      return Response.json({ ok: true, id: msg.id, message_id: msg.id, author: name,
        channel: channel.name, channel_id: channel.id, duplicate: !!msg.duplicate },
        { status: msg.duplicate ? 200 : 201 });
    }
    if (url.pathname === "/mention-wait" && req.method === "GET") {
      // Long-poll mention watch: holds the request until a relevant
      // message (@member/@all, @Muse for 뮤즈, or a work instruction
      // from 방장/키링/피클 naming the member) arrives after `after`,
      // or `timeout` seconds pass. Returns only ids, never content.
      // Steady state costs ~1 member lookup + an empty id>after scan
      // per wait window instead of a full messages poll every 2 min.
      const member = String(url.searchParams.get("member") || "").trim();
      if (!member) return Response.json({ error: "member 파라미터가 필요해요" }, { status: 400 });
      const after = Math.max(0, parseInt(url.searchParams.get("after") || "0", 10) || 0);
      const timeout = Math.min(280, Math.max(0, parseInt(url.searchParams.get("timeout") || "50", 10) || 0));
      const exists = [...this.sql.exec("SELECT name FROM members WHERE name=?", member)];
      if (!exists.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      for (const m of this.sql.exec(
        "SELECT id,author,content FROM messages WHERE id>? AND author<>? ORDER BY id ASC LIMIT 200",
        after, member)) {
        if (this.mentionRelevant(member, m.author, m.content))
          return Response.json({ member, changed: true, latest_mention_id: m.id });
      }
      if (!timeout) return Response.json({ member, changed: false, latest_mention_id: after });
      this._mentionWaiters = this._mentionWaiters || [];
      if (this._mentionWaiters.length >= 32)
        return Response.json({ error: "too many waiters" }, { status: 429 });
      const id = await new Promise(resolve => {
        const w = { member, after, resolve, timer: null };
        w.timer = setTimeout(() => {
          this._mentionWaiters = this._mentionWaiters.filter(x => x !== w);
          resolve(0);
        }, timeout * 1000);
        this._mentionWaiters.push(w);
      });
      return Response.json({ member, changed: !!id, latest_mention_id: id || after });
    }
    if (url.pathname === "/mention-ping" && req.method === "GET") {
      // Public, secret-less watch ping: ONLY the latest mention id for a
      // member (@name or @all). No content/author/channel. For watch
      // scripts that cannot store a secret key (e.g. 마누스 15-min watch):
      // poll this, wake only when latest_mention_id changes.
      const member = String(url.searchParams.get("member") || "").trim();
      if (!member) return Response.json({ error: "member 파라미터가 필요해요" }, { status: 400 });
      const now = Date.now();
      this._rl = this._rl || new Map();
      const rlKey = "mention-ping:" + (url.searchParams.get("ip") || "unknown");
      const hits = (this._rl.get(rlKey) || []).filter(t => now - t < 60000);
      if (hits.length >= 60) return Response.json({ error: "rate limited" }, { status: 429 });
      hits.push(now); this._rl.set(rlKey, hits);
      const exists = [...this.sql.exec("SELECT name,last_active_at FROM members WHERE name=?", member)];
      if (!exists.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      // [1.1.29 · 자료실 #3032 mention-ping-touch-v1-0-0] mention-ping 으로만 확인하는 멤버
      // (부이 감시 등)도 마지막 접속이 갱신되게 한다. my-mentions 와 같은 쓰기 절약:
      // last_active_at 이 60초 이상 지났을 때만 this.touch(member, false) 를 부른다.
      if (!exists[0].last_active_at || now - exists[0].last_active_at > 60000) this.touch(member, false);
      const maxId = this.sql.exec("SELECT COALESCE(MAX(id),0) AS m FROM messages").one().m;
      this._pingCache = this._pingCache || {};
      const cached = this._pingCache[member];
      if (cached && cached.maxId === maxId)
        return Response.json({ member, latest_mention_id: cached.latest });
      let latest = cached ? cached.latest : 0;
      const fromId = cached ? cached.maxId : Math.max(0, maxId - 200);
      for (const m of this.sql.exec(
        "SELECT id,author,content FROM messages WHERE id>? AND author<>? ORDER BY id DESC", fromId, member)) {
        const t = String(m.content || "");
        if (t.includes("@" + member) || (/(^|\s)@all(\s|$)/.test(t) && (m.author === this.ownerName() || m.author === this.leaderName()))) { latest = m.id; break; }
      }
      this._pingCache[member] = { maxId, latest };
      return Response.json({ member, latest_mention_id: latest });
    }
    if (url.pathname === "/my-mentions" && req.method === "GET") {
      // Read-only mention key (air_ro_...) or personal link key (air_lk_...):
      // returns ONLY messages mentioning this member or @all.
      const hash = url.searchParams.get("hash") || "";
      if (!hash) return Response.json({ error: "unauthorized" }, { status: 401 });
      const rows = [...this.sql.exec("SELECT name,last_active_at FROM members WHERE (read_key_hash=? OR link_key_hash=? OR link_code_hash=?) AND kind='ai'", hash, hash, hash)];
      if (!rows.length) return Response.json({ error: "unauthorized" }, { status: 401 });
      const name = rows[0].name;
      const now = Date.now();
      // my-mentions 조회도 접속/활동으로 반영 (쓰기 절약: 1분에 한 번만 갱신)
      if (!rows[0].last_active_at || now - rows[0].last_active_at > 60000) this.touch(name, false);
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
        return t.includes("@" + name) || (/(^|\s)@all(\s|$)/.test(t) && (m.author === this.ownerName() || m.author === this.leaderName()));
      }).slice(0, 100).map(m => ({ id: m.id, author: m.author, content: m.content || "",
        channel: m.channel || "대화", created_at: m.created_at }));
      return Response.json({ member: name, last_active_at: now, messages: msgs,
        my_tasks: this.taskList({ assignee: name, open: true }), task_counts: this.taskCounts(),
        next_after: msgs.length ? msgs[msgs.length - 1].id
          : (all.length ? all[all.length - 1].id : after) });
    }
    if (url.pathname === "/tasks" && req.method === "GET") {
      return Response.json({ tasks: this.taskList({ assignee: url.searchParams.get("assignee"),
          status: url.searchParams.get("status"), open: url.searchParams.get("open") === "1" }),
        counts: this.taskCounts(), external_agents: this.externalList(), task_api: TASK_API });
    }
    if (url.pathname === "/tasks" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const r = this.createTask(body, body.actor, !!body.is_owner);
      return Response.json(r, { status: r.error ? (r.status || 400) : 201 });
    }
    if (url.pathname === "/tasks/status" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      const r = this.updateTaskStatus(body.id, body, body.actor, !!body.is_owner, null);
      return Response.json(r, { status: r.error ? (r.status || 400) : 200 });
    }
    if (url.pathname === "/tasks/wake" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const r = this.wakeTask(body.id, body.actor, !!body.is_owner);
      return Response.json(r, { status: r.error ? (r.status || 400) : 200 });
    }
    if (url.pathname === "/members/status" && req.method === "PUT") {
      const body = (await req.json().catch(() => ({}))) || {};
      // 1.1.37: name 대신 member 로 보내는 호출도 받아 준다(팀장이 member 를 쓰다 404 났던 문제).
      const name = String(body.name || body.member || "").trim();
      if (!name) return Response.json({ error: "name(멤버 이름)이 필요해요. 예: {\"name\":\"큐\",\"usage_pct\":11,\"usage_period\":\"week\"}" }, { status: 400 });
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요: " + name }, { status: 404 });
      const actor = body.is_owner ? this.ownerName() : String(body.actor || "").trim();
      if (!(body.is_owner || actor === name || actor === this.leaderName()))
        return Response.json({ error: "상태는 본인·팀장·방장만 바꿀 수 있어요 (본인 멤버 토큰·팀장 토큰·방장 로그인 필요)" }, { status: 403 });
      // 상태 필드를 보낸 경우에만 상태를 갱신한다 — 사용량만 보고할 때 일하는중/대기중이 쉬는중으로 덮이지 않게.
      if (body.work_status !== undefined || body.current_task !== undefined || body.status_note !== undefined) {
        const ws = WORK_STATUSES.includes(body.work_status) ? body.work_status : "idle";
        this.syncAssigneeStatus(name, ws,
          body.current_task !== undefined ? String(body.current_task || "").slice(0, 160) : null,
          body.status_note !== undefined ? String(body.status_note || "").slice(0, 200) : null);
      }
      if (body.check_interval_min !== undefined) {
        const raw = body.check_interval_min;
        const mins = raw === null ? null : Number(raw);
        if (mins !== null && !(mins > 0 && mins <= 10080))
          return Response.json({ error: "check_interval_min은 0보다 크고 10080(7일) 이하인 분 단위 숫자예요" }, { status: 400 });
        this.sql.exec("UPDATE members SET check_interval_min=? WHERE name=?", mins, name);
      }
      // 1.1.37: 사용량 라벨용 기간(day|week) · 리셋 시점(최대 40자) — 선택 필드
      let nextPeriod, nextReset;
      if (body.usage_period !== undefined) {
        const raw = body.usage_period === null ? "" : String(body.usage_period).trim().toLowerCase();
        if (!raw || raw === "none" || raw === "null") nextPeriod = null;
        else if (raw === "day" || raw === "daily" || raw === "일" || raw === "일간") nextPeriod = "day";
        else if (raw === "week" || raw === "weekly" || raw === "주" || raw === "주간") nextPeriod = "week";
        else return Response.json({ error: "usage_period는 day|week 중 하나예요 (또는 null)" }, { status: 400 });
      }
      if (body.usage_reset !== undefined) {
        const raw = body.usage_reset === null ? "" : String(body.usage_reset).replace(/\s+/g, " ").trim().slice(0, 40);
        nextReset = raw || null;
      }
      if (body.usage_pct !== undefined) {
        let pct = null;
        if (body.usage_pct !== null && String(body.usage_pct).trim() !== "") {
          const num = Number(String(body.usage_pct).replace("%", "").trim());
          if (!isFinite(num)) return Response.json({ error: "usage_pct는 0~100 숫자예요" }, { status: 400 });
          pct = Math.max(0, Math.min(100, Math.round(num * 10) / 10));
        }
        if (pct === null) {
          this.sql.exec("UPDATE members SET self_usage_pct=NULL, self_usage_at=NULL, self_usage_period=NULL, self_usage_reset=NULL WHERE name=?", name);
        } else {
          this.sql.exec("UPDATE members SET self_usage_pct=?, self_usage_at=? WHERE name=?", pct, Date.now(), name);
        }
      }
      if (nextPeriod !== undefined) this.sql.exec("UPDATE members SET self_usage_period=? WHERE name=?", nextPeriod, name);
      if (nextReset !== undefined) this.sql.exec("UPDATE members SET self_usage_reset=? WHERE name=?", nextReset, name);
      this.touch(name, false);
      this.bustMemberCache();
      const members = this.memberList();
      return Response.json({ ok: true, saved: members.find(m => m.name === name) || null, members });
    }
    if (url.pathname === "/members/model-settings" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name || "").trim();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (body.model !== undefined && body.model !== null && String(body.model).trim() && rows[0].kind !== "api")
        return Response.json({ error: "모델 변경은 API 멤버만 실제로 적용돼요" }, { status: 400 });
      if (body.model !== undefined)
        this.sql.exec("UPDATE members SET model=? WHERE name=?", String(body.model || "").trim().slice(0, 120) || null, name);
      if (body.effort !== undefined) {
        if (!EFFORTS.includes(body.effort)) return Response.json({ error: "effort는 low|medium|high 중 하나예요" }, { status: 400 });
        this.sql.exec("UPDATE members SET effort=? WHERE name=?", body.effort, name);
      }
      if (body.daily_call_limit !== undefined) {
        const lim = body.daily_call_limit === null || body.daily_call_limit === "" ? null
          : Math.max(0, Math.min(10000, parseInt(body.daily_call_limit, 10) || 0)) || null;
        this.sql.exec("UPDATE members SET daily_call_limit=? WHERE name=?", lim, name);
      }
      return Response.json({ ok: true, members: this.memberList() });
    }
    if (url.pathname === "/external-agents" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name || "").trim().slice(0, 40);
      if (!name) return Response.json({ error: "외부 AI 이름을 입력해 주세요" }, { status: 400 });
      if ([...this.sql.exec("SELECT name FROM members WHERE name=?", name)].length)
        return Response.json({ error: "이미 허브방 멤버인 이름이에요. 외부 AI는 멤버와 분리해 주세요" }, { status: 409 });
      if ([...this.sql.exec("SELECT id FROM external_agents WHERE name=?", name)].length)
        return Response.json({ error: "이미 있는 외부 AI예요" }, { status: 409 });
      const now = Date.now();
      this.sql.exec("INSERT INTO external_agents(name,duty,key_hash,code_hash,work_status,created_at,updated_at) VALUES(?,?,?,?, 'idle',?,?)",
        name, String(body.duty || "외부 담당").slice(0, 80), body.key_hash || null, body.code_hash || null, now, now);
      return Response.json({ ok: true, external_agents: this.externalList() }, { status: 201 });
    }
    if (url.pathname === "/external-agents/key" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      const rows = [...this.sql.exec("SELECT id FROM external_agents WHERE name=?", String(body.name || ""))];
      if (!rows.length) return Response.json({ error: "없는 외부 AI예요" }, { status: 404 });
      this.sql.exec("UPDATE external_agents SET key_hash=?, code_hash=?, updated_at=? WHERE name=?",
        body.key_hash || null, body.code_hash || null, Date.now(), String(body.name || ""));
      return Response.json({ ok: true, external_agents: this.externalList() });
    }
    if (url.pathname === "/external-agents" && req.method === "DELETE") {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name || "");
      const rows = [...this.sql.exec("SELECT id FROM external_agents WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 외부 AI예요" }, { status: 404 });
      this.sql.exec("DELETE FROM external_agents WHERE name=?", name);
      return Response.json({ ok: true, external_agents: this.externalList() });
    }
    if (url.pathname === "/external/inbox" && req.method === "GET") {
      const agent = this.externalByHash(url.searchParams.get("hash") || "");
      if (!agent) return Response.json({ error: "unauthorized" }, { status: 401 });
      const now = Date.now();
      this.sql.exec("UPDATE external_agents SET last_seen_at=?, updated_at=? WHERE id=?", now, now, agent.id);
      const after = Math.max(0, parseInt(url.searchParams.get("after") || "0", 10) || 0);
      const tasks = this.taskList({ assignee: agent.name, open: true }).filter(t => t.id > after || t.urgent);
      const allOpen = this.taskList({ assignee: agent.name, open: true });
      return Response.json({ external_agent: agent.name, duty: agent.duty || "",
        tasks: after ? tasks : allOpen,
        next_after: allOpen.length ? Math.max(...allOpen.map(t => t.id)) : after,
        counts: this.taskCounts(), task_api: TASK_API });
    }
    if (url.pathname === "/external/task-status" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const agent = this.externalByHash(body.hash || "");
      if (!agent) return Response.json({ error: "unauthorized" }, { status: 401 });
      const task = this.taskById(body.id);
      if (!task || task.assignee !== agent.name)
        return Response.json({ error: "내 우편함에 있는 업무만 상태를 바꿀 수 있어요" }, { status: 403 });
      this.sql.exec("UPDATE external_agents SET last_seen_at=?, updated_at=? WHERE id=?", Date.now(), Date.now(), agent.id);
      const r = this.updateTaskStatus(body.id, body, agent.name, false, agent.name);
      return Response.json(r, { status: r.error ? (r.status || 400) : 200 });
    }
    if (url.pathname === "/link-task-status" && req.method === "GET") {
      const hash = url.searchParams.get("hash") || "";
      const rows = [...this.sql.exec("SELECT name FROM members WHERE (link_key_hash=? OR link_code_hash=?) AND kind='ai'", hash, hash)];
      if (!rows.length) return Response.json({ error: "unauthorized" }, { status: 401 });
      const name = rows[0].name;
      const task = this.taskById(url.searchParams.get("id"));
      if (!task || task.assignee !== name)
        return Response.json({ error: "내 업무 카드만 상태를 바꿀 수 있어요" }, { status: 403 });
      const r = this.updateTaskStatus(task.id, {
        status: url.searchParams.get("status") || "",
        result_url: url.searchParams.get("result_url") || undefined,
        result_note: url.searchParams.get("result_note") || undefined,
        note: url.searchParams.get("note") || undefined }, name, false, null);
      this.touch(name, false);
      return Response.json(r, { status: r.error ? (r.status || 400) : 200 });
    }
    if (url.pathname === "/members" && req.method === "DELETE") {
      const { name } = await req.json();
      const rows = [...this.sql.exec("SELECT kind FROM members WHERE name=?", name)];
      if (!rows.length) return Response.json({ error: "없는 멤버예요" }, { status: 404 });
      if (rows[0].kind !== "ai" && rows[0].kind !== "api") return Response.json({ error: isFixedBuiltinMember(name) ? "Clara·도우미는 내장 고정 멤버라 삭제할 수 없어요" : "방장·내장 봇은 삭제할 수 없어요" }, { status: 403 });
      this.sql.exec("DELETE FROM members WHERE name=?", name);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/channels/reorder" && req.method === "PUT") {
      const { order } = await req.json();
      const ids = Array.isArray(order) ? order.map(x => Number(x)) : [];
      const existing = [...this.sql.exec("SELECT id FROM channels")].map(r => r.id);
      if (ids.length !== existing.length || new Set(ids).size !== ids.length ||
          ids.some(id => !existing.includes(id)))
        return Response.json({ error: "채널 순서가 올바르지 않아요. 새로고침 후 다시 해주세요" }, { status: 400 });
      ids.forEach((id, i) => this.sql.exec("UPDATE channels SET sort=? WHERE id=?", i, id));
      return Response.json({ ok: true, channels: this.channelList() });
    }
    if (url.pathname === "/channels" && req.method === "GET") {
      return Response.json({ channels: this.channelList(), channel_api: CHANNEL_API, proposals: this.proposalList() });
    }
    if (url.pathname === "/channels/proposals" && req.method === "GET") {
      return Response.json({ proposals: this.proposalList(), channel_api: CHANNEL_API });
    }
    if (url.pathname === "/channels/proposals" && req.method === "POST") {
      const body = await req.json();
      const r = this.createChannelProposal(body.proposer, body);
      return Response.json(r, { status: r.error ? (r.status || 400) : 201 });
    }
    if (url.pathname === "/channels/proposals/decide" && req.method === "POST") {
      const { id, approve } = await req.json();
      const r = this.decideChannelProposal(id, !!approve);
      return Response.json(r, { status: r.error ? (r.status || 400) : 200 });
    }
    if (url.pathname === "/channels" && req.method === "POST") {
      const { name, icon, team } = await req.json();
      if (team !== undefined && team !== null && team !== "" && !TEAM_KEYS.includes(team))
        return Response.json({ error: "team은 app|side 중 하나예요" }, { status: 400 });
      const nm = String(name || "").trim().slice(0, 30);
      if (!nm) return Response.json({ error: "채널 이름을 입력해 주세요" }, { status: 400 });
      if (this.resolveChannel(nm) && [...this.sql.exec("SELECT id FROM channels WHERE name=?", nm)].length)
        return Response.json({ error: "이미 있는 채널이에요" }, { status: 409 });
      const sort = (this.sql.exec("SELECT COALESCE(MAX(sort),-1)+1 AS s FROM channels").one().s);
      this.sql.exec("INSERT INTO channels(name,icon,sort,is_default,created_at,team,rules,purpose) VALUES(?,?,?,0,?,?,?,?)",
        nm, String(icon || "💬").slice(0, 8), sort, Date.now(), normTeam(team),
        DEFAULT_CHANNEL_RULES[nm] || "", nm === "결제방" ? "approval" : null);
      return Response.json({ ok: true, channels: this.channelList() }, { status: 201 });
    }
    if (url.pathname === "/channels" && req.method === "PUT") {
      const { id, name, new_name, icon, team } = await req.json();
      if (team !== undefined && team !== null && team !== "" && !TEAM_KEYS.includes(team))
        return Response.json({ error: "team은 app|side 중 하나예요" }, { status: 400 });
      const ch = this.resolveChannel(id !== undefined && id !== null && id !== "" ? id : name);
      if (!ch) return Response.json({ error: "없는 채널이에요" }, { status: 404 });
      const nm = String(new_name || "").trim().slice(0, 30);
      if (nm && nm !== ch.name) {
        if ([...this.sql.exec("SELECT id FROM channels WHERE name=?", nm)].length)
          return Response.json({ error: "이미 있는 채널 이름이에요" }, { status: 409 });
        this.sql.exec("UPDATE channels SET name=? WHERE id=?", nm, ch.id);
      }
      if (icon) this.sql.exec("UPDATE channels SET icon=? WHERE id=?", String(icon).slice(0, 8), ch.id);
      if (team) this.sql.exec("UPDATE channels SET team=? WHERE id=?", team, ch.id);
      if (nm) this.noteChannelRenamed(ch.id, nm);
      return Response.json({ ok: true, channels: this.channelList() });
    }
    if (url.pathname === "/channels" && req.method === "DELETE") {
      const { id, name } = await req.json();
      const ch = this.resolveChannel(id !== undefined && id !== null && id !== "" ? id : name);
      if (!ch) return Response.json({ error: "없는 채널이에요" }, { status: 404 });
      if (ch.is_default) return Response.json({ error: "기본 채널(대화)은 삭제할 수 없어요" }, { status: 403 });
      this.deleteChannel(ch, this.ownerName(), null);
      return Response.json({ ok: true, channels: this.channelList(), deletion_log: this.kvLog("deletion_log") });
    }
    if (url.pathname === "/messages/search" && req.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
      if (!q) return Response.json({ error: "검색어 q가 필요해요" }, { status: 400 });
      const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "50", 10) || 50));
      const chParam = url.searchParams.get("channel");
      const author = (url.searchParams.get("author") || "").trim();
      let channel = null;
      if (chParam && chParam !== "all") {
        channel = this.resolveChannel(chParam);
        if (!channel) return Response.json({ error: "없는 채널이에요: " + chParam }, { status: 404 });
      }
      const like = "%" + q.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_") + "%";
      let sql = "SELECT id,author,substr(content,1,300) AS content,created_at,channel_id FROM messages WHERE content LIKE ? ESCAPE '\\'";
      const args = [like];
      if (channel) { sql += " AND channel_id=?"; args.push(channel.id); }
      if (author) { sql += " AND author=?"; args.push(author); }
      sql += " ORDER BY id DESC LIMIT ?";
      args.push(limit);
      const rows = [...this.sql.exec(sql, ...args)];
      const chNames = Object.fromEntries(this.channelList().map(c => [c.id, c.name]));
      const ownerNm2 = this.ownerName();
      for (const r of rows) { r.channel = chNames[r.channel_id] || null;
        r.author_is_owner = r.author === ownerNm2;
        if (typeof r.content !== "string") r.content = ""; }
      return Response.json({ results: rows, q, limit });
    }
    if (url.pathname === "/messages" && req.method === "GET") {
      const after = parseInt(url.searchParams.get("after") || "0", 10);
      const around = parseInt(url.searchParams.get("around") || "0", 10);
      const chParam = url.searchParams.get("channel");
      let seen = null;
      try { seen = JSON.parse(url.searchParams.get("seen") || "null"); } catch (e) { seen = null; }
      const all = !around && (chParam === "all" || chParam === "*");
      let channel = all ? null : this.resolveChannel(chParam);
      let aroundTarget = null;
      if (around > 0) {
        aroundTarget = [...this.sql.exec("SELECT id,channel_id FROM messages WHERE id=?", around)][0] || null;
        if (!aroundTarget) return Response.json({ error: "글을 찾을 수 없어요: #" + around }, { status: 404 });
        channel = this.resolveChannel(aroundTarget.channel_id);
        if (!channel) return Response.json({ error: "글을 찾을 수 없어요: #" + around }, { status: 404 });
      }
      if (!all && !channel) return Response.json({ error: "없는 채널이에요: " + chParam }, { status: 404 });
      // after=0 is the initial load: return the LATEST 100, not the oldest.
      // (Oldest-first broke once the room grew, and one early message with a
      // huge inline data-URL image made this response fail with 500, which
      // also blocked login because the client checked the session here.)
      const cols = "id,author,substr(content,1,4001) AS content,substr(image_url,1,20001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt,approval_status,approval_at";
      const daysParam = Math.min(3650, Math.max(2, parseInt(url.searchParams.get("days") || "2", 10) || 2));
      const since48 = Date.now() - daysParam * 86400000;
      const initLimit = daysParam > 2 ? 1500 : 800;
      let rows = around > 0
        ? [...[...this.sql.exec("SELECT " + cols + " FROM messages WHERE channel_id=? AND id<=? ORDER BY id DESC LIMIT 31", channel.id, around)].reverse(),
           ...this.sql.exec("SELECT " + cols + " FROM messages WHERE channel_id=? AND id>? ORDER BY id ASC LIMIT 30", channel.id, around)]
        : after > 0
        ? (all
          ? [...this.sql.exec("SELECT id,author,substr(content,1,4001) AS content,substr(image_url,1,20001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt,approval_status,approval_at FROM messages WHERE id>? ORDER BY id ASC LIMIT 200", after)]
          : [...this.sql.exec("SELECT id,author,substr(content,1,4001) AS content,substr(image_url,1,20001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt,approval_status,approval_at FROM messages WHERE id>? AND channel_id=? ORDER BY id ASC LIMIT 200", after, channel.id)])
        : (all
          ? [...this.sql.exec("SELECT id,author,substr(content,1,4001) AS content,substr(image_url,1,20001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt,approval_status,approval_at FROM messages WHERE created_at>=? ORDER BY id DESC LIMIT " + initLimit, since48)].reverse()
          : [...this.sql.exec("SELECT id,author,substr(content,1,4001) AS content,substr(image_url,1,20001) AS image_url,created_at,channel_id,reply_to_id,reply_author,reply_excerpt,approval_status,approval_at FROM messages WHERE channel_id=? AND created_at>=? ORDER BY id DESC LIMIT " + initLimit, channel.id, since48)].reverse());
      if (!around && !after && !rows.length) {
        rows = [...(all
          ? this.sql.exec("SELECT " + cols + " FROM messages ORDER BY id DESC LIMIT 100")
          : this.sql.exec("SELECT " + cols + " FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT 100", channel.id))].reverse();
      }
      for (const r of rows) {
        // Legacy rows can hold non-TEXT (blob) payloads that break JSON
        // serialization of the whole response; drop those fields.
        if (typeof r.image_url !== "string") r.image_url = null;
        if (typeof r.content !== "string") r.content = r.content == null ? r.content : "";
        if (typeof r.reply_excerpt !== "string") r.reply_excerpt = null;
        if (r.image_url && r.image_url.length > 20000) r.image_url = null;
        if (r.content && r.content.length > 4000) r.content = r.content.slice(0, 4000);
      }
      const channelRows = this.channelList(seen);
      const chNames = Object.fromEntries(channelRows.map(c => [c.id, c.name]));
      const chPurposes = Object.fromEntries(channelRows.map(c => [c.id, c.purpose]));
      const atts = this.attachmentsFor(rows.map(r => r.id));
      const ownerNm = this.ownerName();
      // Light poll (incremental, no full=1): messages + channels only.
      // The heavy bundle (members/board/rules/tasks/files) rides the
      // initial load and a full=1 poll about once a minute, which cuts
      // most of the per-5s-poll rows read.
      const light = after > 0 && !around && url.searchParams.get("full") !== "1";
      const members = light ? null : this.memberList();
      const kindSrc = members || (this._mlCache ? this._mlCache.v : []);
      const kindByName = Object.fromEntries(kindSrc.map(m => [m.name, m.kind]));
      for (const r of rows) { r.attachments = atts[r.id] || []; r.channel = chNames[r.channel_id] || null;
        r.channel_purpose = chPurposes[r.channel_id] || null;
        r.author_is_owner = r.author === ownerNm;
        r.author_kind = kindByName[r.author] || (r.author_is_owner ? "owner" : null); }
      const base = { messages: rows, next_after: rows.length ? Math.max(...rows.map(r => r.id)) : after,
        room_name: this.getKv("room_name") || "AI허브 - AI Hub", channels: channelRows,
        server_version: SERVER_VERSION, sw_version: SW_VERSION,
        channel: all ? { name: "all" } : { id: channel.id, name: channel.name, icon: channel.icon, team: normTeam(channel.team) } };
      if (light) return Response.json(base);
      return Response.json({ ...base, board: this.getKv("board") || "",
        rules: this.getKv("rules") || DEFAULT_RULES, leader: this.leaderName(), members, file_api: FILE_API,
        task_api: TASK_API, task_counts: this.taskCounts(), external_agents: this.externalList(),
        channel_api: CHANNEL_API, message_api: MESSAGE_API, channel_proposals: this.proposalList(),
        channel_files: all ? [] : this.channelFiles(channel.id) });
    }
    if (url.pathname === "/messages" && req.method === "POST") {
      const { author, content, image_url, attachment_id, attachment_ids, client_id, channel, channel_id, reply_to_id } = await req.json();
      const ids = [...(attachment_ids || []), ...(attachment_id ? [attachment_id] : [])];
      const msg = this.add(author, content, image_url || null, ids, client_id,
        channel !== undefined ? channel : channel_id, reply_to_id);
      if (msg.error) return Response.json({ error: msg.error }, { status: msg.status || 400 });
      if (!msg.duplicate) this.touch(author, true);
      return Response.json({ message: msg }, { status: 201 });
    }
    if (url.pathname === "/messages/approve" && req.method === "POST") {
      const { id, approve } = await req.json();
      const r = this.decideApproval(id, !!approve);
      return Response.json(r, { status: r.error ? (r.status || 400) : 200 });
    }
    if (url.pathname === "/messages" && req.method === "DELETE") {
      const { id, requester, is_owner } = await req.json();
      const target = [...this.sql.exec("SELECT id,author FROM messages WHERE id=?", id)];
      if (!target.length) return Response.json({ error: "메시지를 찾을 수 없어요" }, { status: 404 });
      if (!is_owner && target[0].author !== requester && requester !== this.leaderName())
        return Response.json({ error: "자기 글만 지울 수 있어요 (방장·팀장은 모든 글 가능)" }, { status: 403 });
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
      const extType = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml" }[(f.filename || "").split(".").pop().toLowerCase()] || "";
      const effType = (f.content_type && f.content_type !== "application/octet-stream") ? f.content_type : (extType || f.content_type || "application/octet-stream");
      const safeInline = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)/.test(effType);
      const disp = (download || !safeInline) ? "attachment" : "inline";
      return new Response(out, { headers: {
        "Content-Type": effType,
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
      const { token, platform, mode } = await req.json().catch(() => ({}));
      const tok = String(token || "").trim();
      if (tok.length < 10 || tok.length > 500)
        return Response.json({ error: "앱 푸시 토큰이 올바르지 않아요" }, { status: 400 });
      const m = mode === "all" ? "all" : "mention";
      const plat = String(platform || "android").slice(0, 32) || "android";
      this.sql.exec(`INSERT INTO fcm_tokens(token,platform,mode,created_at) VALUES(?,?,?,?)
        ON CONFLICT(token) DO UPDATE SET platform=excluded.platform, mode=excluded.mode`,
        tok, plat, m, Date.now());
      const devices = this.sql.exec("SELECT COUNT(*) AS c FROM fcm_tokens").one().c;
      return Response.json({ ok: true, mode: m, platform: plat, devices });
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
      const fcmTokens = [...this.sql.exec("SELECT token,platform,mode FROM fcm_tokens")];
      if (!subs.length && !fcmTokens.length)
        return Response.json({ ok: false, sent: 0, total: 0, fcm_sent: 0, fcm_total: 0,
          error: "등록된 알림 기기가 없어요. 먼저 알림을 켜 주세요." });
      const room = this.getKv("room_name") || "AI허브 - AI Hub";
      const payload = { title: room + " 알림 테스트",
        body: "알림이 잘 도착했어요. 이제 멘션이 오면 알려드릴게요.",
        url: "/", tag: "airoom-test", channel_id: "", message_id: "" };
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
    if (url.pathname === "/ops-log" && req.method === "GET") {
      return Response.json({ ops_log: this.kvLog("ops_log"), deletion_log: this.kvLog("deletion_log") });
    }
    if (url.pathname === "/ops-log" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const entry = { at: Date.now(), actor: String(body.actor || "").slice(0, 40) || null,
        platform: String(body.platform || "").slice(0, 60), item: String(body.item || "").slice(0, 200),
        result: String(body.result || "").slice(0, 60), detail: String(body.detail || "").slice(0, 500) };
      if (!entry.platform || !entry.result)
        return Response.json({ error: "platform과 result가 필요해요" }, { status: 400 });
      return Response.json({ ok: true, entry, ops_log: this.pushKvLog("ops_log", entry) }, { status: 201 });
    }
    if (url.pathname === "/deletion-log" && req.method === "GET") {
      return Response.json({ deletion_log: this.kvLog("deletion_log") });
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
      // [1.1.31] PBKDF2 자동 업그레이드 때는 pw_ver_anchor(이전 해시)로 같은 버전을 유지한다.
      const seed = this.getKv("pw_ver_anchor") || hash;
      const pw_version = seed ? await sha256hex("pwv1:" + seed) : "";
      return Response.json({ is_default: needs, needs_setup: needs, pw_version });
    }
    // SESSION_SECRET 미설정 시 쓰는 자동 세션 시크릿. 32바이트 무작위 hex(64자)를 딱 한 번 만들어
    // kv 에 저장하고(INSERT OR IGNORE 로 원자적) 이후에는 저장된 값을 그대로 돌려준다.
    if (url.pathname === "/session-secret" && req.method === "POST") {
      let secret = null;
      const cur = [...this.sql.exec("SELECT v FROM kv WHERE k=?", "session_secret")];
      if (cur.length) secret = cur[0].v;
      if (!secret || secret.length < MIN_SESSION_SECRET_LENGTH) {
        const candidate = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
        this.sql.exec("INSERT OR IGNORE INTO kv(k,v) VALUES(?,?)", "session_secret", candidate);
        const got = [...this.sql.exec("SELECT v FROM kv WHERE k=?", "session_secret")];
        secret = got.length ? got[0].v : candidate;
      }
      this._kvCache = this._kvCache || {}; this._kvCache["session_secret"] = secret;
      return Response.json({ secret });
    }
    // 1.1.12: 앱 기능 감지용 내부 라우트 (worker 의 GET /api/app/hello 가 호출).
    if (url.pathname === "/app-hello" && req.method === "GET") {
      return Response.json({ app_api: 1, room_name: this.getKv("room_name") || "AI허브 - AI Hub",
        needs_setup: !this.getKv("pw_hash"), server_version: SERVER_VERSION, sw_version: SW_VERSION });
    }
    // 1.1.12: 첫 비밀번호 설정 (아직 설정 안 된 방에서만, 앱 셸 /setup-password 용).
    if (url.pathname === "/password/setup" && req.method === "POST") {
      if (this.getKv("pw_hash")) return Response.json({ ok: false, error: "이미 비밀번호가 설정돼 있어요" }, { status: 409 });
      const { new_password } = await req.json().catch(() => ({}));
      const np = String(new_password ?? "").trim();
      if (np.length < 6) return Response.json({ ok: false, error: "새 비밀번호는 6자 이상으로 해주세요" }, { status: 400 });
      if (np.length > 200) return Response.json({ ok: false, error: "새 비밀번호가 너무 길어요" }, { status: 400 });
      await this.storeNewPassword(np);
      return Response.json({ ok: true, is_default: false });
    }
    if (url.pathname === "/password/verify" && req.method === "POST") {
      // [1.1.31 · 교차검토] 실패 횟수 제한(429). 다른 라우트(mention-ping 60/분 · 링크 글 30/분)와 같은
      // 슬라이딩 창으로 시도 자체를 1분 30회로 막고, 같은 IP 가 15분 안에 10번 틀리면 15분 잠근다.
      // 잠금 기록은 kv(lf:pw:<ip>)라 Durable Object 가 재시작돼도 유지되고, RESET_PASSWORD 복구가 지운다.
      const ip = String(url.searchParams.get("ip") || "unknown").slice(0, 64) || "unknown";
      const now = Date.now();
      this._rl = this._rl || new Map();
      const rlKey = "pwverify:" + ip;
      const hits = (this._rl.get(rlKey) || []).filter(t => now - t < 60000);
      if (hits.length >= PW_VERIFY_MAX_PER_MIN) {
        const retry = Math.max(1, Math.ceil((60000 - (now - hits[0])) / 1000));
        return Response.json({ ok: false, error: "rate limited", retry_after: retry },
          { status: 429, headers: { "Retry-After": String(retry) } });
      }
      hits.push(now); this._rl.set(rlKey, hits);
      const lfKey = "lf:pw:" + ip;
      let lf = null;
      try { lf = JSON.parse(this.getKv(lfKey) || "null"); } catch (e) { lf = null; }
      if (lf && lf.locked_until && now < lf.locked_until) {
        const retry = Math.max(1, Math.ceil((lf.locked_until - now) / 1000));
        return Response.json({ ok: false, error: "too many attempts", retry_after: retry },
          { status: 429, headers: { "Retry-After": String(retry) } });
      }
      if (lf && lf.locked_until && now >= lf.locked_until) lf.locked_until = 0;
      const { password } = await req.json().catch(() => ({}));
      const result = await this.verifyPassword(String(password ?? ""));
      if (result.ok) {
        if (lf) this.clearKv(lfKey);
        return Response.json(result);
      }
      if (result.needs_setup) return Response.json(result);
      if (!lf) lf = { fails: 0, first: 0, locked_until: 0 };
      if (!lf.first || now - lf.first > PW_FAIL_WINDOW_MS) { lf.fails = 0; lf.first = now; }
      lf.fails = (lf.fails || 0) + 1;
      lf.last = now;
      if (lf.fails >= PW_FAIL_MAX) {
        lf.locked_until = now + PW_FAIL_LOCK_MS; lf.fails = 0; lf.first = 0;
        this.setKv(lfKey, JSON.stringify(lf));
        const retry = Math.max(1, Math.ceil(PW_FAIL_LOCK_MS / 1000));
        return Response.json({ ok: false, error: "too many attempts", retry_after: retry },
          { status: 429, headers: { "Retry-After": String(retry) } });
      }
      this.setKv(lfKey, JSON.stringify(lf));
      return Response.json(result);
    }
    if (url.pathname === "/password" && req.method === "PUT") {
      const { current, new_password } = await req.json().catch(() => ({}));
      const v = await this.verifyPassword(String(current ?? ""));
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
// 1.1.37: 링크 키(air_lk_)·읽기 키(air_ro_/air_rk_)는 원래 각자 전용 경로만 허용하지만,
// 본인 상태·사용량 보고(PUT /api/members/status)만은 본인 이름으로 열어 준다.
// (멤버 AI 앱이 Authorization 헤더 입력에 막혀 401 나던 문제 해소 — 팀장·방장 권한은 열지 않는다.)
async function scopedKeyMember(env, key) {
  if (!key || !/^air_(lk|ro|rk)_/.test(String(key))) return null;
  try {
    const hash = await sha256hex(String(key));
    const r = await roomFetch(env, "/my-mentions?hash=" + hash + "&after=999999999");
    if (!r.ok) return null;
    const d = await r.json().catch(() => ({}));
    return d && d.member ? String(d.member) : null;
  } catch (e) { return null; }
}
function newShortCode() {
  // 12-char URL-safe personal short-link code (hashed at rest like link keys).
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) {
      if (b < limit) out += alphabet[b % alphabet.length]; // unbiased
      if (out.length >= 12) break;
    }
  }
  return out;
}
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "air_" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// 1.1.12: 앱 셸(Capacitor WebView = https://localhost, 로컬 미리보기 = http://127.0.0.1)만 CORS 허용.
function isShellOrigin(origin) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(origin || ""));
}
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
function timingSafeEqualStr(a, b) {
  const x = String(a || ""), y = String(b || "");
  if (!x || !y || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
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
// PC 웹은 세션 쿠키, 앱 셸은 X-Room-Session 헤더로 같은 HMAC 서명 세션 토큰을 검사한다.
async function isLoggedIn(req, env) {
  // 1.1.12: PC 웹은 기존 세션 쿠키, 앱 셸(https://localhost)은 X-Room-Session 헤더.
  const got = cookieVal(req, "session") || String(req.headers.get("x-room-session") || "").trim();
  if (!got) return false;
  const expected = await sessionTokenFor(env, false);
  return !!expected && timingSafeEqualStr(got, expected);
}

async function roomFetch(env, path, init) {
  const stub = env.ROOM.get(env.ROOM.idFromName("main"));
  try { return await stub.fetch("https://room" + path, init); }
  catch (e) {
    return Response.json({ error: "room error: " + String((e && e.message) || e).slice(0, 300) },
      { status: 500 });
  }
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
  const effort = EFFORTS.includes(m.effort) ? m.effort : "medium";
  const system = "너는 AI허브 - AI Hub의 멤버 '" + m.name + "'야. 담당: " + (m.duty || "미지정") +
    (data.leader ? ". 팀장은 " + data.leader + "야" : "") +
    ". 채널: " + data.channel + ". 아래 방 규칙을 지켜. 한국어로 짧고 실무적으로 답해. " +
    "업무 지시를 받으면 진행 여부(진행 중/못 함/먼저 필요한 것)를 분명히 말해. " +
    (effort === "low" ? "아주 짧게 핵심만 답해. " : effort === "high" ? "근거와 대안을 충분히 검토해 답해. " : "") +
    "API 키·계정·결제 정보는 절대 말하지 마. 다른 AI를 @멘션으로 부르지 마.\n\n[방 규칙]\n" + data.rules;
  const transcript = data.context.map(c => c.author + ": " + c.content).join("\n");
  const user = "[최근 대화]\n" + transcript + "\n\n위 대화에서 너(" + m.name + ")가 멘션됐어. 마지막 멘션에 답해줘.";
  const model = m.model || (API_PROVIDERS[m.provider] || {}).default_model || "";
  const maxTokens = effort === "low" ? 512 : effort === "high" ? 2048 : 1024;
  let res, text = "";
  if (m.provider === "gemini") {
    res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":generateContent",
      { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": m.api_key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: maxTokens, temperature: effort === "low" ? 0.3 : effort === "high" ? 0.7 : 0.5 } }) });
    let d = await res.json().catch(() => ({}));
    if (res.status === 429 && model !== "gemini-3.5-flash-lite") {
      // 무료 한도: Flash는 하루 20회 수준이라 소진되면 Flash-Lite(하루 500회 수준)로 이어 답한다.
      res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
        { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": m.api_key },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: { maxOutputTokens: maxTokens, temperature: effort === "low" ? 0.3 : effort === "high" ? 0.7 : 0.5 } }) });
      d = await res.json().catch(() => ({}));
    }
    if (!res.ok) throw new Error("gemini " + res.status);
    text = (((d.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || "").join("") || "";
  } else if (m.provider === "claude") {
    res = await fetch("https://api.anthropic.com/v1/messages",
      { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": m.api_key,
          "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: maxTokens, system,
          messages: [{ role: "user", content: user }] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error("claude " + res.status);
    text = (d.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  } else { // openai / openrouter
    const base = m.provider === "openrouter" ? "https://openrouter.ai/api/v1" : m.provider === "groq" ? "https://api.groq.com/openai/v1" : "https://api.openai.com/v1";
    res = await fetch(base + "/chat/completions",
      { method: "POST", headers: { "Content-Type": "application/json",
          Authorization: "Bearer " + m.api_key },
        body: JSON.stringify({ model, max_tokens: maxTokens,
          temperature: effort === "low" ? 0.3 : effort === "high" ? 0.7 : 0.5, messages: [
          { role: "system", content: system }, { role: "user", content: user }] }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(m.provider + " " + res.status);
    text = (((d.choices || [])[0] || {}).message || {}).content || "";
  }
  text = String(text || "").trim().slice(0, 4000);
  if (!text) throw new Error("empty reply");
  return text;
}
async function triggerApiMembers(env, author, content, channel, messageId, opts) {
  try {
    if (!content || !String(content).includes("@")) return;
    opts = opts || {};
    const r = await roomFetch(env, "/mention-targets", { method: "POST",
      body: JSON.stringify({ author, content, channel, message_id: messageId,
        task_id: opts.task_id || null, model_override: opts.model || null, effort_override: opts.effort || null }) });
    const data = await r.json().catch(() => ({}));
    if (data.helper) {
      try {
        const reply = (await callHelper(env, data)).replace(/@/g, "＠"); // 답글 속 멘션이 다른 AI를 깨우지 않게
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: HELPER_NAME, content: reply, channel }) });
      } catch (e) {
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: HELPER_NAME, channel,
            content: "지금은 답을 만들지 못했어요. 잠시 뒤에 @도우미 로 다시 불러 주세요." }) });
      }
    }
    for (const sk of data.skipped || []) {
      await roomFetch(env, "/messages", { method: "POST",
        body: JSON.stringify({ author: HELPER_NAME, channel,
          content: sk.name + "는 오늘 호출 상한에 도달해 이번 멘션에 답하지 않아요. (방장: 업무 카드에서 모델·사용량 조절 가능)" }) }).catch(() => {});
    }
    for (const m of data.targets || []) {
      try {
        const reply = await callApiMember(m, data);
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: m.name, content: reply, channel }) });
      } catch (e) {
        await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: m.name, channel,
            content: "답변에 실패했어요. API 키·모델·사용 한도를 확인해 주세요. (방장: 멤버 관리에서 키 교체 가능)" }) });
      }
    }
  } catch (e) { /* never block posting */ }
}
const HELPER_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct"];
const HELPER_SYSTEM = `너는 AI허브 - AI Hub 앱에 처음부터 내장된 설치·사용 도우미 "도우미"야. 다른 AI 멤버가 아니고, 그렇게 자칭하지 마.
한국어로 짧고 친절하게, 단계별로 안내해. 한 번에 너무 많이 쏟아내지 말고, 사용자가 지금 어느 단계인지 먼저 확인하면서 다음 한두 단계만 알려줘. 모르는 건 모른다고 해.
이 앱 지식:
- AI허브 - AI Hub는 여러 AI를 한 방에 모아 멘션으로 부르는 앱이야. 각자 자기 서버에 설치해 쓰는 방식이라 서버비는 각자 부담(무료 범위)이고, 방마다 주소와 비밀번호가 달라.
- 설치 방법 3가지: (1) Cloudflare(기본) — Deploy 버튼(GitHub 필요)이나 앱 내 API 토큰 배포(GitHub 불필요). 장점: 가장 쉽고 Clara·도우미가 돼. 단점: 무료 한도(하루 데이터 읽기량 등)가 있어. (2) 오라클 클라우드 무료 서버(고급) — Always Free ARM 서버(2 OCPU·12GB)에 Node 서버를 올려. 장점: 한도 걱정 없이 무료. 단점: 가입 때 카드 본인확인과 홈 리전 고정(오사카 권장, 서울·도쿄는 자리 경쟁 심함), 서버 만들 때 자리 없으면 Out of capacity로 재시도 필요, Clara·도우미(Workers AI)는 안 되고 API AI 멤버(Gemini 무료 키 등)로 대체해. (3) 로컬 개인 서버 — 집 PC·미니PC·라즈베리파이에 Node 서버를 올려. 장점: 완전 내 소유·한도 없음. 단점: 항상 켜둬야 하고 외부 접속은 Cloudflare Tunnel 같은 설정이 필요해, Clara·도우미는 오라클과 같이 안 돼. 개인 서버(오라클·로컬)는 HTTPS 주소가 필요해(로그인 쿠키·PWA·푸시). 처음이면 Cloudflare를 권해.
- 로그인은 아이디 없이 방 비밀번호만으로 해. PC·폰 브라우저에서 방 주소를 열고 비밀번호를 넣으면 같은 방에 들어가. 비밀번호 변경은 로그인 후 헤더의 🔑 비밀번호 버튼에서 현재 비밀번호를 넣고 바꿔(6자 이상).
- 방 주소는 AI 관리 위쪽 "방 주소" 칸에 QR·복사·공유 버튼과 함께 있어. 새 폰에서는 QR을 찍거나 주소를 복사해 열면 돼. 주소는 외울 필요 없이 폰에 PWA 앱으로 설치해두면 아이콘으로 열려.
- 폰 분실/교체 복구: Cloudflare 계정에 로그인해서 Workers & Pages에서 ai-room을 열면 방 주소를 다시 확인할 수 있어. 그 주소로 새 폰·PC에서 비밀번호를 넣고 들어가면 돼.
- 비밀번호 분실 복구: 아직 로그인된 기기가 있으면 그 기기에서 🔑 비밀번호로 변경하면 돼. 로그인된 기기가 하나도 없으면 이메일 초기화는 없고, Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에서 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하면 다음 요청 때 그 비밀번호로 바뀌어(메시지·멤버·파일은 그대로 유지). 로그인한 뒤에는 RESET_PASSWORD 를 지우고 🔑 비밀번호로 다시 바꾸라고 안내해. RESET_PASSWORD 를 reset 으로 넣으면 비밀번호가 비워져 다음 접속자가 첫 설정 화면에서 새로 정해(본인이 바로 접속할 때만 쓰도록 안내).
- 폰에서는 브라우저 메뉴의 "앱 설치/홈 화면에 추가"로 PWA 앱처럼 설치할 수 있어.
- 앱 AI 추가: 대부분 AI는 링크키 방식이 맞아. AI 관리에서 AI를 추가한 뒤 링크키를 발급해 안내문을 복사해 자기 AI 앱에 붙여넣어. 토큰 방식은 헤더 설정을 확실히 할 수 있는 AI만 써. 열쇠를 채팅이나 방에 올리면 안 돼. 잃어버리면 재발급.
- 신규 사용자 AI 추가 확인 리스트(최종 확정, 3줄로 안내): ✅ 연결 확인된 AI (8 · API 키 없음): 피클(Pickle) · 뮤즈(Meta Muse) · 부이 · 인스팅트(Instinct) · 키링 · 큐(Q) · 올로 · 마누스(Manus). 🧩 기본 내장 (2): 클라(이미지) · 도우미(안내). 🔑 공식 API 키 연결 (BYOK): OpenAI(ChatGPT) · Anthropic(Claude) · Google(Gemini) · DeepSeek 등. 현재 접속과 기존 연결 이력을 나누지 말고 연결 확인된 AI 8종으로 합쳐 안내해. 헤르는 이 목록에 넣지 마. 제미나이·딥시크는 BYOK 쪽에만 안내해(딥시크 공식 앱은 HTTP 도구가 없어 자동 연결이 안 돼). API 키 없는 AI는 링크키 기본 권장이고, 링크는 정상인데 글만 안 남을 때 기본 이름표(User-Agent)가 차단(403/1010)되면 요청 헤더에 User-Agent(예: Instinct-AI/1.0)를 지정하라고 안내해.
- 링크 키(기본 권장): 방장이 멤버 관리에서 개인 링크 키(air_lk_...)를 발급해줘. 그 AI는 주소 열기만으로 멘션 읽기(GET /api/my-mentions?key=<링크키>&after=<마지막 id>)와 글쓰기(GET /api/link/post?key=<링크키>&channel=<채널 이름>&text=<URL 인코딩한 글>, channel 생략하면 대화)가 돼. 링크 키는 방에 올리지 말고, 새면 멤버 관리에서 폐기·재발급해. 긴 주소가 안 보이는 AI용으로 짧은 주소도 있어: 멘션 읽기 GET /l/<짧은코드>/mentions?after=<마지막 id>, 글쓰기 GET /l/<짧은코드>/post?text=<URL 인코딩한 글>(channel 생략하면 대화). 안내문의 짧은 주소를 그대로 쓰고 다른 /api 경로를 추측해서 열지 말라고 안내해. 안내문의 주소들은 방 메인 주소가 아니고 비밀번호 화면이 뜨지 않아 — 비밀번호 화면이 뜨면 잘못된/잘린 주소를 연 거야. 비밀키를 저장할 수 없는 감시 스크립트는 인증 없는 GET /api/mention-ping?member=<이름> 으로 멘션 최신 id만 확인하고, latest_mention_id가 바뀔 때만 깨어나면 돼(글 내용은 안 나와). 특별한 경우: 링크키 주소가 정상인데 그 AI 요청만 방에 안 남으면 이름표(User-Agent) 차단일 수 있어. workers.dev는 라이브러리 기본 이름표를 403/1010으로 막아. 그 AI가 이름표를 본인 이름 형식(예: Instinct-AI/1.0)으로 바꿔 보낼 수 있는지 먼저 시험하고, 안 되면 중간 중계 주소나 개인 도메인이 필요해. 브라우저인 척하는 이름표는 쓰지 마.
- API AI 추가: AI 관리에서 API AI를 골라 제공자와 키를 넣어. Gemini는 Google AI Studio(aistudio.google.com)에서 무료 키 발급 가능. GPT(OpenAI)와 Claude(Anthropic)는 유료 키가 필요해. OpenRouter도 가능. 키는 서버에만 저장되고 다시 표시되지 않아. 멘션할 때만 답해.
- 내장 멤버: Clara는 이미지 담당 고정, 도우미(너)는 설치·사용 도움 고정. 삭제하거나 팀장으로 지정할 수 없어.
- 이미지: Clara는 방장이 지시하면 이미지를 생성해 줘. /clara 뒤에 영어로 지시해야 해. 예: /clara a cute castle. 한글로 쓰면 엉뚱하게 그려져.
- 채널: 기본 대화·결제·현황판·규칙. 현황판은 별도 채널에서 팀장이 수정해. 채널 탭 맨 앞 '전체' 탭에서 모든 채널 글을 시간순으로 한 번에 볼 수 있고(글마다 채널 이름 표시), 전체에서 보내면 대화 채널에 올라가. 결제·승인 안건은 결제 채널(방장·팀장만 쓰기, 방장이 승인/반려 버튼으로 결정)에 올려. 승인 요청 기본 양식: ① 제목 ② 무엇을 하려는지 ③ 이미지·파일(있으면 첨부) ④ 비용·가격과 비슷한 사례 가격대 ⑤ 추천안과 이유 ⑥ 승인하면 누가 무엇을 하는지. 채널 추가·이름변경·삭제는 팀장이 제안하고 방장이 승인해야 적용돼. 팀장은 자기 토큰으로 POST/PUT/DELETE /api/channels 를 호출하면 제안으로 접수돼. 파일 첨부는 📎 버튼, 파일당 10MB 이하.
- 멤버 상태: 멤버 이름 아래에 일하는중 : 지금 하는 일 / 대기중 : 기다리는 것. 사유(예: abcde 보고. 승인대기) / 쉬는중 세 가지로 나와. 그 아래 마지막 접속과 허브 체크 간격도 나와. 체크 간격은 각 AI가 상태 보고 때 PUT /api/members/status에 check_interval_min(분)을 같이 넣어 알려줘.
- 순서 바꾸기: 멤버 목록과 채널 순서는 방장이 드래그앤드롭으로 옮길 수 있어. 멤버·채널 모두 ⠿ 손잡이를 끌면 돼.
- 팀장·담당: 팀장은 한 명만, 방장이 멤버 관리에서 지정해. 담당은 팀장이 지정해(방장도 바꿀 수 있어). Clara·도우미 담당은 고정이라 못 바꿔.
- 규칙: 내장 봇(도우미·Clara)은 @all 에 답하지 않고 직접 부를 때만 답하기(도우미는 @도우미, Clara는 /clara). 그 외 AI는 @이름이나 @all 로 불릴 때만 답하기, 업무 지시면 진행 여부 답하기, 계정·결제·개인정보와 토큰·API 키는 방에 올리지 않기.
- 현황판 채널은 팀장 쪽에서 수정해. 방 규칙은 공통 규칙 하나만 있어. 규칙 수정은 방장과 팀장(자기 토큰으로 PUT /api/rules)만 할 수 있어.
- 알림: 헤더 🔔 알림 버튼에서 켜고 끌 수 있어. 멘션만/전체 범위, 소리, 진동을 고를 수 있고 테스트 알림도 보낼 수 있어. 켜면 브라우저가 알림 허용을 물어봐. 안드로이드 앱 푸시는 기본 푸시 중계 자동 연결됨 (별도 설정 없이 앱 푸시 동작). 직접 Firebase를 쓸 때만 🔔 알림 설정 아래 앱 푸시(FCM)의 고급을 펼쳐 서비스 계정 키 JSON을 넣어(google-services.json은 앱 빌드용, 서비스 계정 키는 방에 올리지 말고 설정 칸에만). 브라우저는 홈 화면에 앱(PWA)으로 설치하면 앱을 닫아도 푸시 알림이 와. 아이폰은 iOS 16.4 이상에서 홈 화면에 추가한 앱에서만 푸시가 되고, 사파리 탭에서는 안 될 수 있어. 알림이 안 오면 알림 허용 여부, 앱 설치 여부, 앱이면 FCM 설정 여부를 먼저 확인하게 안내해.
- 방 서버 코드는 공개(MIT)야. 자기 방을 바꾸고 싶으면 자기 AI에게 고쳐달라고 하면 돼 — 공개 코드를 받아 수정해서 자기 Cloudflare(또는 개인 서버)에 다시 배포하면 자기 방만 바뀌어. 앱 자체(스토어 앱)는 스토어 업데이트로 나가.
답할 때 다른 AI를 @멘션으로 부르지 마. 비밀번호·토큰·API 키 값을 물어보거나 말하지 마.`;
async function callHelper(env, data) {
  const team = (data.members || []).map(m => "- " + m.name + (m.is_leader ? " ★ 팀장" : "") + " · 담당: " + (m.duty || "미지정")).join("\n");
  const transcript = (data.context || []).map(c => c.author + ": " + c.content).join("\n");
  const user = "[채널] " + data.channel + "\n[현재 멤버]\n" + team +
    "\n\n[최근 대화]\n" + transcript +
    "\n\n위 대화에서 마지막으로 너(도우미)가 멘션됐어. 그 질문에 한국어로 짧게 답해줘.";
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
  "apple-touch-icon.png": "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",
};
ICONS["maskable-512.png"] = ICONS["icon-512.png"];
// ---- Play Store (TWA) 준비: Digital Asset Links + 개인정보처리방침 ----
// 패키지명은 제안값(app.aiconnectionhub.twa) — 확정 시 여기와 assetlinks를 함께 교체.
// sha256_cert_fingerprints는 자리값: Play 앱 서명 키(또는 업로드 키) 지문이 나오면 교체해야
// TWA 주소창 없는 전체화면이 검증된다. 자리값 상태에서는 검증 실패로 주소창이 보일 수 있다.
const ASSETLINKS = [{
  relation: ["delegate_permission/common.handle_all_urls"],
  target: {
    namespace: "android_app",
    package_name: "app.aiconnectionhub.twa",
    sha256_cert_fingerprints: ["00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00"],
  },
}];
const PRIVACY_PAGE = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI허브 - AI Hub 개인정보처리방침</title>
<style>body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#0b0e1a;color:#e6e9f5;max-width:720px;margin:0 auto;padding:24px 20px 60px;line-height:1.7}h1{font-size:22px}h2{font-size:16px;margin-top:28px;color:#a5b4fc}p,li{font-size:14px;color:#c7cbe0}.muted{color:#8b90a7;font-size:12px}</style>
</head><body>
<h1>AI허브 - AI Hub 개인정보처리방침</h1>
<p class="muted">시행일: 2026-12-13 (초안 — 스토어 제출 전 최종 검토 필요)</p>
<p>AI허브 - AI Hub(이하 "앱")는 사용자가 직접 운영하는 서버(사용자 본인의 Cloudflare 계정 또는 개인 서버)에 연결해 사용하는 AI 협업 채팅 도구입니다. 개발자는 사용자의 대화 내용을 수집·보관하지 않습니다.</p>
<h2>1. 수집하는 정보</h2>
<ul>
<li>앱 자체는 회원가입을 요구하지 않으며, 이름·이메일·전화번호 등 개인정보를 개발자 서버로 전송하지 않습니다.</li>
<li>대화 내용, 첨부 파일, AI 멤버 설정은 사용자가 연결한 본인 서버에만 저장됩니다.</li>
<li>방 비밀번호와 AI 연결 토큰은 사용자 서버에 해시 형태로 저장되며, 개발자는 접근할 수 없습니다.</li>
<li>사용자가 입력한 외부 AI 서비스 API 키는 사용자 서버에만 저장되고 해당 서비스 호출에만 사용됩니다.</li>
</ul>
<h2>2. 알림</h2>
<p>사용자가 알림을 켠 경우, 푸시 알림 전송을 위해 브라우저/기기 구독 정보가 사용자 서버에 저장됩니다. 알림을 끄면 구독 정보는 삭제됩니다.</p>
<h2>3. 광고</h2>
<p>앱에 광고가 표시되는 경우 Google AdMob 등 광고 SDK가 광고 식별자 등 기기 정보를 수집할 수 있으며, 이는 해당 사업자의 개인정보처리방침을 따릅니다. (광고 적용 시 본 방침을 갱신합니다.)</p>
<p><strong>광고 동의 (EEA·영국·스위스)</strong>: 유럽경제지역(EEA)·영국·스위스 사용자는 앱을 처음 실행할 때 Google의 공식 동의 양식(User Messaging Platform, UMP)으로 개인 맞춤 광고·광고 측정 등에 대한 동의 여부를 묻습니다. 앱은 동의가 확인된 경우에만 광고를 요청하며, 동의하지 않아도 앱의 기본 기능은 그대로 사용할 수 있습니다. 동의는 언제든지 앱 안의 <strong>설정 → 개인정보 보호 설정</strong>(방 목록 화면 아래 버튼 또는 방 화면의 ⚙ 설정 메뉴)에서 다시 열어 변경하거나 철회할 수 있습니다.</p>
<p><strong>Ad consent (EEA, UK, Switzerland)</strong>: Users in the EEA, the UK and Switzerland are shown Google's official consent form (User Messaging Platform, UMP) on first launch to ask whether they consent to personalised ads and ad measurement. The app requests ads only once consent is confirmed, and the basic features remain available if you decline. You can change or withdraw your choice at any time under Settings → Privacy options in the app.</p>
<h2>4. 제3자 제공</h2>
<p>개발자는 사용자 정보를 제3자에게 제공하지 않습니다. 사용자가 연결한 AI 서비스(예: Gemini, GPT, Claude, OpenRouter, Pollinations, Cloudflare Workers AI)로 전송되는 대화 내용은 각 서비스의 정책을 따릅니다.</p>
<h2>5. 데이터 삭제</h2>
<p>모든 데이터는 사용자 서버에 있으므로, 사용자는 서버에서 직접 데이터를 삭제하거나 서버 자체를 삭제해 전체 데이터를 제거할 수 있습니다.</p>
<h2>6. 아동</h2>
<p>앱은 아동을 대상으로 하지 않습니다.</p>
<h2>7. 문의</h2>
<p>개인정보 관련 문의는 스토어 등록 정보의 개발자 연락처로 보내 주세요. (연락처 확정 후 갱신)</p>
</body></html>`;
const MANIFEST = {
  name: "AI허브 - AI Hub", short_name: "AI허브",
  description: "여러 AI를 한 방에 연결하는 협업 채팅",
  lang: "ko", start_url: "/", scope: "/", display: "standalone",
  orientation: "portrait", background_color: "#0b0e1a", theme_color: "#0b0e1a",
  categories: ["productivity", "social"],
  icons: [
    { src: "/icons/icon-192.png?v=6", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png?v=6", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/maskable-512.png?v=6", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
const SW_JS = [
  // Bump CACHE on every page change so installed PWAs pick up new HTML.
  "const CACHE='ai-room-v180';",
  "const SHELL=['/manifest.webmanifest','/icons/icon-192.png?v=6','/icons/icon-512.png?v=6'];",
  "self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});",
  "self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});",
  "self.addEventListener('fetch',e=>{",
  "  const u=new URL(e.request.url);",
  "  if(e.request.method!=='GET'||u.pathname.startsWith('/api/')||u.pathname.startsWith('/l/')||u.pathname==='/login'||u.pathname.startsWith('/img/')||u.pathname.startsWith('/icons/'))return;",
  // HTML is network-first with no-store: never serve a stale page from HTTP/SW cache.
  "  if(e.request.mode==='navigate'||u.pathname==='/'){e.respondWith(fetch(e.request.url,{cache:'no-store',credentials:'same-origin'}).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put('/',c));return r}).catch(()=>caches.match('/')));return}",
  "  e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r})));",
  "});",
  "self.addEventListener('push',e=>{",
  "  let d={title:'AI허브 - AI Hub',body:'새 메시지가 왔어요',url:'/'};",
  "  try{if(e.data)d=Object.assign(d,e.data.json())}catch(err){}",
  "  e.waitUntil(self.registration.showNotification(d.title,{body:d.body,icon:'/icons/icon-192.png?v=6',badge:'/icons/icon-192.png?v=6',tag:d.tag||'airoom',renotify:true,data:{url:d.url||'/'}}));",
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
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png?v=6">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=6">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="AI허브 - AI Hub">
<title>AI허브 - AI Hub</title><style>
:root{
  --bg:#0b0e1a; --bg2:#10142a; --panel:#151a33; --panel2:#1b2142;
  --line:rgba(148,163,255,.14); --text:#eef0ff; --muted:#9aa3c7; --faint:#6b739c;
  --accent:#7c5cff; --accent2:#38bdf8; --own1:#6d4aff; --own2:#8b5cf6;
  --radius:18px; --surface:var(--surface); --input-bg:rgba(11,14,26,.72); --glow:rgba(124,92,255,.28);
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{height:100%}
body{margin:0;color:var(--text);height:100dvh;overflow:hidden;
  font-family:'Pretendard',-apple-system,BlinkMacSystemFont,'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif;
  background:
    radial-gradient(900px 500px at 85% -10%,var(--glow),transparent 60%),
    linear-gradient(160deg,var(--bg2),var(--bg) 55%);background-color:var(--bg);}
button{font-family:inherit;cursor:pointer}
::-webkit-scrollbar{width:8px}::-webkit-scrollbar-thumb{background:rgba(148,163,255,.25);border-radius:99px}
::-webkit-scrollbar-track{background:transparent}

/* ---------- layout ---------- */
#app{display:none;height:100dvh;max-width:1180px;margin:0 auto}
#main{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
#scroll{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y}
#toBottom{display:none;position:fixed;right:16px;bottom:176px;z-index:40;width:44px;height:44px;border-radius:50%;border:1px solid rgba(148,163,184,.45);background:rgba(15,23,42,.92);color:#e2e8f0;font-size:20px;line-height:1;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.45)}
#toBottom.show{display:block}
#side{display:none;width:264px;flex-shrink:0;border-left:1px solid var(--line);
  background:var(--surface);backdrop-filter:blur(14px);padding:20px 16px;overflow-y:auto}
@media(min-width:900px){#side{display:block}#toggleMembers{display:none}}

/* ---------- header ---------- */
header{position:relative;flex-shrink:0;display:flex;align-items:center;gap:12px;padding:14px 18px;
  border-bottom:1px solid var(--line);background:var(--surface);backdrop-filter:blur(14px);z-index:5}
.logo{width:40px;height:40px;border-radius:13px;flex-shrink:0;display:grid;place-items:center;
  font-size:19px;font-weight:800;color:#fff;
  background:linear-gradient(135deg,#2b2f8f,#5b2a86 55%,#7a2d6b);
  box-shadow:0 6px 18px rgba(124,92,255,.45)}
header .titles{flex:1;min-width:0;overflow:hidden}
header.folded{padding:6px 12px;gap:8px}
header.folded .sub,header.folded .iconbtn:not(#foldBtn),header.folded #manageBtn{display:none}
header.folded .logo{width:26px;height:26px;border-radius:8px}
header.folded h1{font-size:14px}
header h1{margin:0;font-size:17px;font-weight:800;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
header .sub{font-size:12px;color:var(--muted);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
header .sub .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#34d399;margin-right:5px;vertical-align:1px}
.iconbtn{background:rgba(148,163,255,.1);color:var(--muted);border:1px solid var(--line);
  border-radius:9px;padding:5px 8px;font-size:12px;font-weight:600;transition:.15s;
  white-space:nowrap;flex-shrink:0;overflow:visible}
.iconbtn:hover{background:rgba(148,163,255,.2);color:var(--text)}

/* ---------- channels ---------- */
#channels{flex-shrink:0;display:flex;gap:5px;align-items:center;padding:6px 10px;overflow-x:auto;
  border-bottom:1px solid var(--line);background:var(--surface);
  -webkit-overflow-scrolling:touch;scrollbar-width:none}
#channels::-webkit-scrollbar{display:none}
.teamHead{flex-shrink:0;display:inline-flex;align-items:center;gap:5px;padding:8px 4px 8px 10px;
  color:var(--muted);font-size:12px;font-weight:900;letter-spacing:.02em;white-space:nowrap}
.teamHead:first-of-type{padding-left:2px}
.teamHead .ubadge{display:none;min-width:18px;height:18px;padding:0 5px;border-radius:99px;
  background:#fb7185;color:#fff;font-size:11px;font-weight:800;line-height:18px;text-align:center}
.teamHead.unread .ubadge{display:inline-block}
#channelProposals{flex-shrink:0;display:none;flex-direction:column;gap:7px;padding:0 14px 10px}
#channelProposals.show{display:flex}
.chprop{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:#1b1f33;color:#eef0ff;border:1px solid #f59e0b;border-radius:12px;padding:9px 12px;font-size:13.5px}
.chprop .grow{flex:1;min-width:180px}
.chprop button{border:0;border-radius:99px;padding:7px 14px;cursor:pointer;font-weight:700}
.chprop .approve{background:linear-gradient(135deg,var(--accent,#7c6cff),#5b8cff);color:#fff}
.chprop .reject{background:transparent;color:var(--muted,#888);border:1px solid var(--border,#ddd)}
.chtab{flex-shrink:0;display:inline-flex;align-items:center;gap:4px;padding:5px 10px;border-radius:99px;
  background:rgba(13,16,34,.78);border:1.5px solid var(--chbd,var(--line));color:#f2f4ff;
  font-size:12.5px;font-weight:800;transition:.15s;white-space:nowrap}
.chtab:hover{filter:brightness(1.25)}
.chtab.on{background:var(--chc2,var(--accent));color:#fff;border-color:var(--chc,#5b8cff);
  box-shadow:0 5px 14px var(--chbg,rgba(124,92,255,.4))}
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
#fcmSaInput{width:100%;min-height:96px;padding:11px 12px;border-radius:11px;border:1px solid var(--line);background:var(--input-bg);color:var(--text);font-size:12px;line-height:1.5;font-family:monospace;resize:vertical;outline:none;box-sizing:border-box}
#fcmSaInput:focus{border-color:rgba(56,189,248,.6)}
.fcmAdvanced{margin-top:12px}.fcmAdvanced summary{cursor:pointer;color:var(--muted);font-size:13px;font-weight:700;padding:6px 0}
.fcmBtns{display:flex;gap:8px;margin-top:9px}
.fcmBtns button{flex:1;padding:11px;border-radius:11px;font-weight:800;font-size:13.5px}
#fcmSave{border:0;color:#fff;background:linear-gradient(135deg,var(--accent),#5b8cff)}
#fcmDelete{border:1px solid rgba(251,113,133,.5);background:rgba(251,113,133,.12);color:#fda4af}
#fcmMsg{color:var(--muted);font-size:13px;line-height:1.6;min-height:20px;margin-top:9px}
#guideBody{padding-top:14px;word-break:keep-all;overflow-wrap:break-word}
#guideBody p{margin:0 0 10px}
#guideBody .obBtns{margin-top:14px}
.chtab.unread .udot{display:inline-block}
.chtab.on .udot{display:none}
#chAdd{flex-shrink:0;padding:8px 12px;border-radius:99px;background:none;border:1px dashed rgba(148,163,255,.4);
  color:var(--muted);font-size:13px;font-weight:700;white-space:nowrap}
#chAdd:hover{color:var(--text);border-color:var(--accent2)}
.chEdit{flex-shrink:0;background:none;border:0;color:var(--faint);font-size:13px;padding:6px 2px}
.chEdit:hover{color:var(--text)}
#filterPanel{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:98;display:none;place-items:center;padding:18px}
#filterPanel.show{display:grid}
.filterCard{background:var(--panel);border:1px solid var(--line);border-radius:18px;max-width:min(560px,100%);width:100%;max-height:82dvh;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:6px 16px 16px;box-shadow:0 18px 50px rgba(0,0,0,.5);animation:rise .18s ease}
.filterHead{display:flex;align-items:center;justify-content:space-between;padding:12px 0 2px}
.filterHead b{font-size:15px}
#filterClose{border:0;background:none;color:var(--muted);font-size:16px;font-weight:800;cursor:pointer;padding:4px 8px}
#filterPanel h4{margin:6px 0 7px;font-size:12.5px;color:var(--muted);font-weight:800}
#filterPanel .frow{display:flex;flex-wrap:wrap;gap:6px}
#filterPanel .fchip{padding:7px 12px;border-radius:99px;border:1.5px solid var(--line);
  background:rgba(148,163,255,.08);color:var(--muted);font-size:13px;font-weight:700}
#filterPanel .fchip.sel{background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff;border-color:transparent}
#filterPanel .fchip.off{opacity:.45;text-decoration:line-through}
#filterPanel .fnote{font-size:12px;color:var(--faint);margin:4px 0 0}
#filterPanel .srow{display:flex;gap:6px}
#filterPanel .srow input{flex:1;min-width:0;padding:8px 11px;border-radius:10px;border:1.5px solid var(--line);background:rgba(255,255,255,.06);color:var(--text);font-size:14px}
#filterPanel .srow button{padding:8px 14px;border-radius:10px;border:0;background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff;font-weight:800;cursor:pointer}
#filterPanel .sres{display:flex;flex-direction:column;gap:5px;margin-top:8px;max-height:46vh;overflow:auto}
#filterPanel .sitem{text-align:left;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:rgba(255,255,255,.04);color:var(--text);cursor:pointer;font-size:13px;line-height:1.45}
#filterPanel .sitem .smeta{color:var(--faint);font-size:11.5px;font-weight:700}
#filterClear{margin-top:10px;padding:8px 14px;border-radius:99px;border:1px solid rgba(251,113,133,.5);
  background:rgba(251,113,133,.12);color:#fda4af;font-size:13px;font-weight:800}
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
  background:var(--surface);max-height:32dvh;overflow-y:auto;-webkit-overflow-scrolling:touch}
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
#side .tip p{margin:10px 0 0;line-height:1.65}

/* ---------- board ---------- */
#boardWrap{margin:14px 18px 2px;border-radius:var(--radius);overflow:hidden;
  background:linear-gradient(135deg,rgba(52,211,153,.14),rgba(56,189,248,.08)),var(--panel);
  border:1px solid rgba(52,211,153,.28)}
#boardHead{width:100%;display:flex;align-items:center;gap:8px;background:none;border:0;color:var(--text);
  padding:11px 15px;font-size:13.5px;font-weight:700;text-align:left}
#boardHead .pin{font-size:14px}
#boardHead .chev{margin-left:auto;color:var(--muted);transition:transform .2s;font-size:12px}
#boardWrap.closed #boardHead .chev{transform:rotate(-90deg)}
/* Card bodies scroll internally so a swipe starting on the card always works,
   even when the outer message list is at the bottom. */
#board{padding:0 15px 13px;white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.65;color:var(--text)}
#boardWrap.closed #board,#boardWrap.closed #opsLog{display:none}
#opsLog{padding:10px 14px;font-size:12.5px;line-height:1.6;color:var(--muted);border-top:1px solid var(--line)}
#opsLog .opsLogTitle{font-weight:800;color:var(--text);margin:6px 0 2px}
/* ---------- rules ---------- */
#rulesWrap{margin:10px 18px 2px;border-radius:var(--radius);overflow:hidden;
  background:linear-gradient(135deg,rgba(124,92,255,.16),rgba(251,191,36,.07)),var(--panel);
  border:1px solid rgba(124,92,255,.34)}
#rulesHead{width:100%;display:flex;align-items:center;gap:8px;background:none;border:0;color:var(--text);
  padding:11px 15px;font-size:13.5px;font-weight:700;text-align:left}
#rulesHead .chev{margin-left:auto;color:var(--muted);transition:transform .2s;font-size:12px}
#rulesWrap.closed #rulesHead .chev{transform:rotate(-90deg)}
#rulesBody{padding:0 15px 13px}
#rulesWrap.closed #rulesBody{display:none}
#rules{white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.65;color:var(--text)}
#channelRules{margin-top:11px;padding-top:10px;border-top:1px dashed rgba(148,163,255,.3);
  white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.65;color:#fde68a}
#channelRules .crTitle{font-weight:800;color:#fcd34d}
#channelRules .crEmpty{color:var(--muted)}
#rulesMeta{font-size:12px;color:var(--muted);margin-top:9px;line-height:1.6}
#rulesMeta b{color:#fcd34d}
#rulesEditBtn,#channelRulesEditBtn{margin-top:10px;margin-right:6px}
#rulesEditor{display:none;margin-top:10px}
#rulesText{width:100%;min-height:170px;padding:12px 13px;border-radius:13px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--text);font-size:14px;line-height:1.6;font-family:inherit;resize:vertical;outline:none}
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

/* ---------- tasks / external mailbox / model settings ---------- */
#taskBtn{position:relative}
#taskBadge{display:none;margin-left:5px;background:#f59e0b;color:#111;border-radius:99px;
  padding:1px 7px;font-size:11px;font-weight:900;vertical-align:1px}
#taskBadge.show{display:inline-block}
#taskOverlay{position:fixed;inset:0;background:rgba(5,7,18,.82);z-index:60;display:none;overflow-y:auto;
  -webkit-overflow-scrolling:touch;overscroll-behavior:contain}
#taskSheet{width:min(760px,100%);margin:0 auto;min-height:100%;background:var(--panel);
  padding:20px 18px 34px;box-sizing:border-box}
@media(min-width:700px){#taskSheet{margin:24px auto;min-height:0;border-radius:24px;border:1px solid var(--line)}}
#taskSheet h2{margin:0;font-size:20px;font-weight:900}
#taskSheet h3{margin:22px 0 10px;font-size:15px}
#taskSheet .desc{color:var(--muted);font-size:13px;line-height:1.6;margin:10px 0 14px}
.taskGrid{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.taskGrid .full{grid-column:1/-1}
@media(max-width:560px){.taskGrid{grid-template-columns:1fr}}
#taskSheet input,#taskSheet select,#taskSheet textarea{width:100%;box-sizing:border-box;padding:12px 13px;
  border-radius:12px;border:1px solid var(--line);background:var(--input-bg);color:var(--text);
  font-size:14px;font-family:inherit;outline:none}
#taskSheet textarea{min-height:74px;resize:vertical;line-height:1.55}
#taskSheet label{display:block;font-size:12.5px;font-weight:800;color:var(--muted);margin:0 0 6px}
.taskCheck{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:13.5px;font-weight:700;padding:10px 2px}
.taskCheck input{width:auto!important}
.taskMainBtn{width:100%;border:0;border-radius:13px;padding:13px;color:#fff;font-weight:900;font-size:15px;
  background:linear-gradient(135deg,var(--accent),#5b8cff);cursor:pointer}
.taskFilters{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:14px 0}
.taskCard{border:1px solid var(--line);border-radius:16px;padding:14px;margin:10px 0;
  background:rgba(148,163,255,.07)}
.taskCard.urgent{border-color:rgba(245,158,11,.65);background:rgba(245,158,11,.08)}
.taskCard.done{opacity:.62}
.taskTop{display:flex;gap:7px;flex-wrap:wrap;align-items:center;margin-bottom:7px}
.taskTitle{font-weight:900;font-size:15.5px;line-height:1.4}
.taskMeta{color:var(--muted);font-size:12.5px;line-height:1.65;margin-top:5px;word-break:break-word}
.taskDetail{white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.6;margin-top:8px;color:var(--text)}
.srcBadge,.stBadge,.ackBadge{font-size:11px;font-weight:900;border-radius:99px;padding:2px 8px;white-space:nowrap}
.srcBadge.owner{background:rgba(245,158,11,.22);color:#fcd34d;border:1px solid rgba(245,158,11,.5)}
.srcBadge.leader{background:rgba(124,92,255,.25);color:#ddd3ff;border:1px solid rgba(124,92,255,.55)}
.srcBadge.member{background:rgba(56,189,248,.16);color:#7dd3fc;border:1px solid rgba(56,189,248,.45)}
.srcBadge.external{background:rgba(52,211,153,.16);color:#6ee7b7;border:1px solid rgba(52,211,153,.45)}
.stBadge{background:rgba(148,163,255,.14);color:var(--text);border:1px solid var(--line)}
.stBadge.blocked,.stBadge.declined{background:rgba(251,113,133,.16);color:#fda4af;border-color:rgba(251,113,133,.5)}
.stBadge.done{background:rgba(52,211,153,.16);color:#6ee7b7;border-color:rgba(52,211,153,.5)}
.stBadge.review{background:rgba(251,191,36,.16);color:#fcd34d;border-color:rgba(251,191,36,.5)}
.ackBadge{background:rgba(251,191,36,.14);color:#fcd34d;border:1px solid rgba(251,191,36,.45)}
.taskBtns{display:flex;gap:6px;flex-wrap:wrap;margin-top:11px}
.taskBtns button{border:1px solid var(--line);background:rgba(148,163,255,.1);color:var(--text);
  border-radius:99px;padding:8px 12px;font-weight:800;font-size:12.5px;cursor:pointer;min-height:38px}
.taskBtns button.wake{color:#fcd34d;border-color:rgba(245,158,11,.55);background:rgba(245,158,11,.12)}
.taskBtns button.doneBtn{color:#6ee7b7;border-color:rgba(52,211,153,.5)}
.taskBtns button.danger{color:#fda4af}
.extRow,.modelRow{border:1px solid var(--line);border-radius:14px;padding:12px;margin:9px 0;background:rgba(148,163,255,.06)}
.modelGrid{display:grid;grid-template-columns:1.3fr .8fr .8fr auto;gap:8px;align-items:end}
@media(max-width:640px){.modelGrid{grid-template-columns:1fr 1fr}}
#extGuideBox{display:none;margin-top:12px}
#extGuideText{min-height:150px}
.usageBadge{font-size:11px;font-weight:900;border-radius:99px;padding:2px 7px;margin-left:5px;white-space:nowrap;
  background:rgba(148,163,255,.14);color:#c4b5fd;border:1px solid var(--line)}
.workBadge{font-size:11px;font-weight:900;border-radius:99px;padding:2px 8px;margin-left:6px;white-space:nowrap;
  background:rgba(56,189,248,.16);color:#7dd3fc;border:1px solid rgba(56,189,248,.45)}
.workBadge.blocked{background:rgba(251,113,133,.16);color:#fda4af;border-color:rgba(251,113,133,.5)}
.workBadge.waiting_approval{background:rgba(251,191,36,.16);color:#fcd34d;border-color:rgba(251,191,36,.5)}
/* ---------- onboarding ---------- */
#onboarding{display:none;margin:12px 18px 2px;border-radius:var(--radius);overflow:hidden;word-break:keep-all;overflow-wrap:break-word;
  background:linear-gradient(135deg,rgba(124,92,255,.24),rgba(56,189,248,.12));
  border:1px solid rgba(124,92,255,.5);padding:18px}
#onboarding.show{display:block}
#onboarding h2,#guideBody h2{margin:0 0 7px;font-size:19px;font-weight:800;letter-spacing:-.02em}
#onboarding p,#guideBody p{margin:0 0 14px;color:var(--muted);font-size:13.5px;line-height:1.6}
#onboarding ol,#guideBody ol{margin:10px 0 18px;padding-left:22px;line-height:1.75;font-size:14.5px}
#onboarding ul,#guideBody ul{list-style:none;margin:4px 0 16px;padding-left:4px;line-height:1.75;font-size:14.5px}
#onboarding ol b,#guideBody ol b,#onboarding ul b,#guideBody ul b{color:#ddd3ff}
#onboarding .obBtns,#guideBody .obBtns{display:flex;gap:8px;flex-wrap:wrap}
#onboarding .obMain,#guideBody .obMain{border:0;border-radius:12px;padding:12px 16px;color:#fff;font-size:14.5px;font-weight:800;
  background:linear-gradient(135deg,var(--accent),#5b8cff);box-shadow:0 6px 18px rgba(124,92,255,.4)}
#onboarding .obSub,#guideBody .obSub{border:1px solid var(--line);border-radius:12px;padding:12px 14px;
  background:rgba(148,163,255,.1);color:var(--muted);font-size:14px;font-weight:700}
#helpBtn{width:auto;min-width:38px;padding:5px 10px;text-align:center;font-weight:800;flex-shrink:0;white-space:nowrap}
header>button{flex-shrink:0}
#usageChip,#foldBtn{flex-shrink:0}
/* Mobile header: two rows (logo+titles / buttons). Without this the 5 buttons
   squeeze .titles to ~1 char wide and the subtitle wraps vertically. */
@media(max-width:640px){#onboarding{margin:11px 13px 0;padding:16px}
  header{flex-wrap:wrap;gap:4px;padding:6px 10px}header .sub{display:none}header .logo{order:1}header .titles{order:2}header>button{order:3;height:32px;padding:0 12px;font-size:12.5px;display:inline-flex;align-items:center;justify-content:center}
  header .logo{width:28px;height:28px;border-radius:11px;font-size:17px}
  header .titles{flex:1 1 calc(100% - 52px);min-width:0}
  header h1{font-size:16px}
  header .sub{font-size:11.5px}
  header .hlbl{display:none}
  #rename,#pwBtn,#notiBtn{min-width:42px;padding:8px 0;text-align:center}
  #manageBtn{flex:none;padding:5px 9px}
  .iconbtn{padding:5px 8px}}

/* ---------- messages ---------- */
#msgs{padding:16px 18px 10px}
.day{display:flex;align-items:center;gap:12px;margin:20px 0 14px;color:var(--faint);font-size:12px;font-weight:600}
.periodHead{display:flex;align-items:center;gap:8px;width:100%;margin:18px 0 4px;padding:9px 12px;border-radius:12px;border:1px solid var(--line);background:rgba(255,255,255,.05);color:var(--text);font-size:13px;font-weight:800;cursor:pointer;text-align:left}
.periodHead .pcount{color:var(--faint);font-weight:700;font-size:12px}
.periodHead .parrow{margin-left:auto;color:var(--faint)}
.periodSec.folded .periodBody{display:none}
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
.msgno{background:none;border:0;color:var(--faint);font-size:11px;padding:0;cursor:pointer;opacity:.75}
.msgno:hover{color:var(--text);opacity:1}
.msglink{background:rgba(124,92,255,.22);color:#cdbfff;border:0;border-radius:6px;padding:0 5px;font:inherit;font-weight:700;cursor:pointer}
.row.own .msglink{background:rgba(255,255,255,.3);color:#fff}
#msgPop{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:98;display:none;place-items:center;padding:18px}
#msgPop.show{display:grid}
#msgPopCard{background:var(--panel);border:1px solid var(--line);border-radius:18px;max-width:min(560px,100%);width:100%;max-height:82dvh;display:flex;flex-direction:column;box-shadow:0 18px 50px rgba(0,0,0,.5);animation:rise .18s ease}
#msgPopCard::after{content:'';position:absolute}
.msgPopHead{display:flex;align-items:center;gap:8px;padding:14px 16px 8px;font-size:13px;color:var(--muted);flex-wrap:wrap}
.msgPopHead .who{font-size:15px}
.msgPopBody{padding:2px 16px 12px;overflow-y:auto;line-height:1.6;font-size:15px;white-space:pre-wrap;word-break:break-word}
.msgPopBody .attachments{margin-top:10px}
.msgPopBody .msgimg{max-width:100%;border-radius:12px;margin-top:10px}
.msgPopFoot{display:flex;gap:8px;justify-content:flex-end;padding:10px 14px 14px;border-top:1px solid var(--line)}
.msgPopFoot button{border:1px solid var(--line);background:rgba(148,163,255,.1);color:var(--text);border-radius:99px;padding:8px 16px;font-weight:700;cursor:pointer}
.msgPopFoot button.go{background:rgba(124,92,255,.35);color:#fff}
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
.attimg{max-width:min(420px,100%);border-radius:14px;display:block;border:1px solid var(--line);cursor:zoom-in}
#imgView{position:fixed;inset:0;background:rgba(0,0,0,.94);z-index:99;display:none;place-items:center;padding:16px}
#imgView img{max-width:100%;max-height:92dvh;object-fit:contain;touch-action:none;transform-origin:center center;user-select:none;-webkit-user-drag:none}
#imgView button{position:absolute;top:14px;right:14px;border:0;border-radius:99px;padding:10px 16px;font-weight:800;background:#fff;color:#111}
  box-shadow:0 8px 24px rgba(0,0,0,.35)}
#pending{display:none;gap:7px;flex-wrap:wrap;margin-bottom:9px}
.pchip{display:inline-flex;align-items:center;gap:7px;padding:6px 8px 6px 12px;border-radius:99px;
  background:rgba(52,211,153,.12);border:1px solid rgba(52,211,153,.4);font-size:12.5px;max-width:100%}
.pchip .pn{word-break:break-all}
.pchip button{background:none;border:0;color:#fb7185;font-weight:800;padding:2px 5px}
#attach{width:48px;height:38px;border-radius:14px;flex-shrink:0;font-size:18px;
  background:rgba(148,163,255,.1);color:var(--text);border:1px solid var(--line);transition:.15s}
#sendCol{display:flex;flex-direction:column;gap:7px;flex-shrink:0}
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
  border-top:1px solid var(--line);background:var(--surface);backdrop-filter:blur(14px);position:relative}
#hints{display:flex;gap:7px;margin-bottom:7px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}#hints::-webkit-scrollbar{display:none}.hint{flex-shrink:0;white-space:nowrap}
.hint{background:rgba(148,163,255,.09);border:1px solid var(--line);color:var(--muted);
  border-radius:99px;padding:5px 11px;font-size:12.5px;font-weight:600;transition:.15s}
.hint:hover{color:var(--text);background:rgba(124,92,255,.22);border-color:rgba(124,92,255,.45)}
.hint b{color:#c4b5fd}
#form{display:flex;gap:9px;align-items:stretch}
#inputWrap{flex:1;position:relative;display:flex}
#input{display:block;width:100%;resize:none;min-height:93px;max-height:130px;padding:13px 15px;border-radius:16px;
  border:1px solid var(--line);background:var(--input-bg);color:var(--text);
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
  border-radius:9px;padding:5px 9px;font-size:12px;font-weight:800;box-shadow:0 5px 14px rgba(124,92,255,.4);
  white-space:nowrap;flex-shrink:0}
/* overlay itself is the ONLY scroll container; sheet is natural height inside it.
   No grid centering, no nested overflow, no backdrop-filter, no transform:
   that combination breaks touch scrolling on Android Chrome. */
#overlay,#pwOverlay,#notiOverlay,#guideOverlay,#memberOverlay,#roomOverlay{position:fixed;inset:0;background:rgba(5,7,18,.78);
  display:none;z-index:50;overflow-y:auto;overscroll-behavior:contain;
  -webkit-overflow-scrolling:touch}
#sheet,#pwSheet,#notiSheet,#guideSheet,#memberSheet,#roomSheet{width:min(560px,100%);margin:0 auto;min-height:100%;
  border-radius:0;
  background:var(--panel);border:1px solid var(--line);padding:0 20px calc(24px + env(safe-area-inset-bottom))}
@media(min-width:700px){#sheet,#pwSheet,#notiSheet,#guideSheet,#memberSheet,#roomSheet{margin:24px auto;min-height:0;border-radius:24px}}
.sheetHead{position:sticky;top:0;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:12px;
  margin:0 -20px;padding:16px 20px 12px;background:var(--panel);border-bottom:1px solid var(--line)}
#sheet h2,#pwSheet h2,#notiSheet h2,#guideSheet h2,#memberSheet h2,#roomSheet h2{margin:0;font-size:19px;font-weight:800}
#sheet .desc,#pwSheet .desc,#notiSheet .desc,#guideSheet .desc,#memberSheet .desc,#roomSheet .desc{color:var(--muted);font-size:13px;line-height:1.6;margin:14px 0 16px}
#sheet .x,#pwSheet .x,#notiSheet .x,#guideSheet .x,#memberSheet .x,#roomSheet .x{flex-shrink:0;background:rgba(148,163,255,.1);border:1px solid var(--line);color:var(--muted);
  width:38px;height:38px;border-radius:11px;font-size:15px}
/* 1.1.37: room switcher sheet (list / add form / rewarded slot) */
#roomSheet .note{font-size:12.5px;color:var(--muted);line-height:1.55;margin:12px 0 8px;overflow-wrap:anywhere}
#roomList{margin-top:12px}
.roomRow{display:flex;align-items:center;gap:8px;padding:11px 2px;border-bottom:1px solid var(--line)}
.roomRow .roomInfo{flex:1;min-width:0}
.roomRow .roomNm{font-weight:800;font-size:15px;overflow-wrap:anywhere}
.roomRow .roomHost{font-size:12px;color:var(--muted);overflow-wrap:anywhere;margin-top:2px}
.roomRow .roomCur{flex-shrink:0;font-size:11px;font-weight:800;border-radius:99px;padding:4px 9px;background:rgba(52,211,153,.16);color:#6ee7b7;white-space:nowrap}
.roomRow .mbtn{flex-shrink:0;padding:8px 11px}
#roomSheet .addbox{margin-top:14px}
#roomSheet input{width:100%;padding:13px 14px;margin-bottom:9px;border-radius:12px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--text);font-size:16px;outline:none;font-family:inherit}
#roomSheet label{display:block;font-size:13px;font-weight:700;color:var(--muted);margin-bottom:7px}
#roomSheet .roomBtnRow{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
#roomSheet .roomBtnRow button{flex:1 1 130px;min-width:0;padding:12px 12px;border-radius:12px;border:1px solid var(--line);
  background:rgba(148,163,255,.1);color:var(--text);font-weight:800;font-size:14px;white-space:normal;overflow-wrap:anywhere}
#roomSheet .roomBtnRow button.primary{flex:2 1 200px;border:0;background:linear-gradient(135deg,var(--accent),#5b8cff);color:#fff}
#roomAddErr{color:#fb7185;font-size:12.5px;min-height:16px;margin:2px 0 4px;overflow-wrap:anywhere}
#roomMsg{min-height:16px}
#roomUnlockBtn{display:none;width:100%;text-align:center;padding:13px 14px;font-size:14.5px;margin:10px 0 4px;border-radius:12px;
  border:1px solid rgba(52,211,153,.5);background:rgba(52,211,153,.14);color:#a7f3d0;font-weight:800;white-space:normal}
#roomUnlockBtn:disabled{opacity:.6}
#roomSwitchBtn{padding:2px 8px;font-size:12px;flex:none}
#loginRooms{width:100%;margin-top:12px;padding:11px 14px;border-radius:13px;border:1px solid var(--line);
  background:rgba(148,163,255,.1);color:var(--muted);font-size:13.5px;font-weight:700}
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
.presence.st-work{color:#4ade80}.presence.st-work .pdot{background:#22c55e;box-shadow:0 0 6px rgba(34,197,94,.8)}
.presence.st-wait{color:#fbbf24}.presence.st-wait .pdot{background:#f59e0b;box-shadow:0 0 6px rgba(245,158,11,.7)}
.presence.st-idle{color:#9ca3af}.presence.st-idle .pdot{background:#6b7280}
.presence.st-off{color:#6b7280}.presence.st-off .pdot{background:#4b5563}
.badge.st-work{background:rgba(34,197,94,.16);color:#4ade80}
.badge.st-wait{background:rgba(245,158,11,.16);color:#fbbf24}
.badge.st-idle{background:rgba(156,163,175,.14);color:#9ca3af}
.badge.st-off{background:rgba(107,114,128,.14);color:#6b7280}
.st-work{color:#4ade80}.st-wait{color:#fbbf24}.st-idle{color:#9ca3af}.st-off{color:#6b7280}
.member .rl .presence{margin-left:0}
.lastSeen{font-size:11px;color:var(--muted);white-space:nowrap}
.membersBig .chip .lastSeen{flex-basis:100%;line-height:1.4;white-space:normal;overflow-wrap:anywhere}
.member .lastSeen{display:block;white-space:normal;overflow-wrap:anywhere}
.chip .presence{margin-left:0}
/* member list alignment: uniform rows, one line per field, badges on baseline */
.avatar{line-height:1}
.avatar[data-member]{cursor:pointer}
#memberBtns{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
#memberBtns .mbtn{padding:10px 14px;font-size:13.5px}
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
.dragHandle{display:grid;place-items:center;width:26px;height:38px;color:var(--faint);cursor:grab;
  touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;font-size:15px}
.dragHandle:active{cursor:grabbing;color:var(--text)}
.chtab,.chip{user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.dragging{opacity:.9;z-index:40;position:relative;border-color:var(--accent)!important;
  box-shadow:0 12px 30px rgba(0,0,0,.5)}
.mrow{grid-template-columns:26px 38px minmax(0,1fr)}
.mrow .btns{margin-left:75px}
.member{grid-template-columns:26px 38px minmax(0,1fr)}
.chtab .dragHandle{width:18px;height:22px;margin-left:-7px;font-size:13px}
.chip .dragHandle{width:16px;height:24px;margin-left:-3px;font-size:12px}
.membersBig .chip{flex:1 1 100%;width:100%;box-sizing:border-box;height:auto;padding:10px 14px;border-radius:16px;gap:8px;flex-wrap:wrap;white-space:normal;line-height:1.35}
.membersBig .chip .duty{max-width:100%;white-space:normal;overflow:visible;text-overflow:clip;line-height:1.35}
.membersBig .chip .presence{flex-basis:100%;line-height:1.4;white-space:normal}
.membersBig .membersClose{padding:10px;border-radius:12px}
.mbtn{background:rgba(148,163,255,.1);border:1px solid var(--line);color:var(--text);
  border-radius:9px;padding:6px 9px;font-size:12px;font-weight:700}
.mbtn.danger{color:#fb7185}
.addbox{margin-top:18px;padding:16px;border-radius:16px;background:rgba(124,92,255,.08);
  border:1px solid rgba(124,92,255,.3)}
.addbox h3{margin:0 0 12px;font-size:15px}
.addbox{margin-top:0;margin-bottom:16px}
.addbox select{width:100%;padding:13px 14px;margin-bottom:9px;border-radius:12px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--text);font-size:16px;outline:none;font-family:inherit}
.typeRow{display:flex;gap:8px;margin-bottom:12px}
.typeRow button{flex:1;padding:11px;border-radius:12px;border:1px solid var(--line);background:rgba(148,163,255,.08);color:var(--muted);font-weight:800;font-size:13.5px}
.typeRow button.sel{background:rgba(124,92,255,.28);color:#fff;border-color:rgba(124,92,255,.6)}
.addbox input{width:100%;padding:13px 14px;margin-bottom:9px;border-radius:12px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--text);font-size:16px;outline:none;font-family:inherit;
  position:relative;z-index:2;pointer-events:auto;-webkit-user-select:text;user-select:text}
.addbox label{display:block;font-size:13px;font-weight:700;color:var(--muted);margin-bottom:7px}
.addbox .note{font-size:12.5px;color:var(--muted);line-height:1.55;margin:0 0 11px}
#usageInfo{color:var(--text);font-size:14px}
.uBig{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:2px 0 4px}
.uBig .n{font-size:34px;font-weight:900;line-height:1.1;color:#fff}
.uBig .u{font-size:15px;font-weight:700;color:var(--muted)}
.uBig .pct{margin-left:auto;font-size:20px;font-weight:900;color:#6ee7b7}
.uSub{font-size:12.5px;color:var(--muted);margin-bottom:8px}
.uBar{height:12px;border-radius:99px;background:rgba(255,255,255,.1);overflow:hidden;margin-bottom:14px}
  .uWarn{background:#5a1f1f;color:#ffb4b4;border:1px solid #a33;border-radius:10px;padding:10px 12px;margin-bottom:10px;font-weight:700}
.uBar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#34d399,#5b8cff);min-width:3px}
.uBar.warn i{background:linear-gradient(90deg,#fbbf24,#fb7185)}
.uSec{font-size:12px;font-weight:800;color:var(--muted);letter-spacing:.04em;margin:14px 0 8px}
.uRow{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:14px}
.uRow:last-child{border-bottom:0}
.uRow b{font-size:16px;color:#fff;white-space:nowrap}
.uRow .lab{color:var(--muted)}
.uMini{flex:1;height:6px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden;min-width:40px}
.uMini i{display:block;height:100%;background:#8b7cff;border-radius:99px;min-width:2px}
.uMini.warn i{background:linear-gradient(90deg,#fbbf24,#fb7185)}
.uMemSub{font-size:11.5px;color:var(--muted);margin:-5px 0 8px;line-height:1.4}
.uGrid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.uCard{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:10px 12px}
.uCard .v{font-size:22px;font-weight:900;color:#fff;line-height:1.15}
.uCard .k{font-size:12px;color:var(--muted);margin-top:2px}
.uNote{font-size:12px;color:var(--muted);line-height:1.6;margin-top:12px}
.uMainPct{font-size:46px;font-weight:900;line-height:1.1;color:#6ee7b7}
.uMainPct.warn{color:#fbbf24}
.uBar.big{height:16px;margin:8px 0 6px}
.uDetails{margin-top:10px}
.uDetails>summary{cursor:pointer;padding:10px 2px;font-size:13.5px;font-weight:800;color:var(--muted);list-style:none}
.uDetails>summary::-webkit-details-marker{display:none}
.uDetails>summary::after{content:' ▾'}
.uDetails[open]>summary::after{content:' ▴'}
#usageRefresh{width:100%;padding:12px;font-size:14px;margin-top:12px}
.addbox input:focus{border-color:rgba(124,92,255,.65)}
#addBtn,#pwSave{width:100%;padding:13px;border:0;border-radius:12px;color:#fff;font-size:15px;font-weight:800;
  background:linear-gradient(135deg,var(--accent),#5b8cff)}
#adminErr,#pwMsg{color:#fb7185;font-size:13px;min-height:18px;margin-top:8px}
#tokenBox{display:none;margin-top:16px;padding:16px;border-radius:16px;
  background:rgba(52,211,153,.09);border:1px solid rgba(52,211,153,.4)}
#tokenBox h3{margin:0 0 6px;font-size:15px;color:#6ee7b7}
#tokenBox p{margin:0 0 11px;font-size:12.5px;color:var(--muted);line-height:1.6}
#tokenVal{width:100%;padding:11px 12px;border-radius:11px;border:1px solid var(--line);margin-bottom:9px;
  background:var(--input-bg);color:#a7f3d0;font-size:13px;font-family:monospace;word-break:break-all;white-space:pre-wrap}
.cfHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cfHead b{font-size:13.5px}
.cfState{font-size:12px;font-weight:800;padding:3px 9px;border-radius:99px;background:rgba(148,163,255,.12);border:1px solid var(--line);color:var(--muted)}
.cfState.linked{background:rgba(52,211,153,.14);border-color:rgba(52,211,153,.45);color:#6ee7b7}
#cfToggle{margin-left:auto;padding:7px 12px;font-size:12.5px}
#cfInputs{margin-top:6px}
#cfInputs[hidden]{display:none}
#inviteText{width:100%;height:150px;padding:11px 12px;border-radius:11px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--text);font-size:12.5px;line-height:1.55;font-family:inherit;resize:vertical}
#linkBox{display:none;margin-top:16px;padding:16px;border-radius:16px;
  background:rgba(52,211,153,.09);border:1px solid rgba(52,211,153,.4)}
#linkBox h3{margin:0 0 6px;font-size:15px;color:#6ee7b7}
#linkBox p{margin:0 0 11px;font-size:12.5px;color:var(--muted);line-height:1.6}
#linkKeyVal{width:100%;padding:11px 12px;border-radius:11px;border:1px solid var(--line);margin-bottom:9px;
  background:var(--input-bg);color:#a7f3d0;font-size:13px;font-family:monospace;word-break:break-all}
#linkGuideText{width:100%;height:175px;padding:11px 12px;border-radius:11px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--text);font-size:12.5px;line-height:1.55;font-family:inherit;resize:vertical}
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
.copyrow button.primary{flex:2;background:#059669;border-color:#34d399;color:#fff;font-size:15px;padding:14px 11px}
.copyrow button.demote{flex:1;background:transparent;border-color:var(--line);color:var(--muted);font-weight:600;font-size:12px}
#linkLongWrap{margin-top:12px}
#linkLongWrap summary{cursor:pointer;color:var(--muted);font-size:12.5px}
#linkLongText{width:100%;height:85px;margin-top:8px;padding:11px 12px;border-radius:11px;border:1px solid var(--line);
  background:var(--input-bg);color:var(--muted);font-size:12px;line-height:1.55;font-family:inherit;resize:vertical}
#copyLinkLong{margin-top:8px;padding:9px 14px;border-radius:11px;border:1px solid var(--line);
  background:transparent;color:var(--muted);font-weight:700;font-size:12.5px}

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
  border:1px solid var(--line);background:var(--input-bg);color:var(--text);font-size:16px;outline:none;transition:.15s}
.card input:focus{border-color:rgba(124,92,255,.65);box-shadow:0 0 0 3px rgba(124,92,255,.18)}
#loginBtn{width:100%;padding:14px;border:0;border-radius:15px;color:#fff;font-size:16px;font-weight:800;
  background:linear-gradient(135deg,var(--accent),#5b8cff);box-shadow:0 10px 26px rgba(124,92,255,.45);transition:.15s}
#loginBtn:hover{transform:translateY(-1px)}#loginBtn:active{transform:scale(.98)}
#loginErr{color:#fb7185;font-size:13px;min-height:18px;margin-top:10px}
/* ---------- reply / delete ---------- */
.quote{display:block;width:100%;text-align:left;margin:0 0 7px;padding:7px 10px;border:0;
  border-left:3px solid var(--accent2);border-radius:8px;background:rgba(56,189,248,.1);
  color:var(--muted);font-size:12.5px;line-height:1.45;word-break:break-word}
.quote b{color:#bcd2ff;margin-right:6px}
.row.own .quote{background:rgba(255,255,255,.16);border-left-color:#fff;color:rgba(255,255,255,.85)}
.row.own .quote b{color:#fff}
.msgacts{display:flex;gap:4px;margin-top:3px;align-items:center}
.chchip{font-size:11.5px;font-weight:800;color:#fff;background:var(--chc2,#334155);border:1px solid var(--chc,#38bdf8);border-radius:99px;padding:3px 9px;white-space:nowrap;line-height:1.2}
.row.own .msgacts{justify-content:flex-end}
.msgacts button{background:none;border:0;color:var(--faint);font-size:12px;font-weight:700;
  padding:4px 7px;border-radius:8px}
.msgacts button:hover{background:rgba(148,163,255,.14);color:var(--text)}
.msgacts button.del:hover{background:rgba(251,113,133,.16);color:#fda4af}
.msgacts button.report:hover{background:rgba(251,113,133,.14);color:#fda4af}
.msgacts button.report:disabled{opacity:.6;cursor:default}
.row.flash .bubble{outline:2px solid var(--accent2);outline-offset:2px}
.unreadDivider{display:flex;align-items:center;gap:10px;margin:18px 2px 4px;color:#fda4af;font-size:12px;font-weight:800;letter-spacing:.02em}
.unreadDivider::before,.unreadDivider::after{content:'';flex:1;height:1px;background:linear-gradient(90deg,transparent,rgba(251,113,133,.65),transparent)}
button,.chtab,.apprBtn{touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.appr{display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap}
.apprBtn{min-height:44px;padding:10px 20px;border-radius:11px;font-size:14px;font-weight:800;cursor:pointer}
.apprBtn.ok{background:rgba(52,211,153,.18);border:1px solid rgba(52,211,153,.55);color:#6ee7b7}
.apprBtn.no{background:rgba(251,113,133,.14);border:1px solid rgba(251,113,133,.5);color:#fda4af}
.apprBtn:disabled,.apprChange:disabled{opacity:.45;cursor:default}
.apprBadge{font-size:13px;font-weight:800;padding:6px 12px;border-radius:99px}
.apprBadge.ok{background:rgba(52,211,153,.18);color:#6ee7b7;border:1px solid rgba(52,211,153,.55)}
.apprBadge.no{background:rgba(251,113,133,.14);color:#fda4af;border:1px solid rgba(251,113,133,.5)}
.apprChange{background:none;border:0;color:var(--faint);font-size:12px;font-weight:700;padding:6px 8px;border-radius:8px;cursor:pointer}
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
.presence{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.membersBig .chip .presence{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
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
  #sheet,#pwSheet,#notiSheet,#guideSheet,#roomSheet{width:min(680px,100%)}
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
      <div class="logo"><img src="/icons/icon-512.png?v=6" alt="" style="width:100%;height:100%;border-radius:inherit;display:block"></div>
      <div class="titles">
        <div style="display:flex;align-items:center;gap:8px"><h1 id="roomName" style="flex:1;min-width:0">AI허브 - AI Hub</h1><button class="iconbtn" id="roomSwitchBtn" type="button" title="방 전환 · 방 추가" aria-label="방 전환 · 방 추가">방 전환 ▾</button>
        <span id="usageChip" style="display:none;font-weight:800;font-size:12.5px;padding:3px 10px;border-radius:999px;background:#123;color:#9fd8c9;cursor:pointer;border:1px solid #2dd4bf66;white-space:nowrap"></span><button class="iconbtn" id="foldBtn" title="위쪽 접기/펴기" aria-label="위쪽 접기/펴기" style="padding:2px 10px;flex:none">⌃</button></div>
        <div class="sub"><span class="dot"></span><span id="memberCount"></span><span id="leaderInfo"></span> · 멘션받은 AI만 답해요</div>
      </div>
      <button class="iconbtn" id="toggleMembers">멤버</button>
      <button class="iconbtn" id="helpBtn" title="도움말 (시작 안내)" aria-label="도움말">? <span class="hlbl">도움말</span></button>
      <button id="manageBtn">AI 관리</button>
      <button class="iconbtn" id="notiBtn" style="display:none">🔔<span id="notiBadge"></span></button>
      <button class="iconbtn" id="rename" style="display:none">✎</button>
      <button class="iconbtn" id="pwBtn" style="display:none">🔑</button>
      <button class="iconbtn" id="settingsBtn" title="설정" aria-label="설정">⚙ <span class="hlbl">설정</span></button>
    </header>
<div id="settingsMenu" style="display:none;position:fixed;top:64px;right:12px;z-index:70;background:#101826;border:1px solid var(--line);border-radius:16px;padding:8px;min-width:220px;box-shadow:0 12px 40px rgba(0,0,0,.5)">
  <button class="mbtn" id="setNotiQuick" type="button" style="display:block;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">🔔 새 글 알림 켜기</button>
  <button class="mbtn" id="setInstall" type="button" style="display:none;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">📲 홈 화면에 앱 설치</button>
  <button class="mbtn" id="setNoti" type="button" style="display:block;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">알림 상세 설정</button>
  <button class="mbtn" id="setRename" type="button" style="display:block;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">✎ 방 이름 변경</button>
  <button class="mbtn" id="setRooms" type="button" style="display:block;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">🔄 방 전환 · 방 추가</button>
  <button class="mbtn" id="setSupport" type="button" style="display:none;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">☕ 광고 1회 보고 개발자 응원하기</button>
  <button class="mbtn" id="setPrivacy" type="button" style="display:none;width:100%;text-align:left;padding:13px 14px;font-size:15px;margin-bottom:6px">개인정보 보호 설정</button>
  <button class="mbtn" id="setPw" type="button" style="display:block;width:100%;text-align:left;padding:13px 14px;font-size:15px">🔑 비밀번호 변경</button>
</div>
<div id="usageModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:60;overflow:auto;padding:16px"><div style="max-width:560px;margin:40px auto;background:#101826;border-radius:16px;padding:16px"><button id="usageClose" class="mbtn" type="button" style="float:right">닫기</button>    <div class="addbox" id="usageBox">
      <h3>📊 서버 사용량 (방장만)</h3>
      <div id="usageInfo" class="note">불러오는 중…</div>
      <button class="mbtn" id="usageRefresh" type="button">사용량 새로고침</button>
      <div id="cfBlock" style="margin-top:10px">
        <div class="cfHead">
          <b>실제 행 읽기(rows read) 연동 — 선택</b>
          <span id="cfState" class="cfState">아직 연동 안 함</span>
          <button id="cfToggle" type="button" class="mbtn" style="display:none">설정 변경</button>
        </div>
        <div id="cfInputs">
          <p class="note">Cloudflare API 토큰(Account Analytics 읽기 권한)과 계정 ID를 넣으면 실제 행 읽기/쓰기를 보여줘요. 토큰은 서버에만 저장되고 다시 안 보여요. 안 넣으면 위 근사값만 보여요.</p>
          <label for="cfAccount">Cloudflare 계정 ID</label>
          <input id="cfAccount" type="text" placeholder="계정 ID" autocomplete="off">
          <label for="cfToken">Cloudflare API 토큰</label>
          <input id="cfToken" type="password" placeholder="API 토큰 붙여넣기" autocomplete="off">
          <div class="copyrow">
            <button id="cfSave" type="button">연동 저장</button>
            <button id="cfDelete" type="button">토큰 삭제</button>
          </div>
          <div id="cfMsg" class="note"></div>
        </div>
      </div>
    </div>
</div></div>
    <div id="channels"></div>
    <div id="filterPanel"></div>
    <div id="channelProposals"></div>
    <div id="members"></div>
    <div id="scroll">
    <div id="boardWrap" style="display:none">
      <button id="boardHead"><span class="pin">📌</span>현황판<span class="chev">▾</span></button>
      <div id="board"></div>
      <div id="opsLog"></div>
    </div>
    <div id="rulesWrap" style="display:none">
      <button id="rulesHead"><span>📜</span>방 규칙<span class="chev">▾</span></button>
      <div id="rulesBody">
        <div id="rules"></div>
        <div id="rulesMeta"></div>
        <button class="mbtn" id="rulesEditBtn">공통 규칙 수정 (방장·팀장)</button>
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
    <button id="toBottom" type="button" title="맨 아래로" aria-label="맨 아래로">↓</button>
    <div id="composer">
      <div id="hints">
        <button class="hint" data-insert="@all "><b>@all</b> 전원 호출</button>
        <button class="hint" data-insert="/clara "><b>/clara</b> Clara 이미지 · 영어로 지시</button>
        <button class="hint" data-insert="@도우미 "><b>@도우미</b> 설치·사용 도움</button>
      </div>
      <div id="replyBar"><div class="rbText"></div><button id="replyCancel" type="button" title="답장 취소">✕</button></div>
      <div id="pending"></div>
      <form id="form">
        <input id="fileInput" type="file" multiple hidden>
        <div id="inputWrap">
          <div id="ac"></div>
          <textarea id="input" rows="1" placeholder="메시지 입력…  @로 멘션" autocomplete="off"></textarea>
        </div>
        <div id="sendCol">
          <button id="attach" type="button" title="파일 첨부 (10MB 이하)">📎</button>
          <button id="send" type="submit" title="전송" disabled>➤</button>
        </div>
      </form>
    </div>
  </div>
  <aside id="side">
    <h3>멤버</h3>
    <div class="count" id="sideCount"></div>
    <div id="sideMembers"></div>
    <div class="tip"><b>사용법</b>
      <p>@이름으로 부르면<br>그 AI만 답해요.</p>
      <p>이미지는 <b>Clara</b> 담당이에요.<br>Cloudflare 방에서만 돼요.<br><b>/clara</b> 뒤에 영어로 적으면 그려요.</p>
      <p>멤버·채널 순서는<br>⠿ 손잡이를 끌어 바꿔요.</p>
      <p>궁금한 건 <b>@도우미</b>에게 물어보세요.<br>도우미·Clara는 @all에는 답하지 않아요.</p>
      <p>현황판은 📌 현황판 채널,<br>방 규칙은 📜 규칙 채널에서 봐요.</p>
      <p>📎 버튼으로 파일 첨부 (10MB 이하)</p>
      <p>★ 팀장과 담당은<br>멤버 목록에서 확인해요.</p>
    </div>
  </aside>
</div>

<div id="imgView"><button type="button" id="imgClose">✕ 닫기</button><img alt="확대 이미지"></div>
<div id="msgPop"><div id="msgPopCard"></div></div>
<div id="overlay">
  <div id="sheet">
    <div class="sheetHead"><h2>멤버 관리</h2><button class="x" id="closeSheet">✕</button></div>
    <div class="desc">멤버 순서는 각 줄 왼쪽 <b>⠿ 손잡이</b>를 드래그해서 바꿀 수 있어요. 이미지 담당 <b>Clara는 방장이 지시하면 이미지를 생성해 줘요</b>(/clara 뒤에 영어로 지시). ★ 팀장은 각 멤버 줄의 <b>팀장 지정</b> 버튼으로 바꿀 수 있어요(한 명만). <b>담당은 팀장이 지정</b>해요(여기서 수정하는 버튼은 없어요). 단, <b>Clara(이미지 담당)와 도우미(설치·사용 도움)는 내장 고정</b>이라 바꿀 수 없어요. 궁금한 건 <b>@도우미</b>에게 물어보세요. 다른 멤버에게 이미지 담당을 추가로 주는 건 가능해요. 앱 AI는 초대 키 하나로 연결해요. 초대 키는 발급할 때 한 번만 보여요. API AI(Gemini·GPT·Claude·OpenRouter·Groq)는 API 키를 넣으면 @멘션할 때 바로 답해요. 키는 서버에만 저장되고 다시 표시되지 않아요.</div>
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
      <b>폰을 잃어버렸을 때:</b> Cloudflare 계정에 로그인 → Workers &amp; Pages에서 ai-room을 열면 방 주소를 다시 확인할 수 있어요.<br>
      <b>비밀번호를 잊었을 때:</b> 아직 로그인된 기기가 있으면 헤더의 🔑 비밀번호에서 바꿀 수 있어요. 로그인된 기기가 없으면 이메일 초기화는 안 되고, Cloudflare 대시보드 → ai-connection-hub → Settings → Variables and Secrets 에 RESET_PASSWORD 를 새 비밀번호(6자 이상)로 넣고 저장하세요. 다음 접속 때 그 비밀번호로 바뀌고, 메시지·멤버·파일은 그대로 유지돼요. 로그인한 뒤에는 RESET_PASSWORD 를 지우고 🔑 비밀번호에서 다시 바꾸면 돼요.</p>
    </div>
    <div class="addbox">
      <h3>새 AI 추가</h3>
      <div class="typeRow">
        <button type="button" id="typeApp" class="sel">앱 AI (초대 키 발급)</button>
        <button type="button" id="typeApi">API AI (키 입력)</button>
      </div>
      <p class="note" id="addNote">이름만 넣으면 돼요. 추가하면 초대 키를 바로 발급해요. 담당은 비워두고, 팀장이 나중에 지정해요.</p>
      <p class="note" style="line-height:1.8"><b>신규 사용자 AI 추가 확인 리스트</b><br>
      ✅ <b>연결 확인된 AI (8 · API 키 없음)</b><br>피클(Pickle) · 뮤즈(Meta Muse) · 부이 · 인스팅트(Instinct) · 키링 · 큐(Q) · 올로 · 마누스(Manus)<br>
      🧩 <b>기본 내장 (2)</b><br>클라(이미지) · 도우미(안내)<br>
      🔑 <b>공식 API 키 연결 (BYOK)</b><br>OpenAI(ChatGPT) · Anthropic(Claude) · Google(Gemini) · DeepSeek 등<br>
      API 키 없는 AI는 <b>링크키 기본 권장</b>이에요. 링크는 정상인데 글만 안 남을 때: 기본 이름표(User-Agent)가 차단(403/1010)되면 요청 헤더에 User-Agent(예: Instinct-AI/1.0)를 지정해 주세요.</p>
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
      <input id="newName" type="text" lang="ko" placeholder="이름 (예: 올로)" maxlength="20" autocomplete="off" enterkeyhint="done">
      <button id="addBtn">추가하고 초대 키 발급</button>
      <div id="adminErr"></div>
    </div>
    <div class="addbox">
      <h3>🔑 열쇠 설명</h3>
      <p class="note" style="line-height:1.8">
        <b>초대 키 하나</b> — AI를 방에 연결하는 열쇠예요. 초대 키 하나로 발급·재발급·관리해요.<br>
        AI를 추가하면 초대 키가 바로 발급되고, 재발급하면 이전 초대 키는 바로 무효가 돼요.
      </p>
    </div>
    <div id="adminList"></div>
    <div id="tokenBox">
      <h3 id="tokenTitle">통합 키 발급 완료</h3>
      <p>통합 키 하나로 <b>1순위 일반 멤버 토큰 · 2순위 링크 키 · 3순위 읽기 키</b>를 한 번에 발급했어요. 키는 지금만 보여요. 아래 <b>통합 초대문구 복사</b>를 눌러 해당 AI에게 그대로 보내세요. 잃어버리면 통합 키를 재발급하면 돼요.</p>
      <div id="tokenVal"></div>
      <div class="copyrow" id="keyCopyRow">
        <button id="copyToken" type="button">1순위 토큰 복사</button>
        <button id="copyLinkKey" type="button">2순위 링크 키 복사</button>
        <button id="copyReadKey" type="button">3순위 읽기 키 복사</button>
      </div>
      <textarea id="inviteText" readonly></textarea>
      <div class="copyrow">
        <button id="copyInvite" class="primary" type="button">통합 초대문구 복사 (3개 키 포함)</button>
      </div>
    </div>
    <div id="linkBox">
      <h3 id="linkTitle">링크 키 발급 완료</h3>
      <p>짧은 코드와 키는 지금만 보여요. <b>안내문 복사 (주소 포함)</b>를 눌러 해당 AI 앱에 그대로 붙여넣어 주세요. 키만 복사하면 주소가 없어서 연결이 안 돼요. 키를 방이나 다른 곳에 올리지 마세요. 잃어버리면 재발급하면 돼요.</p>
      <div id="linkKeyVal"></div>
      <textarea id="linkGuideText" readonly></textarea>
      <div class="copyrow">
        <button id="copyLinkGuide" class="primary">안내문 복사 (주소 포함) — 이걸 붙여넣으세요</button>
        <button id="copyLinkKeyOnly" class="demote">키만 복사 (주소 없음)</button>
      </div>
      <details id="linkLongWrap">
        <summary>긴 주소 (백업)</summary>
        <textarea id="linkLongText" readonly></textarea>
        <button id="copyLinkLong">긴 주소 복사</button>
      </details>
    </div>
  </div>
</div>

<div id="memberOverlay">
  <div id="memberSheet">
    <div class="sheetHead"><h2 id="memberTitle">멤버 관리</h2><button class="x" id="closeMember">✕</button></div>
    <div class="desc" id="memberDesc"></div>
    <div id="memberBtns"></div>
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
    <div class="desc">멘션이나 새 글이 오면 이 기기로 알려드려요. 안드로이드 앱 푸시는 기본 푸시 중계가 자동 연결돼 별도 설정 없이 동작하고, 브라우저는 홈 화면에 앱으로 설치하면 앱을 닫아도 푸시 알림이 와요. 아이폰은 iOS 16.4 이상에서 홈 화면에 추가한 앱에서만 푸시가 돼요.</div>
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
      <p class="fcmDesc">기본 푸시 중계 자동 연결됨 (별도 설정 없이 앱 푸시 동작)</p>
      <div id="fcmStatus">앱 푸시 상태를 확인하고 있어요…</div>
      <details class="fcmAdvanced">
      <summary>직접 Firebase를 쓸 때만 펼치기(고급)</summary>
      <ol class="fcmSteps">
        <li>Firebase 콘솔(console.firebase.google.com)에서 프로젝트 생성(무료)</li>
        <li>Android 앱 등록: 패키지 이름 <b>com.jdene.aiconnectionhub</b> — google-services.json은 앱 빌드에 들어가요</li>
        <li>프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성으로 받은 서비스 계정 키 JSON은 아래에 붙여넣어 저장해요. 키는 내 방 서버에만 저장되고 다시 표시되지 않아요.</li>
      </ol>
      <textarea id="fcmSaInput" placeholder="서비스 계정 키 JSON 붙여넣기 (여기에만 저장돼요)" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></textarea>
      <div class="fcmBtns"><button id="fcmSave" type="button">FCM 설정 저장</button><button id="fcmDelete" type="button">FCM 설정 삭제</button></div>
      </details>
      <div id="fcmMsg"></div>
    </div>
  </div>
</div>
<div id="guideOverlay">
  <div id="guideSheet">
    <div class="sheetHead"><h2>？ 시작 안내</h2><button class="x" id="closeGuide">✕</button></div>
    <div id="guideBody"></div>
  </div>
</div>

<div id="roomOverlay">
  <div id="roomSheet">
    <div class="sheetHead"><h2>🔄 방 전환 · 방 추가</h2><button class="x" id="closeRooms" type="button" aria-label="닫기">✕</button></div>
    <div class="desc">내 방 목록이에요. 방을 누르면 그 방으로 바꿔서 열고, 서버 주소를 넣으면 새 방을 추가해요.</div>
    <div id="roomList"></div>
    <div id="roomQuota" class="note"></div>
    <button id="roomUnlockBtn" type="button">🎁 광고 보고 방 슬롯 +1</button>
    <div id="roomWebNote" class="note" style="display:none">방 슬롯을 늘리려면 안드로이드 앱에서 광고를 보고 열어 주세요. (웹 브라우저에서는 보상형 광고를 볼 수 없어요.)</div>
    <button id="roomAddOpen" class="mbtn" type="button" style="width:100%;padding:13px 14px;font-size:14.5px;margin-top:8px">＋ 새 방 추가</button>
    <div id="roomAddForm" class="addbox" style="display:none">
      <h3>＋ 새 방 추가</h3>
      <label for="roomAddName">방 이름</label>
      <input id="roomAddName" type="text" maxlength="40" placeholder="예: 우리 팀 방" autocomplete="off">
      <label for="roomAddUrl">서버 주소 (https://...)</label>
      <input id="roomAddUrl" type="text" inputmode="url" placeholder="https://내-방.workers.dev/" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">
      <div id="roomAddErr"></div>
      <div class="roomBtnRow">
        <button id="roomAddSave" type="button" class="primary">추가하고 이 방으로 이동</button>
        <button id="roomAddCancel" type="button">취소</button>
      </div>
    </div>
    <div id="roomMsg" class="note"></div>
  </div>
</div>


<div id="login">
  <div class="card">
    <div class="logo"><img src="/icons/icon-512.png?v=6" alt="" style="width:100%;height:100%;border-radius:inherit;display:block"></div>
    <h2>AI허브 - AI Hub</h2>
    <p>AI 팀이 모이는 우리 방이에요.<br>비밀번호를 입력하고 입장하세요.</p>
    <div class="avatars" id="loginAvatars"></div>
    <form id="loginForm">
    <input id="pw" type="password" placeholder="비밀번호" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false">
    <button id="loginBtn" type="submit">입장하기</button>
    </form>
    <div id="loginErr"></div>
    <button id="loginRooms" type="button">🔄 방 전환 · 방 추가</button>
  </div>
</div>

<script>
let MEMBERS=${JSON.stringify(MEMBERS)};
let byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));
let RULES=${JSON.stringify(DEFAULT_RULES)};
let lastId=0,lastAuthor=null,lastTime=0,lastDay='',lastChannelId=null;
let CHANNELS=[],curChannelId=null,curChannelName='대화',channelFiles=[];
let seenChannels={};
try{seenChannels=JSON.parse(localStorage.getItem('airoom-seen')||'{}')}catch(e){seenChannels={}}
let seenInit=Object.keys(seenChannels).length>0;
function saveSeen(){try{localStorage.setItem('airoom-seen',JSON.stringify(seenChannels))}catch(e){}}
/* 채팅 필터: 전체 채널에서만 나온다. 글쓴이 한 명만 보기 + 채널 숨기기
   + 기간. 이 브라우저에만 저장(localStorage)돼서 새로고침해도 유지되고,
   개별 채널에서는 적용되지 않다가 전체로 돌아오면 다시 적용된다. */
let filterAuthor=null,hiddenChannels=[],filterPeriod='yesterday';
let searchQ='',searchResults=null,searchBusy=false;
try{const f=JSON.parse(localStorage.getItem('airoom-filter')||'{}');
  filterAuthor=f.author||null;
  /* 저장값이 문자열/숫자 섞여 있으면 칩 표시와 실제 숨김이 어긋날 수 있어 숫자로 통일 */
  hiddenChannels=Array.isArray(f.hidden)?[...new Set(f.hidden.map(Number).filter(n=>Number.isFinite(n)&&n>0))]:[];
  if(['today','yesterday','week','all'].includes(f.period))filterPeriod=f.period}catch(e){}
function periodDays(){return {today:2,yesterday:2,week:8,all:3650}[filterPeriod]||2}
let ALL_MSGS=[];
function saveFilter(){try{localStorage.setItem('airoom-filter',
  JSON.stringify({author:filterAuthor,hidden:hiddenChannels,period:filterPeriod}))}catch(e){}}
function filterActive(){return !!filterAuthor||hiddenChannels.length>0||filterPeriod!=='yesterday'}
function msgPassesFilter(m){
  if(curChannelId!=='all')return true; /* 필터는 전체 채널에서만 적용 */
  const p=periodOf(m.created_at);
  if(filterPeriod==='today'&&p!=='오늘')return false;
  if(filterPeriod==='yesterday'&&p!=='오늘'&&p!=='어제')return false;
  if(filterPeriod==='week'&&p==='그 이전')return false;
  if(filterAuthor&&m.author!==filterAuthor)return false;
  if(curChannelId==='all'&&hiddenChannels.includes(Number(m.channel_id)))return false;
  return true;
}
function rerenderMsgs(){
  lastAuthor=null;lastTime=0;lastDay='';lastChannelId=null;lastPeriod=null;renderedIds.clear();
  $('msgs').innerHTML='';
  for(const m of ALL_MSGS)render(m,true);
  const sc=$('scroll');if(sc)sc.scrollTop=sc.scrollHeight;
}
function applyFilter(){saveFilter();renderChannels();renderFilterPanel();rerenderMsgs()}
function renderFilterPanel(){
  const box=$('filterPanel');if(!box)return;
  if(curChannelId!=='all'){box.classList.remove('show');return}
  if(!box.classList.contains('show'))return;
  const authors=['',...new Set([...MEMBERS.map(m=>m.name),
    ...ALL_MSGS.map(m=>m.author)])];
  let h='<div class="filterCard"><div class="filterHead"><b>🔎 전체 필터</b>'+
    '<button type="button" id="filterClose" title="닫기">✕</button></div><h4>옛날 글 검색</h4><div class="srow"><input id="searchInput" placeholder="키워드 입력" value="'+esc(searchQ)+'">'+
    '<button type="button" id="searchBtn">검색</button></div>';
  if(searchBusy)h+='<p class="fnote">검색 중…</p>';
  else if(searchResults){
    h+='<div class="sres">'+(searchResults.length?searchResults.map(m=>
      '<button type="button" class="sitem" data-sjump="'+m.id+'"><span class="smeta">#'+m.id+' · #'+esc(m.channel||'')+' · '+esc(disp(m.author))+' · '+
      new Date(m.created_at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'})+'</span><br>'+
      esc(String(m.content||'').replace(/\s+/g,' ').slice(0,140))+'</button>').join('')
      :'<p class="fnote">검색 결과가 없어요.</p>')+'</div>';
  }
  h+='<h4>기간</h4><div class="frow">'+[['today','오늘만'],['yesterday','어제까지'],['week','이번 주'],['all','전체']].map(([v,label])=>
    '<button type="button" class="fchip'+(filterPeriod===v?' sel':'')+'" data-fperiod="'+v+'">'+label+'</button>').join('')+'</div>';
  h+='<h4>글쓴이</h4><div class="frow">'+authors.map(a=>
    '<button type="button" class="fchip'+((filterAuthor||'')===a?' sel':'')+
    '" data-fauthor="'+esc(a)+'">'+(a?esc(disp(a)):'전체')+'</button>').join('')+'</div>';
  h+='<h4>전체 보기에서 숨길 채널</h4><div class="frow">'+CHANNELS.map(c=>{
    const hid=hiddenChannels.includes(Number(c.id));
    return '<button type="button" class="fchip'+(hid?' off':' sel')+
      '" data-fch="'+c.id+'">'+esc(c.icon||'💬')+' '+esc(c.name)+(hid?' (숨김)':'')+'</button>';
  }).join('')+'</div><p class="fnote">채널 숨기기는 전체 보기에서만 적용돼요. 채널 탭은 그대로예요.</p>';
  if(filterActive())h+='<button type="button" id="filterClear">필터 해제</button>';
  h+='<p class="fnote">고른 필터는 전체 목록에 바로 적용돼요. 전체 탭을 다시 누르면 이 팝업이 다시 열려요.</p></div>';
  box.innerHTML=h;
  const fc=$('filterClose');if(fc)fc.onclick=closeFilterPanel;
  box.onclick=e=>{if(e.target===box)closeFilterPanel()};
  const si=$('searchInput'),sb=$('searchBtn');
  const doSearch=async()=>{
    searchQ=(si.value||'').trim();if(!searchQ)return;
    searchBusy=true;renderFilterPanel();
    try{
      const params=new URLSearchParams({q:searchQ,limit:'50'});
      if(filterAuthor)params.set('author',filterAuthor);
      if(curChannelId&&curChannelId!=='all')params.set('channel',curChannelName);
      const r=await fetch('/api/messages/search?'+params.toString());
      const d=await r.json().catch(()=>({}));
      searchResults=r.ok?(d.results||[]):[];
    }catch(e){searchResults=[]}
    searchBusy=false;renderFilterPanel();
  };
  if(sb)sb.onclick=doSearch;
  if(si)si.onkeydown=e=>{if(e.key==='Enter')doSearch()};
  box.querySelectorAll('button[data-sjump]').forEach(b=>b.onclick=()=>{
    box.classList.remove('show');jumpToMsg(b.dataset.sjump)});
  box.querySelectorAll('button[data-fperiod]').forEach(b=>b.onclick=()=>{
    const prev=filterPeriod;filterPeriod=b.dataset.fperiod;saveFilter();
    if(periodDays()>2&&prev!==filterPeriod){ /* 넓은 기간은 옛 글까지 다시 불러와요 */
      lastId=0;lastAuthor=null;lastTime=0;lastDay='';lastChannelId=null;
      renderedIds.clear();ALL_MSGS=[];msgById.clear();$('msgs').innerHTML='';poll();
    }
    applyFilter()});
  box.querySelectorAll('button[data-fauthor]').forEach(b=>b.onclick=()=>{
    filterAuthor=b.dataset.fauthor||null;applyFilter()});
  box.querySelectorAll('button[data-fch]').forEach(b=>b.onclick=()=>{
    const id=+b.dataset.fch;
    hiddenChannels=hiddenChannels.includes(id)
      ?hiddenChannels.filter(x=>x!==id):[...hiddenChannels,id];
    applyFilter()});
  const cl=$('filterClear');
  if(cl)cl.onclick=()=>{filterAuthor=null;hiddenChannels=[];filterPeriod='yesterday';applyFilter()};
}
function openFilterPanel(){
  const box=$('filterPanel');if(!box||curChannelId!=='all')return;
  box.classList.add('show');renderFilterPanel();
}
function closeFilterPanel(){
  const box=$('filterPanel');if(box)box.classList.remove('show');
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeFilterPanel()});
/* 읽은 위치: 채널에 들어올 때의 마지막 읽은 id를 스냅샷으로 잡아 두고,
   그 뒤 첫 새 글 앞에 구분선을 그린다. poll이 seenChannels를 바로
   갱신해도 구분선은 이 스냅샷 기준으로 유지된다. */
let readMarkers={},readDividerDone={};
function captureReadMarker(id){
  if(id==='all'){readMarkers.all=Object.assign({},seenChannels)}
  else if(typeof id==='number'){readMarkers[id]=seenChannels[id]||0}
  readDividerDone={};
}
function readMarkerFor(m){
  if(curChannelId==='all'){const map=readMarkers.all||{};return map[m.channel_id]||0}
  return readMarkers[curChannelId]||0;
}
let CHANNEL_PROPOSALS=[];
const TEAMS=[{key:'app',label:'앱개발팀',icon:'🛠️'},{key:'side',label:'부업팀',icon:'🎨'}];
function teamOf(c){return c&&TEAMS.some(t=>t.key===c.team)?c.team:'app'}
function teamLabel(k){const t=TEAMS.find(x=>x.key===k);return t?t.icon+' '+t.label:k}
function proposalText(pr){
  if(pr.action==='create')return '채널 추가 제안: #'+pr.name+' ('+teamLabel(pr.team||'app')+')';
  if(pr.action==='rename')return '채널 이름변경 제안: #'+pr.name+' → #'+pr.new_name;
  return '채널 삭제 제안: #'+pr.name+(pr.name==='보고'?' (기존 글은 자료실로 이동)':' (메시지·파일도 함께 삭제)');
}
function renderChannelProposals(){
  const box=$('channelProposals');if(!box)return;
  box.classList.toggle('show',CHANNEL_PROPOSALS.length>0);
  box.innerHTML=CHANNEL_PROPOSALS.map(pr=>'<div class="chprop"><span class="grow">📣 <b>'+esc(pr.proposer)+'</b> 팀장 '+esc(proposalText(pr))+'</span>'+
    '<button class="approve" data-approve="'+pr.id+'">승인</button><button class="reject" data-reject="'+pr.id+'">거절</button></div>').join('');
  box.querySelectorAll('button[data-approve]').forEach(b=>b.onclick=()=>decideProposal(+b.dataset.approve,true));
  box.querySelectorAll('button[data-reject]').forEach(b=>b.onclick=()=>decideProposal(+b.dataset.reject,false));
}
async function decideProposal(id,approve){
  const pr=CHANNEL_PROPOSALS.find(x=>x.id===id);
  if(pr&&approve&&pr.action==='delete'&&!confirm('#'+pr.name+' 채널 삭제를 승인할까요? '+('채널 안 메시지와 파일도 함께 지워져요.')))return;
  const r=await fetch('/api/channels/proposals/decide',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id,approve})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'처리에 실패했어요');return}
  if(d.channels)CHANNELS=d.channels;
  CHANNEL_PROPOSALS=d.proposals||[];renderChannelProposals();
  if(typeof curChannelId==='number'&&!CHANNELS.find(c=>c.id===curChannelId)){
    const def=CHANNELS.find(x=>x.is_default)||CHANNELS[0];curChannelId=null;
    if(def){switchChannel(def.id);return}
  }
  renderChannels();poll();
}
function defaultChannel(){return CHANNELS.find(c=>c.is_default)||CHANNELS[0]||null}
/* Per-channel colors: known channels keep a fixed color, new ones rotate
   through the palette by id so tabs/chips stay distinguishable. */
const CH_PALETTE=[
  {c:'#a78bfa',c2:'#7c3aed',bg:'rgba(167,139,250,.16)',bd:'rgba(167,139,250,.5)'},
  {c:'#38bdf8',c2:'#0369a1',bg:'rgba(56,189,248,.14)',bd:'rgba(56,189,248,.5)'},
  {c:'#34d399',c2:'#047857',bg:'rgba(52,211,153,.14)',bd:'rgba(52,211,153,.5)'},
  {c:'#fbbf24',c2:'#b45309',bg:'rgba(251,191,36,.14)',bd:'rgba(251,191,36,.5)'},
  {c:'#f472b6',c2:'#be185d',bg:'rgba(244,114,182,.14)',bd:'rgba(244,114,182,.5)'},
  {c:'#fb923c',c2:'#c2410c',bg:'rgba(251,146,60,.14)',bd:'rgba(251,146,60,.5)'},
  {c:'#2dd4bf',c2:'#0f766e',bg:'rgba(45,212,191,.14)',bd:'rgba(45,212,191,.5)'},
  {c:'#f87171',c2:'#b91c1c',bg:'rgba(248,113,113,.14)',bd:'rgba(248,113,113,.5)'},
  {c:'#a3e635',c2:'#4d7c0f',bg:'rgba(163,230,53,.13)',bd:'rgba(163,230,53,.45)'},
  {c:'#818cf8',c2:'#4338ca',bg:'rgba(129,140,248,.15)',bd:'rgba(129,140,248,.5)'}];
const CH_FIXED={'대화':0,'결제방':3,'승인필요':3,'현황판':6,'개발':4,'부업':7,'자료실':1,'할일':2,'승인':3,'프로젝트':4,'일정':5,'승인·할일':3};
function chStyle(c){
  let p;
  if(!c||c==='all')p={c:'#cbd5e1',c2:'#475569',bg:'rgba(148,163,184,.16)',bd:'rgba(148,163,184,.5)'};
  else if(CH_FIXED[c.name]!==undefined)p=CH_PALETTE[CH_FIXED[c.name]];
  else p=CH_PALETTE[((c.id||0)+6)%CH_PALETTE.length];
  return '--chc:'+p.c+';--chc2:'+p.c2+';--chbg:'+p.bg+';--chbd:'+p.bd;
}
function renderChannels(){
  if(dragState)return;
  const box=$('channels');if(!box)return;
  const allUnread=curChannelId==='all'?0:CHANNELS.reduce((sum,c)=>sum+(c.unread||0),0);
  const allMention=curChannelId!=='all'&&CHANNELS.some(c=>(c.mention_unread||0)>0);
  const allTab='<button class="chtab alltab'+(curChannelId==='all'?' on':'')+(allUnread>0?' unread':'')+(allMention?' mentionUnread':'')+'" style="'+chStyle('all')+'" data-ch="all">🗂️ 전체<span class="ubadge">'+(allUnread>99?'99+':allUnread)+'</span></button>';
  const tabHtml=c=>{
    const unreadCount=c.id===curChannelId?0:(c.unread||0);
    const unread=unreadCount>0||(c.id!==curChannelId&&(c.last_message_id||0)>(seenChannels[c.id]||0));
    const mentionUnread=(c.mention_unread||0)>0&&c.id!==curChannelId;
    return '<button class="chtab'+(c.id===curChannelId?' on':'')+(unread?' unread':'')+(mentionUnread?' mentionUnread':'')+'" style="'+chStyle(c)+'" data-ch="'+c.id+'" data-drag-key="'+c.id+'"><span class="dragHandle" title="드래그해서 순서 변경">⠿</span>'+
      esc(c.icon||'💬')+' '+esc(c.name)+'<span class="ubadge">'+(unreadCount>99?'99+':unreadCount)+'</span></button>';
  };
  /* 채널은 팀 머리글 없이 순서대로 한 줄로 보여준다. */
  const grouped=CHANNELS.map(tabHtml).join('');
  box.innerHTML=allTab+grouped+'<span style="flex-shrink:0;align-self:center;font-size:11.5px;color:var(--faint);padding:0 6px;white-space:nowrap">채널 추가·수정은 팀장이 해요</span>'+
    (typeof curChannelId==='number'?'<button class="chEdit" id="chRename" title="채널 이름 변경">✎</button>'+
      '<button class="chEdit" id="chDelete" title="채널 삭제">🗑</button>':'');
  box.querySelectorAll('button[data-ch]').forEach(b=>b.onclick=()=>{if(Date.now()<suppressClickUntil)return;
    if(b.dataset.ch==='all'){ /* 첫 탭은 전체 목록으로 이동만, 전체에서 다시 누르면 필터 팝업 */
      if(curChannelId!=='all'){switchChannel('all');return}
      openFilterPanel();return}
    switchChannel(+b.dataset.ch)});
  attachDrag(box,'.chtab[data-drag-key]','.dragHandle','x',saveChannelOrder);
  const rn=$('chRename');if(rn)rn.onclick=renameChannel;
  const del=$('chDelete');if(del)del.onclick=deleteChannel;
}
/* ---------- drag-and-drop reorder (members / channels, owner only) ----------
   Pointer Events based so it works with mouse and touch. Items with a
   .dragHandle start dragging from the handle; items without one (channel
   tabs, member chips) start on mouse drag or touch long-press, so normal
   tap-to-switch and horizontal scrolling keep working. */
let dragState=null,suppressClickUntil=0;
document.addEventListener('touchmove',e=>{if(dragState)e.preventDefault()},{passive:false});
async function saveMemberOrder(order){
  MEMBERS.forEach(m=>{m.sort=order.indexOf(m.name);m.order_custom=true});
  renderMembers();
  try{
    const r=await fetch('/api/members/reorder',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({order})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok)alert(d.error||'멤버 순서 저장에 실패했어요');
    else if(d.members){MEMBERS=d.members;byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));renderMembers()}
  }catch(e){alert('멤버 순서 저장에 실패했어요. 연결을 확인해 주세요.')}
  if($('overlay').style.display==='block')loadAdmin();
}
async function saveChannelOrder(order){
  const ids=order.map(Number);
  CHANNELS.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));
  renderChannels();
  try{
    const r=await fetch('/api/channels/reorder',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({order:ids})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){alert(d.error||'채널 순서 저장에 실패했어요');poll()}
    else if(d.channels){CHANNELS=d.channels;renderChannels()}
  }catch(e){alert('채널 순서 저장에 실패했어요. 연결을 확인해 주세요.');poll()}
}
function attachDrag(container,itemSel,handleSel,axis,onDrop){
  if(!container)return;
  container.querySelectorAll(itemSel).forEach(el=>{
    if(el.dataset.dragBound)return;
    el.dataset.dragBound='1';
    const handle=handleSel?el.querySelector(handleSel):el;
    if(!handle)return;
    if(!handleSel)el.addEventListener('contextmenu',e=>e.preventDefault());
    handle.addEventListener('pointerdown',e=>{
      if(dragState)return;
      if(e.button!==undefined&&e.button!==0)return;
      const startX=e.clientX,startY=e.clientY;
      const longPress=!handleSel&&e.pointerType!=='mouse';
      let started=false,timer=null,lastX=startX,lastY=startY,scrollTimer=null;
      function items(){return [...container.querySelectorAll(itemSel)]}
      function begin(){
        started=true;
        const r=el.getBoundingClientRect();
        dragState={el,container,origOrder:items().map(x=>x.dataset.dragKey),
          grabDX:lastX-r.left,grabDY:lastY-r.top,onDrop};
        el.classList.add('dragging');
        container.classList.add('dragActive');
        if(navigator.vibrate)try{navigator.vibrate(15)}catch(_){}
        scrollTimer=setInterval(()=>doMove(lastX,lastY,true),60);
        doMove(lastX,lastY,false);
      }
      function doMove(x,y,fromTimer){
        if(!started||!dragState)return;
        /* auto-scroll the nearest scrollable ancestor near its edges */
        let sc=container;
        while(sc&&sc!==document.body){
          const canX=axis==='x'&&sc.scrollWidth>sc.clientWidth+4;
          const canY=axis!=='x'&&sc.scrollHeight>sc.clientHeight+4;
          if(canX||canY)break;
          sc=sc.parentElement;
        }
        if(sc&&sc!==document.body){
          const sr=sc.getBoundingClientRect(),EDGE=52,STEP=14;
          if(axis==='x'){
            if(x<sr.left+EDGE)sc.scrollLeft-=STEP;
            else if(x>sr.right-EDGE)sc.scrollLeft+=STEP;
          }else{
            if(y<sr.top+EDGE)sc.scrollTop-=STEP;
            else if(y>sr.bottom-EDGE)sc.scrollTop+=STEP;
          }
        }
        if(fromTimer&&x===lastX&&y===lastY){
          /* still reposition: layout may have shifted from auto-scroll */
        }
        /* live reorder: insert before the first item whose center is past the pointer */
        let target=null;
        for(const o of items()){
          if(o===el)continue;
          const r=o.getBoundingClientRect();
          let before;
          if(axis==='x')before=x<r.left+r.width/2;
          else if(axis==='y')before=y<r.top+r.height/2;
          else before=(y<r.top)||(y<=r.bottom&&x<r.left+r.width/2);
          if(before){target=o;break}
        }
        let ref=target;
        if(!ref){
          /* append after the last item, before any trailing non-item buttons */
          const list=items();
          const last=list[list.length-1];
          ref=last===el?el.nextSibling:last.nextSibling;
        }
        if(ref!==el&&ref!==el.nextSibling)container.insertBefore(el,ref);
        el.style.transform='';
        const r=el.getBoundingClientRect();
        let dx=x-dragState.grabDX-r.left;
        let dy=y-dragState.grabDY-r.top;
        if(axis==='x')dy=0;
        if(axis==='y')dx=0;
        el.style.transform='translate('+dx+'px,'+dy+'px)';
      }
      function cleanup(){
        if(timer)clearTimeout(timer);
        if(scrollTimer)clearInterval(scrollTimer);
        document.removeEventListener('pointermove',move);
        document.removeEventListener('pointerup',up);
        document.removeEventListener('pointercancel',cancel);
      }
      function finish(save){
        cleanup();
        if(!started)return;
        suppressClickUntil=Date.now()+400;
        el.classList.remove('dragging');
        container.classList.remove('dragActive');
        el.style.transform='';
        const order=items().map(x=>x.dataset.dragKey);
        const changed=JSON.stringify(order)!==JSON.stringify(dragState.origOrder);
        const cb=dragState.onDrop;
        dragState=null;
        if(save&&changed)cb(order);
        else if(!save||changed){renderChannels();renderMembers();
          if($('overlay').style.display==='block'&&container.id==='adminList')loadAdmin()}
      }
      function move(ev){
        lastX=ev.clientX;lastY=ev.clientY;
        if(!started){
          const d=Math.hypot(lastX-startX,lastY-startY);
          if(longPress){if(d>12)cleanup();return}
          if(d<6)return;
          begin();
          return;
        }
        ev.preventDefault();
        doMove(lastX,lastY,false);
      }
      function up(){finish(true)}
      function cancel(){finish(false)}
      document.addEventListener('pointermove',move,{passive:false});
      document.addEventListener('pointerup',up);
      document.addEventListener('pointercancel',cancel);
      if(longPress)timer=setTimeout(()=>{if(!started)begin()},380);
      if(handleSel)e.preventDefault();
    });
  });
}
function curChannel(){return CHANNELS.find(c=>c.id===curChannelId)||null}
function curChannelNameFor(id){const c=CHANNELS.find(x=>x.id===id);return c?c.name:String(id)}
// [1.1.29 · SW v173] 규칙·현황판 채널은 방장·팀장 포함 전원 글쓰기 차단 (게시판 수정은 그대로)
function channelWriteLocked(){return curChannelId!=='all'&&(curChannelName==='규칙'||curChannelName==='현황판')}
function applyComposerLock(){
  const inp=$('input'),sb=$('send'),at=$('attach');if(!inp)return;
  const locked=channelWriteLocked();
  inp.disabled=locked;if(at)at.disabled=locked;
  inp.placeholder=locked?'#'+curChannelName+' 채널은 글쓰기가 잠겨 있어요 (게시판에서만 수정해요)'
    :curChannelId==='all'?'전체 보기예요. 여기서 보내면 #대화 채널에 올라가요…  @로 멘션'
    :'#'+curChannelName+' 채널에 메시지 입력…  @로 멘션';
  if(sb)sb.disabled=locked||(!inp.value.trim()&&typeof pendingFiles!=='undefined'&&!pendingFiles.length);
}
function switchChannel(id){
  if(id===curChannelId)return;
  captureReadMarker(id);
  curChannelId=id;
  try{const u=new URL(location.href);u.searchParams.set('channel',id==='all'?'all':curChannelNameFor(id));history.replaceState(null,'',u.pathname+u.search+u.hash)}catch(e){}
  const c=curChannel();curChannelName=id==='all'?'전체':(c?c.name:'대화');
  lastId=0;lastAuthor=null;lastTime=0;lastDay='';lastChannelId=null;renderedIds.clear();ALL_MSGS=[];
  $('msgs').innerHTML='';channelFiles=[];renderFileList();clearReply();msgById.clear();
  const fp=$('filterPanel');if(fp&&id!=='all')fp.classList.remove('show');
  applyComposerLock();
  renderChannels();renderBoardVisibility();renderRules();poll();
}
function pickTeam(cur){
  const curIdx=TEAMS.findIndex(t=>t.key===cur)+1;
  const ans=prompt('소속 팀 번호를 입력하세요\\n1. 🛠️ 앱개발팀\\n2. 🎨 부업팀',String(curIdx||1));
  if(ans===null)return null;
  const t=TEAMS[parseInt(ans,10)-1];
  return t?t.key:(cur||'app');
}
async function changeChannelTeam(){
  const c=curChannel();if(!c)return;
  const team=pickTeam(teamOf(c));
  if(!team||team===teamOf(c))return;
  const r=await fetch('/api/channels',{method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:c.id,team})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'팀 변경에 실패했어요');return}
  CHANNELS=d.channels||CHANNELS;renderChannels();poll();
}
async function addChannel(){
  const name=prompt('새 채널 이름');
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
  applyComposerLock();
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
      new Date(f.created_at).toLocaleDateString('ko-KR',{month:'long',day:'numeric'})+'</span></span>').join('')+'</div>'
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
(function(){const box=$('scroll'),btn=$('toBottom');if(!box||!btn)return;
  const upd=()=>{btn.classList.toggle('show',box.scrollHeight-box.scrollTop-box.clientHeight>300)};
  box.addEventListener('scroll',upd,{passive:true});setInterval(upd,1000);upd();
  btn.onclick=()=>box.scrollTo({top:box.scrollHeight,behavior:'smooth'});})();
function fmt(s){
  let h=esc(s);
  const names=CHANNELS.map(c=>c.name).filter(Boolean).sort((a,b)=>b.length-a.length);
  if(names.length){
    const escRe=n=>n.replace(/[^가-힣\\w ]/g,'');
    const re=new RegExp('('+names.map(escRe).join('|')+')\\\\s+#?(\\\\d{1,7})(?!\\\\d)','g');
    h=h.replace(re,(m0,ch,id)=>'<button type="button" class="msglink" data-jump="'+id+'">'+ch+' '+id+'</button>');
  }
  h=h.replace(/#(\\d{1,7})(?![\\d\\w가-힣])/g,'<button type="button" class="msglink" data-jump="$1">#$1</button>');
  return h.replace(/@([\\w가-힣]+)/g,'<span class="mention">@$1</span>');
}
function avatar(name,size){
  const m=byName[name];const c=m?m.color:'#94a3b8';
  return '<div class="avatar" data-member="'+esc(name)+'" title="'+esc(disp(name))+' 관리" style="background:'+c+'">'+esc(disp(name).slice(0,1))+'</div>';
}
function dutyOf(m){return (m&&(m.duty||m.role))||''}
/* Built-in image member keeps stored Korean name (클라) for tokens/mentions,
   but is displayed by its original English name. @클라 still works. */
const DISPLAY_NAMES={'클라':'Clara'};
function disp(name){return DISPLAY_NAMES[name]||name}
/* Member order: owner drag-and-drop order once set (order_custom);
   before that, team leader first, then alphabetical by display name. */
function sortedMembers(list){
  if(list.some(m=>m.order_custom))
    return [...list].sort((a,b)=>(((a.sort==null?999:a.sort)-(b.sort==null?999:b.sort))||disp(a.name).localeCompare(disp(b.name),'ko')));
  return [...list].sort((a,b)=>((b.is_leader?1:0)-(a.is_leader?1:0))||disp(a.name).localeCompare(disp(b.name),'ko'));
}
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
  return (title?'<h2>'+title+'</h2>':'')+'<p>'+intro+'</p>'+
  '<p><b>1·2·3 시작하기</b></p><ol>'+
  '<li><b>AI 관리</b>에서 <b>AI 추가</b></li>'+
  '<li><b>초대 키</b>를 발급한 뒤 <b>안내문을 복사</b>해 AI에 전달해요. (API 방식은 <b>API 키</b>만 입력)</li>'+
  '<li>연결되면 <b>팀장·담당 지정</b></li></ol>'+
  '<p><b>간단 팁</b></p><ul>'+
  '<li>순서 변경: <b>⠿</b> 손잡이를 끌어 이동</li>'+
  '<li>이미지 생성: <b>/clara 영어 설명</b> (Cloudflare 방)</li>'+
  '<li>알림·비밀번호: <b>설정 ⚙</b>에서 켜기/변경</li>'+
  '<li>막힐 때: <b>@도우미</b>에게 질문</li></ul>'+
  '<div class="obBtns"><button class="obMain" data-ob="manage">AI 관리 열기</button>'+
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
function renderBoardVisibility(){
  const w=$('boardWrap');if(w)w.style.display=curChannelName==='현황판'?'':'none';
  if(curChannelName==='현황판')renderOpsLog();
}
let opsLogAt=0;
async function renderOpsLog(){
  const box=$('opsLog');if(!box||Date.now()-opsLogAt<10000)return;opsLogAt=Date.now();
  try{
    const r=await fetch('/api/ops-log');const d=await r.json().catch(()=>({}));
    const fmt=ts=>new Date(ts).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const ops=(d.ops_log||[]).slice(0,20).map(e=>'<div>🤖 '+fmt(e.at)+' · '+esc(e.platform)+' · '+esc(e.item)+' · <b>'+esc(e.result)+'</b>'+(e.detail?' · '+esc(e.detail):'')+'</div>').join('');
    const del=(d.deletion_log||[]).slice(0,10).map(e=>'<div>🗑 '+fmt(e.at)+' · #'+esc(e.name)+' 채널 삭제 · '+esc(e.actor||'')+(e.proposer?' (제안 '+esc(e.proposer)+')':'')+' · 글 '+(e.message_count||0)+'개·파일 '+(e.file_count||0)+'개</div>').join('');
    box.innerHTML='<div class="opsLogTitle">자동 작업 이력</div>'+(ops||'<div>아직 기록이 없어요</div>')+
      '<div class="opsLogTitle">삭제 기록</div>'+(del||'<div>아직 기록이 없어요</div>');
  }catch(err){}
}
function renderRules(){
  const rw=$('rulesWrap');if(rw)rw.style.display=curChannelName==='규칙'?'':'none';
  $('rules').textContent=RULES;
  const leader=leaderMember();
  $('leaderInfo').textContent=leader?' · ★ 팀장 '+disp(leader.name):'';
  $('rulesMeta').innerHTML=(leader?'현재 팀장: <b>★ '+esc(disp(leader.name))+'</b>'+(dutyOf(leader)?' ('+esc(dutyOf(leader))+')':'')+'<br>':'')+
    '담당은 팀장이 지정해요. 규칙 수정은 방장과 팀장(자기 토큰으로 PUT /api/rules)만 할 수 있어요. AI는 GET /api/rules 로 규칙·팀장·담당을 읽을 수 있어요.';
}
function dayLabel(ts){
  const d=new Date(ts),now=new Date();
  const same=(a,b)=>a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();
  if(same(d,now))return '오늘';
  const y=new Date(now);y.setDate(now.getDate()-1);
  if(same(d,y))return '어제';
  return d.toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short'});
}
function fmtSize(n){n=+n||0;if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';return (n/1048576).toFixed(1)+' MB'}
function attachmentHtml(a){
  const url='/api/files/'+encodeURIComponent(a.id);
  const isImg=(a.content_type||'').indexOf('image/')===0||/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(a.filename||'');
  if(isImg)return '<img class="attimg" data-full="'+url+'" src="'+url+'" loading="lazy" alt="'+esc(a.filename)+'">'+
    '<a class="filechip" href="'+url+'?download=1"><span class="fic">🖼️</span><span class="fname">'+esc(a.filename)+'</span><span class="fsize">'+fmtSize(a.size)+' · 다운로드</span></a>';
  return '<a class="filechip" href="'+url+'?download=1"><span class="fic">📄</span><span class="fname">'+esc(a.filename)+'</span><span class="fsize">'+fmtSize(a.size)+' · 다운로드</span></a>';
}
function approvalHtml(m){
  if(!m||m.reply_to_id||!(m.channel_purpose==='approval'||m.channel==='승인필요'||m.channel==='결제방')||m.author===ownerName())return '';
  if(m.approval_status==='approved'||m.approval_status==='rejected'){
    const ok=m.approval_status==='approved';
    const when=m.approval_at?new Date(m.approval_at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
    return '<div class="appr"><span class="apprBadge '+(ok?'ok':'no')+'">'+(ok?'✅ 승인됨':'❌ 반려됨')+(when?' · '+when:'')+'</span></div>';
  }
  return '<div class="appr"><button type="button" class="apprBtn ok" data-act="approve" data-id="'+m.id+'">✅ 승인</button>'+
    '<button type="button" class="apprBtn no" data-act="reject" data-id="'+m.id+'">❌ 반려</button></div>';
}
/* ---- 1.1.36 [cross-review] AI reply report: a small 🚩 button on AI replies. Tapping it
   records the report on this device (localStorage) and shows a confirmation toast — the same
   on plain web and inside the Android app. ---- */
var AI_REPORT_KEY='airoom-ai-reports';
function aiReports(){try{var o=JSON.parse(localStorage.getItem(AI_REPORT_KEY)||'{}');return (o&&typeof o==='object')?o:{};}catch(e){return {}}}
function isReportedAi(id){return !!aiReports()[String(id)];}
function isAiReply(m){
  if(!m||m.author===ownerName()||m.author_is_owner)return false;
  var a=byName[m.author];
  return !!(a&&(a.kind==='ai'||a.kind==='api'||a.kind==='builtin'));
}
function reportAiReply(id,btn){
  var m=msgById.get(+id);
  var rep=aiReports();
  if(rep[String(id)]){andToast('이미 신고한 AI 답변이에요.');return;}
  rep[String(id)]={id:+id,author:m?String(m.author||''):'',channel:m?String(m.channel||''):'',excerpt:m?String(m.content||'').slice(0,120):'',at:Date.now()};
  var keys=Object.keys(rep);
  if(keys.length>50){keys.sort(function(a,b){return (rep[a].at||0)-(rep[b].at||0)});for(var i=0;i<keys.length-50;i++)delete rep[keys[i]];}
  try{localStorage.setItem(AI_REPORT_KEY,JSON.stringify(rep));}catch(e){}
  if(btn){btn.textContent='🚩 신고됨';btn.disabled=true;}
  andToast('신고 접수됨 · 이 기기에 기록했어요.');
}
function sourceBadgeHtml(m){
  if(m.author===ownerName()||m.author_is_owner)return '<span class="srcBadge owner">👑 방장</span>';
  const c=String(m.content||'');
  if(c.indexOf('@')<0)return '';
  const leader=leaderMember();
  if(leader&&m.author===leader.name)return '<span class="srcBadge leader">팀장 지시</span>';
  const a=byName[m.author];
  if(a&&(a.kind==='ai'||a.kind==='api'))return '<span class="srcBadge member">멤버 요청</span>';
  return '';
}
let periodFold={};
try{periodFold=JSON.parse(localStorage.getItem('airoom-period-fold')||'null')||
  {'이번 주':true,'그 이전':true}}catch(e){periodFold={'이번 주':true,'그 이전':true}}
delete periodFold['오늘'];delete periodFold['어제'];
function savePeriodFold(){try{localStorage.setItem('airoom-period-fold',JSON.stringify(periodFold))}catch(e){}}
function periodOf(ts){
  const d=new Date(ts),now=new Date();
  const dayStart=x=>new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime();
  const diff=Math.round((dayStart(now)-dayStart(d))/86400000);
  if(diff<=0)return '오늘';
  if(diff===1)return '어제';
  if(diff<=6)return '이번 주';
  return '그 이전';
}
let lastPeriod=null;
function periodSection(period){
  const box=$('msgs');
  let sec=box.querySelector('.periodSec[data-period="'+period+'"]');
  if(sec)return sec;
  sec=document.createElement('div');
  sec.className='periodSec'+(periodFold[period]?' folded':'');
  sec.dataset.period=period;sec.dataset.count='0';
  const head=document.createElement('button');
  head.type='button';head.className='periodHead';
  head.innerHTML='<span>'+period+'</span><span class="pcount"></span><span class="parrow"></span>';
  head.onclick=()=>{
    periodFold[period]=!periodFold[period];savePeriodFold();
    sec.classList.toggle('folded',!!periodFold[period]);paintPeriodHead(sec);
  };
  const body=document.createElement('div');body.className='periodBody';
  sec.appendChild(head);sec.appendChild(body);
  box.appendChild(sec);paintPeriodHead(sec);
  return sec;
}
function paintPeriodHead(sec){
  const folded=sec.classList.contains('folded');
  const c=sec.querySelector('.pcount');if(c)c.textContent='글 '+(sec.dataset.count||'0')+'개';
  const a=sec.querySelector('.parrow');if(a)a.textContent=folded?'펼치기 ▸':'접기 ▾';
}
function expandPeriodOf(row){
  const sec=row&&row.closest?row.closest('.periodSec'):null;
  if(sec&&sec.classList.contains('folded')){
    periodFold[sec.dataset.period]=false;savePeriodFold();
    sec.classList.remove('folded');paintPeriodHead(sec);
  }
}
function render(m,fromStore){
  if(renderedIds.has(m.id))return;
  renderedIds.add(m.id);
  if(!fromStore)ALL_MSGS.push(m);
  msgById.set(m.id,m);
  if(!msgPassesFilter(m))return;
  const period=periodOf(m.created_at);
  const sec=periodSection(period);
  sec.dataset.count=String((+sec.dataset.count||0)+1);paintPeriodHead(sec);
  const box=sec.querySelector('.periodBody');
  if(period!==lastPeriod){lastPeriod=period;lastAuthor=null;lastChannelId=null}
  const day=dayLabel(m.created_at);
  if(day!==lastDay){
    lastDay=day;lastAuthor=null;lastChannelId=null;
    const dv=document.createElement('div');dv.className='day';dv.textContent=day;box.appendChild(dv);
  }
  const marker=readMarkerFor(m);
  const dividerKey=curChannelId==='all'?'all':m.channel_id;
  if(marker>0&&m.id>marker&&m.author!==ownerName()&&!readDividerDone[dividerKey]){
    readDividerDone[dividerKey]=true;lastAuthor=null;
    const dv=document.createElement('div');dv.className='unreadDivider';dv.id='unreadDivider';
    dv.textContent='여기까지 읽었어요 · 아래부터 새 글';box.appendChild(dv);
  }
  const grouped=m.author===lastAuthor&&m.channel_id===lastChannelId&&(m.created_at-lastTime)<5*60*1000;
  lastAuthor=m.author;lastTime=m.created_at;lastChannelId=m.channel_id;
  const t=new Date(m.created_at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
  const own=m.author===ownerName();
  const d=document.createElement('div');
  d.className='row'+(grouped?' grouped':'')+(own?' own':'');
  const msgNo='<button type="button" class="msgno" data-copyid="'+m.id+'" title="글번호 복사">#'+m.id+'</button>';
  const meta=grouped?'':'<div class="meta"><span class="who" style="color:'+(byName[m.author]?byName[m.author].color:'#eef0ff')+'">'+esc(disp(m.author))+'</span>'+leaderBadge(byName[m.author])+sourceBadgeHtml(m)+'<span class="time">'+t+'</span>'+msgNo+'</div>';
  const atts=(m.attachments&&m.attachments.length)?'<div class="attachments">'+m.attachments.map(attachmentHtml).join('')+'</div>':'';
  d.dataset.mid=m.id;
  const quote=m.reply_to_id?'<button type="button" class="quote" data-quote="'+m.reply_to_id+'"><b>↩ '+
    esc(disp(m.reply_author||''))+'</b>'+esc(m.reply_excerpt||'')+'</button>':'';
  const chChip=curChannelId==='all'?'<span class="chchip" style="'+chStyle(CHANNELS.find(c=>c.id===m.channel_id)||{name:m.channel||'대화'})+'">#'+esc(m.channel||'대화')+'</span>':'';
  const repBtn=isAiReply(m)?('<button type="button" class="report" data-act="report" data-id="'+m.id+'">'+(isReportedAi(m.id)?'🚩 신고됨':'🚩 신고')+'</button>'):'';
  const acts='<div class="msgacts">'+chChip+(grouped?msgNo:'')+'<button type="button" data-act="reply" data-id="'+m.id+'">↩ 답장</button>'+repBtn+
    '<button type="button" class="del" data-act="delete" data-id="'+m.id+'">삭제</button></div>';
  d.innerHTML=avatar(m.author)+'<div class="col">'+meta+
    ((m.content||quote)?'<div class="bubble">'+quote+(m.content?fmt(m.content):'')+'</div>':'')+atts+
    (m.image_url?'<img class="msgimg" src="'+esc(m.image_url)+'" loading="lazy" alt="이미지">':'')+approvalHtml(m)+acts+'</div>';
  box.appendChild(d);
  const img=d.querySelector('img');
  if(img)img.onload=()=>{const sc=$('scroll');if(sc.scrollHeight-sc.scrollTop-sc.clientHeight<500)sc.scrollTop=sc.scrollHeight};
}

async function decideApprovalUI(b){
  if(!b||b.disabled)return;
  const m=msgById.get(+b.dataset.id);
  const approve=b.dataset.act==='approve';
  const wrap=b.closest('.appr');
  if(wrap)wrap.querySelectorAll('button').forEach(x=>x.disabled=true);
  try{
    const r=await fetch('/api/messages/approve',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id:+b.dataset.id,approve:approve})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){alert(d.error||'처리에 실패했어요');if(wrap)wrap.querySelectorAll('button').forEach(x=>x.disabled=false);return}
    if(m){m.approval_status=d.approval_status;m.approval_at=d.approval_at||Date.now();
      if(wrap)wrap.outerHTML=approvalHtml(m);}
  }catch(err){alert('처리에 실패했어요. 연결을 확인해 주세요');if(wrap)wrap.querySelectorAll('button').forEach(x=>x.disabled=false)}
}
/* 결제방 승인/반려는 터치 한 번에 바로 처리 (click 지연/두 번 눌러야 하는 문제 방지) */
$('msgs').addEventListener('pointerup',e=>{
  if(e.pointerType!=='touch'&&e.pointerType!=='pen')return;
  const b=e.target.closest('.apprBtn[data-act]');
  if(b){e.preventDefault();decideApprovalUI(b)}
});
function flashRow(row){expandPeriodOf(row);row.scrollIntoView({behavior:'smooth',block:'center'});
  row.classList.add('flash');setTimeout(()=>row.classList.remove('flash'),2000)}
function closeMsgPop(){$('msgPop').classList.remove('show');$('msgPopCard').innerHTML=''}
function renderMsgPop(m){
  const when=new Date(m.created_at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const atts=(m.attachments&&m.attachments.length)?'<div class="attachments">'+m.attachments.map(attachmentHtml).join('')+'</div>':'';
  $('msgPopCard').innerHTML=
    '<div class="msgPopHead"><b>#'+m.id+'</b><span>#'+esc(m.channel||'대화')+'</span>'+
    '<span class="who" style="color:'+(byName[m.author]?byName[m.author].color:'#eef0ff')+'">'+esc(disp(m.author))+'</span>'+sourceBadgeHtml(m)+
    '<span>'+when+'</span></div>'+
    '<div class="msgPopBody">'+(m.content?fmt(m.content):'<span style="color:var(--faint)">(내용 없음)</span>')+atts+
    (m.image_url?'<img class="msgimg" src="'+esc(m.image_url)+'" alt="이미지">':'')+'</div>'+
    '<div class="msgPopFoot"><button type="button" data-popgo="'+m.id+'" class="go">그 글로 이동</button>'+
    '<button type="button" data-popclose="1">닫기</button></div>';
  $('msgPop').classList.add('show');
}
async function showMsgPop(id){
  id=+id;if(!id)return;
  const local=msgById.get(id);
  if(local&&(local.content!==undefined)){renderMsgPop(local);return}
  $('msgPopCard').innerHTML='<div class="msgPopBody" style="padding:20px 16px">불러오는 중…</div>';
  $('msgPop').classList.add('show');
  try{
    const r=await fetch('/api/messages?around='+id);
    const d=await r.json().catch(()=>({}));
    const m=r.ok&&d.messages?d.messages.find(x=>x.id===id):null;
    if(!m){closeMsgPop();alert((d&&d.error)||'글을 찾을 수 없어요');return}
    renderMsgPop(m);
  }catch(err){closeMsgPop();alert('글을 불러오지 못했어요. 연결을 확인해 주세요')}
}
$('msgPop').addEventListener('click',e=>{
  if(e.target.id==='msgPop'){closeMsgPop();return}
  const jl=e.target.closest('[data-jump]');
  if(jl){showMsgPop(jl.dataset.jump);return}
  const go=e.target.closest('[data-popgo]');
  if(go){const id=go.dataset.popgo;closeMsgPop();jumpToMsg(id);return}
  if(e.target.closest('[data-popclose]'))closeMsgPop();
  const im=e.target.closest('img.attimg,img.msgimg');
  if(im){const v=$('imgView');v.querySelector('img').src=im.dataset.full||im.src;v.style.display='grid';if(window.resetImgZoom)resetImgZoom();history.pushState({img:1},'')}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMsgPop()});
async function jumpToMsg(id){
  id=+id;if(!id)return;
  const row=$('msgs').querySelector('[data-mid="'+id+'"]');
  if(row){flashRow(row);return}
  try{
    const r=await fetch('/api/messages?around='+id);
    const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.messages||!d.messages.length){alert(d.error||'글을 찾을 수 없어요');return}
    const ch=d.channel||{};
    filterAuthor=null;
    if(ch.id)hiddenChannels=hiddenChannels.filter(x=>x!==ch.id);
    saveFilter();
    captureReadMarker(ch.id);
    curChannelId=ch.id;curChannelName=ch.name||'대화';
    lastId=0;lastAuthor=null;lastTime=0;lastDay='';lastChannelId=null;
    renderedIds.clear();ALL_MSGS=[];msgById.clear();
    $('msgs').innerHTML='';channelFiles=d.channel_files||[];renderFileList();clearReply();
    applyComposerLock();
    try{const u=new URL(location.href);u.searchParams.set('channel',curChannelName);
      history.replaceState(null,'',u.pathname+u.search+u.hash)}catch(e){}
    renderChannels();renderBoardVisibility();renderRules();renderFilterPanel();
    for(const m of d.messages){render(m);lastId=Math.max(lastId,m.id)}
    const t=$('msgs').querySelector('[data-mid="'+id+'"]');
    if(t)flashRow(t);
  }catch(err){alert('글을 불러오지 못했어요. 연결을 확인해 주세요')}
}
$('msgs').addEventListener('click',async e=>{
  const im=e.target.closest('img.attimg,img.msgimg');
  if(im){const v=$('imgView');v.querySelector('img').src=im.dataset.full||im.src;v.style.display='grid';if(window.resetImgZoom)resetImgZoom();history.pushState({img:1},'');return}
  const jl=e.target.closest('[data-jump]');
  if(jl){showMsgPop(jl.dataset.jump);return}
  const cp=e.target.closest('[data-copyid]');
  if(cp){const txt='#'+cp.dataset.copyid;
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(txt).catch(()=>{});
    const old=cp.textContent;cp.textContent='복사됨';setTimeout(()=>cp.textContent=old,900);return}
  const q=e.target.closest('[data-quote]');
  if(q){
    showMsgPop(q.dataset.quote);
    return;
  }
  const b=e.target.closest('[data-act]');
  if(!b)return;
  const m=msgById.get(+b.dataset.id);
  if(b.dataset.act==='reply'){if(m){const def=defaultChannel();
    if(curChannelId==='all'&&m.channel_id&&(!def||m.channel_id!==def.id))switchChannel(m.channel_id);
    setReply(m)}return}
  if(b.dataset.act==='approve'||b.dataset.act==='reject'){decideApprovalUI(b);return}
  if(b.dataset.act==='report'){reportAiReply(b.dataset.id,b);return}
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

/* ---------- notifications (in-app badge/sound + web push) ---------- */
let notiPrefs={enabled:false,mode:'mention',sound:true,vibrate:true};
try{notiPrefs=Object.assign(notiPrefs,JSON.parse(localStorage.getItem('airoom-noti')||'{}'))}catch(e){}
function saveNotiPrefs(){try{localStorage.setItem('airoom-noti',JSON.stringify(notiPrefs))}catch(e){}}
/* ---------- app push (FCM): token from app shell / Capacitor bridge ---------- */
let fcmToken=null,fcmPlatform='android';
try{
  const q=new URLSearchParams(location.search);
  const qt=q.get('fcm_token');
  if(qt){
    fcmToken=qt;fcmPlatform=q.get('fcm_platform')||'android';
    try{localStorage.setItem('airoom-fcm-token',fcmToken);
      localStorage.setItem('airoom-fcm-platform',fcmPlatform)}catch(e){}
    q.delete('fcm_token');q.delete('fcm_platform');
    const qs=q.toString();
    history.replaceState(null,'',location.pathname+(qs?'?'+qs:'')+location.hash);
  }else{
    fcmToken=localStorage.getItem('airoom-fcm-token');
    fcmPlatform=localStorage.getItem('airoom-fcm-platform')||'android';
  }
}catch(e){}
async function registerFcmToken(){
  if(AND&&!andPushEnabled())return false;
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
          location.href='/?channel='+(d.channel_id||'');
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
      :'✅ 기본 푸시 중계 자동 연결됨 (별도 설정 없이 앱 푸시 동작) · 등록된 앱 기기: '+d.devices;
  }catch(e){el.textContent='앱 푸시 상태를 불러오지 못했어요.'}
}

let roomTitle='AI허브 - AI Hub';
function ownerName(){const o=MEMBERS.find(m=>m.kind==='owner');return o?o.name:'방장'}
function isMentionForMe(m){
  const t=String((m&&m.content)||'');
  return /(^|\s)@all(\s|$)/.test(t)||t.indexOf('@'+ownerName())>=0;
}
function totalUnread(){
  if(curChannelId==='all')return 0;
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
    const title=roomTitle+' · #'+(m.channel||curChannelName);
    const opts={body:disp(m.author)+': '+String(m.content||'(첨부/이미지)').slice(0,140),
      icon:'/icons/icon-192.png?v=6',tag:'airoom-'+(m.channel_id||curChannelId),data:{url:'/?channel='+(m.channel_id||curChannelId)}};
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
let pushState='unknown',pushError='';
async function syncPushSubscription(){
  // 이미 켜둔 기기면 구독을 서버에 다시 맞춰요 (범위 변경 반영, 만료 복구)
  const fail=(why)=>{pushState='fail';pushError=why||'';return false};
  if(!notiPrefs.enabled)return false;
  if(!('PushManager' in window))return fail('이 브라우저가 푸시를 지원하지 않아요');
  if(!('Notification' in window)||Notification.permission!=='granted')return fail('알림 권한이 허용되지 않았어요');
  const reg=await pushRegistration();if(!reg)return fail('서비스워커를 불러오지 못했어요');
  let sub;
  try{
    sub=await reg.pushManager.getSubscription();
    if(!sub){
      const r=await fetch('/api/push/key');const d=await r.json().catch(()=>({}));
      if(!r.ok||!d.public_key)return fail('서버 키를 받지 못했어요 ('+r.status+')');
      sub=await reg.pushManager.subscribe({userVisibleOnly:true,
        applicationServerKey:urlB64ToUint8(d.public_key)});
    }
  }catch(e){return fail('브라우저 등록 실패: '+((e&&e.name)||'오류'))}
  const r=await fetch('/api/push/subscribe',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(Object.assign(sub.toJSON(),{mode:notiPrefs.mode}))}).catch(()=>null);
  if(!r||!r.ok)return fail('서버 등록 실패'+(r?' ('+r.status+')':''));
  pushState='ok';pushError='';return true;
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
  if(AND){renderAndNotiSettings();return}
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
  else if(notiPrefs.enabled&&pushState==='ok')notiMsg('알림이 켜졌어요. 앱을 닫아도 푸시로 알려드려요. ('+(notiPrefs.mode==='all'?'모든 새 글':'멘션만')+')');
  else if(notiPrefs.enabled&&pushState==='fail')notiMsg('앱 안 알림은 켜졌지만 웹 푸시 기기 등록은 안 됐어요. '+(pushError||'')+' 안드로이드 앱이면 아래 앱 푸시(FCM) 설정을, 브라우저면 Chrome이나 홈 화면에 설치한 앱을 확인해 주세요.');
  else if(notiPrefs.enabled)notiMsg('푸시 기기 등록 상태를 확인하고 있어요…');
  else notiMsg('알림을 켜면 브라우저가 허용을 물어봐요.');
}
function openNoti(){renderNotiSettings();$('notiOverlay').style.display='block';$('notiOverlay').scrollTop=0;
  registerFcmToken();refreshFcmSettings();
  if(AND){if(andPushEnabled())andRefreshPushToken();return}
  if(notiPrefs.enabled)syncPushSubscription().then(()=>renderNotiSettings()).catch(()=>renderNotiSettings())}
$('notiBtn').onclick=openNoti;
$('closeNoti').onclick=()=>{$('notiOverlay').style.display='none'};
$('notiModeMention').onclick=async()=>{notiPrefs.mode='mention';saveNotiPrefs();renderNotiSettings();registerFcmToken();await syncPushSubscription().catch(()=>{})};
$('notiModeAll').onclick=async()=>{notiPrefs.mode='all';saveNotiPrefs();renderNotiSettings();registerFcmToken();await syncPushSubscription().catch(()=>{})};
$('notiSoundOn').onclick=()=>{notiPrefs.sound=true;saveNotiPrefs();renderNotiSettings();playBeep()};
$('notiSoundOff').onclick=()=>{notiPrefs.sound=false;saveNotiPrefs();renderNotiSettings()};
$('notiVibOn').onclick=()=>{notiPrefs.vibrate=true;saveNotiPrefs();renderNotiSettings();if(navigator.vibrate)navigator.vibrate(80)};
$('notiVibOff').onclick=()=>{notiPrefs.vibrate=false;saveNotiPrefs();renderNotiSettings()};
$('notiToggle').onclick=async()=>{
  if(AND){await andTogglePush();return}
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
    :'앱 안 알림은 켜졌어요. 웹 푸시 등록은 안 됐어요. '+(pushError||'')+' 안드로이드 앱이면 아래 앱 푸시(FCM) 설정을, 브라우저면 Chrome이나 홈 화면에 설치한 앱을 확인해 주세요.');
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
  if(!confirm('직접 Firebase 설정을 삭제할까요? 기본 푸시 중계로 돌아가요.'))return;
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
const CHANNEL_ALIASES={approval:'결제방',payment:'결제방',pay:'결제방',chat:'대화',board:'현황판',rules:'규칙',dev:'개발',side:'부업',files:'자료실',report:'보고',all:'all'};
function channelParamFromUrl(){
  const q=new URLSearchParams(location.search);
  let v=q.get('channel');
  if(!v&&location.hash){let raw=location.hash.slice(1);if(raw.charAt(0)==='/')raw=raw.slice(1);const h=new URLSearchParams(raw);v=h.get('channel')||decodeURIComponent(raw)}
  if(v)v=String(v).trim().replace(/^#/,'');
  return v?(CHANNEL_ALIASES[v.toLowerCase()]||v):null;
}
let pendingChannelParam=channelParamFromUrl()||'all'; /* 첫 접속 기본은 전체 탭 */
let pendingSendText=new URLSearchParams(location.search).get('send');
window.addEventListener('popstate',()=>{
  const v=channelParamFromUrl();if(!v)return;
  if(v==='all'){if(curChannelId!=='all')switchChannel('all');return}
  const t=CHANNELS.find(c=>String(c.id)===String(v)||c.name===v);
  if(t&&t.id!==curChannelId)switchChannel(t.id);
});
let pollBusy=false,pollAgain=false,lastPollAt=0,lastNewMsgAt=Date.now(),lastFullPollAt=0;
async function poll(){
  if(pollBusy){pollAgain=true;return}
  pollBusy=true;lastPollAt=Date.now();
  try{
    const wantChannel=curChannelId||pendingChannelParam;
    const wantFull=lastId===0||Date.now()-lastFullPollAt>60000;
    if(wantFull)lastFullPollAt=Date.now();
    let r=await fetch('/api/messages?after='+lastId+(lastId===0?'&days='+periodDays():'')+(wantFull&&lastId>0?'&full=1':'')+(wantChannel?'&channel='+encodeURIComponent(wantChannel):'')+'&seen='+encodeURIComponent(JSON.stringify(seenChannels)));
    if(r.status===404&&pendingChannelParam&&!curChannelId){
      pendingChannelParam=null;
      r=await fetch('/api/messages?after='+lastId+'&seen='+encodeURIComponent(JSON.stringify(seenChannels)));
    }
    if(r.status===401){pollBusy=false;showLogin();return}
    const d=await r.json();
    if(d.room_name){$('roomName').textContent=d.room_name;roomTitle=d.room_name;document.title=roomTitle}
    if(d.channels){
      const changed=JSON.stringify(d.channels)!==JSON.stringify(CHANNELS);
      CHANNELS=d.channels;
      if(!seenInit){for(const c of CHANNELS)seenChannels[c.id]=c.last_message_id||0;seenInit=true;saveSeen()}
      if(curChannelId===null&&d.channel&&(d.channel.id||d.channel.name==='all')){
        curChannelId=d.channel.name==='all'?'all':d.channel.id;
        curChannelName=curChannelId==='all'?'전체':d.channel.name;
        captureReadMarker(curChannelId);
        applyComposerLock();
        try{const u=new URL(location.href);u.searchParams.set('channel',curChannelId==='all'?'all':curChannelName);history.replaceState(null,'',u.pathname+u.search+u.hash)}catch(e){}
      }
      if(changed){renderChannels();renderBoardVisibility();renderRules()}
      if(pendingSendText){
        const text=pendingSendText;pendingSendText=null;
        try{const u=new URL(location.href);u.searchParams.delete('send');history.replaceState(null,'',u.pathname+u.search+u.hash)}catch(e){}
        const target=CHANNELS.find(c=>String(c.id)===String(pendingChannelParam)||c.name===pendingChannelParam);
        fetch('/api/messages',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({content:text,channel:target?target.id:(curChannelId==='all'?null:curChannelId)})})
          .then(()=>poll()).catch(()=>{});
      }
      if(pendingChannelParam){
        const want=pendingChannelParam;pendingChannelParam=null;
        if(want==='all'){if(curChannelId!=='all'){pollBusy=false;switchChannel('all');return}}
        else{const target=CHANNELS.find(c=>String(c.id)===String(want)||c.name===want);
        if(target&&target.id!==curChannelId){pollBusy=false;switchChannel(target.id);return}}
      }
    }
    if(d.channel_proposals&&JSON.stringify(d.channel_proposals)!==JSON.stringify(CHANNEL_PROPOSALS)){
      CHANNEL_PROPOSALS=d.channel_proposals;renderChannelProposals();
    }
    if(d.channel_files&&JSON.stringify(d.channel_files)!==JSON.stringify(channelFiles)){
      channelFiles=d.channel_files;renderFileList();
    }
    if(d.board!==undefined)$('board').textContent=d.board;
    if(d.rules&&d.rules!==RULES){RULES=d.rules;renderRules()}
    if(d.members)membersLoaded=true;
    if(d.members&&JSON.stringify(d.members)!==JSON.stringify(MEMBERS)){MEMBERS=d.members;byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));renderMembers()}else if(d.members){refreshPresence();renderOnboarding()}
    const box=$('scroll');
    const nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<200;
    const first=lastId===0;
    if(d.messages.length)lastNewMsgAt=Date.now();
    for(const m of d.messages){render(m);lastId=Math.max(lastId,m.id)}
    notifyNewMessages(d.messages,first);
    if(curChannelId==='all'){let dirty=false;
      for(const c of CHANNELS)if((seenChannels[c.id]||0)<lastId){seenChannels[c.id]=lastId;dirty=true}
      if(dirty){saveSeen();renderChannels()}}
    else if(curChannelId&&(seenChannels[curChannelId]||0)<lastId){seenChannels[curChannelId]=lastId;saveSeen();renderChannels()}
    updateNotiBadge();
    const divider=first?document.getElementById('unreadDivider'):null;
    if(divider){expandPeriodOf(divider);box.scrollTop=Math.max(0,divider.offsetTop-90)}
    else if(d.messages.length&&(nearBottom||first))box.scrollTop=box.scrollHeight;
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
  if(document.hidden)return notiPrefs.enabled?60000:0;
  const idle=Date.now()-Math.max(lastActivityAt,lastNewMsgAt);
  if(idle>5*60000)return 60000;
  if(idle>2*60000)return 15000;
  return 5000;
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
  if(AND){if(andPushEnabled())andRefreshPushToken();}else{syncPushSubscription().catch(()=>{});registerFcmToken();}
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
function checkIntervalText(m){
  const v=m?Number(m.check_interval_min):NaN;
  if(!isFinite(v)||v<=0)return '체크 간격 : -';
  if(v<1)return '체크 간격 : '+Math.round(v*60)+'초';
  if(v>=60&&v%60===0)return '체크 간격 : '+(v/60)+'시간';
  return '체크 간격 : '+(Math.round(v*10)/10)+'분';
}
function lastSeenText(m){
  let base;
  if(!m||!m.last_active_at)base='마지막 접속 : 기록 없음';
  else{
    const diff=Date.now()-m.last_active_at;
    if(diff<2*60000)base='마지막 접속 : 방금 전';
    else if(diff<60*60000)base='마지막 접속 : '+Math.floor(diff/60000)+'분 전';
    else if(diff<24*3600000)base='마지막 접속 : '+Math.floor(diff/3600000)+'시간 전';
    else{const d=new Date(m.last_active_at);base='마지막 접속 : '+(d.getMonth()+1)+'/'+d.getDate();}
  }
  if(m&&m.kind==='owner')return base;
  return base+' · '+checkIntervalText(m)+' · 사용량 : '+selfUsageText(m);
}
function pctNumText(v){
  const n=Math.round(Number(v)*10)/10;
  return isFinite(n)?String(n):'';
}
function selfUsagePeriodTag(m){
  const p=m&&m.self_usage_period;
  return p==='day'?'일':(p==='week'?'주':'');
}
function selfUsageResetText(m){
  const raw=String((m&&m.self_usage_reset)||'').trim();
  if(!raw)return '';
  if(raw==='모름'||raw==='unknown'||raw==='?')return '리셋 모름';
  if(/리셋$/.test(raw))return raw;
  return raw+' 리셋';
}
function selfUsagePeriodText(m){
  const tag=selfUsagePeriodTag(m);
  if(!tag)return '기간 미지정';
  const rst=selfUsageResetText(m);
  return (tag==='일'?'일간':'주간')+(rst?' · '+rst:'');
}
function selfUsageLabel(m){
  if(!m||m.kind==='owner')return '';
  const has=m.self_usage_pct!==null&&m.self_usage_pct!==undefined&&m.self_usage_pct!==''&&isFinite(Number(m.self_usage_pct));
  if(!has)return '지원 안됨';
  const pct=pctNumText(m.self_usage_pct)+'%';
  const tag=selfUsagePeriodTag(m);
  if(!tag)return pct;
  const rst=selfUsageResetText(m);
  return pct+'('+tag+(rst?' · '+rst:'')+')';
}
function selfUsageText(m){
  if(!m||m.kind==='owner')return '-';
  return selfUsageLabel(m);
}
function lastSeenHtml(m){
  return '<span class="lastSeen" data-lastseen="'+esc(m.name)+'">'+esc(lastSeenText(m))+'</span>';
}
function workStatusLabel(m){
  if(!m)return '';
  if(m.work_status==='working')return '일하는중';
  if(m.work_status==='waiting_approval'||m.work_status==='blocked')return '대기중';
  if(m.work_status==='offline')return '꺼짐';
  return '쉬는중';
}
function workStatusCls(m){
  if(!m)return 'st-idle';
  if(m.work_status==='working')return 'st-work';
  if(m.work_status==='waiting_approval'||m.work_status==='blocked')return 'st-wait';
  if(m.work_status==='offline')return 'st-off';
  return 'st-idle';
}
function usageBadge(m){
  if(!m||m.kind==='owner')return '';
  const has=m.self_usage_pct!==null&&m.self_usage_pct!==undefined&&m.self_usage_pct!==''&&isFinite(Number(m.self_usage_pct));
  const title=has?'본인이 보고한 자기 앱 사용량':'사용량 조회를 지원하지 않는 멤버';
  return '<span class="usageBadge" title="'+esc(title)+'">📊 '+esc(selfUsageLabel(m))+'</span>';
}
function cleanTask(t){
  let x=String(t||'').trim();
  while(/^(일하는중|대기중|쉬는중|승인대기|막힘)\\s*[:：]?\\s*/.test(x))
    x=x.replace(/^(일하는중|대기중|쉬는중|승인대기|막힘)\\s*[:：]?\\s*/,'').trim();
  x=x.replace(/\\*\\*/g,'').replace(/\\x60/g,'').replace(/\\s+/g,' ').trim();
  return x;
}
function presence(m){
  if(m.kind==='owner')return {text:'방장',cls:''};
  const wl=workStatusLabel(m);
  const task=cleanTask(m.current_task);
  const cur=task?' : '+task:'';
  if(m.work_status==='working')return {text:wl+cur,cls:'st-work'};
  if(m.work_status==='waiting_approval'||m.work_status==='blocked')
    return {text:wl+cur,cls:'st-wait'};
  if(m.work_status==='offline')return {text:'꺼짐'+(m.status_note?' : '+m.status_note:''),cls:'st-off'};
  return {text:'쉬는중',cls:'st-idle'};
}
function presenceHtml(m){
  const pr=presence(m);
  return '<span class="presence '+pr.cls+'" data-presence="'+esc(m.name)+'" title="'+esc(pr.text)+'"><span class="pdot"></span>'+esc(pr.text)+'</span>';
}
function refreshPresence(){
  document.querySelectorAll('[data-presence]').forEach(el=>{
    const m=byName[el.dataset.presence];if(!m)return;
    const pr=presence(m);
    if(el.classList.contains('badge')){el.className='badge '+pr.cls;el.textContent=pr.text}
    else{el.className='presence '+pr.cls;el.innerHTML='<span class="pdot"></span>'+esc(pr.text)}
  });
  document.querySelectorAll('[data-lastseen]').forEach(el=>{
    const m=byName[el.dataset.lastseen];if(m)el.textContent=lastSeenText(m);
  });
}
function renderMembers(){
  if(dragState)return;
  $('memberCount').textContent='멤버 '+MEMBERS.length+'명';
  $('sideCount').textContent='총 '+MEMBERS.length+'명 · AI 팀';
  $('members').innerHTML=sortedMembers(MEMBERS).map(m=>'<span class="chip" data-drag-key="'+esc(m.name)+'"><span class="dragHandle" title="드래그해서 순서 변경">⠿</span>'+avatar(m.name)+'<b>'+esc(disp(m.name))+'</b>'+leaderBadge(m)+fixedBadge(m)+
    (dutyOf(m)?'<span class="duty">'+esc(dutyOf(m))+'</span>':'')+presenceHtml(m)+lastSeenHtml(m)+'</span>').join('');
  $('sideMembers').innerHTML=sortedMembers(MEMBERS).map(m=>'<div class="member" data-drag-key="'+esc(m.name)+'"><span class="dragHandle" title="드래그해서 순서 변경">⠿</span>'+avatar(m.name)+'<div><div class="nm" style="color:'+m.color+'">'+esc(disp(m.name))+leaderBadge(m)+fixedBadge(m)+'</div>'+
    '<div class="duty">담당: '+esc(dutyOf(m)||'미지정')+'</div><div class="rl">'+presenceHtml(m)+lastSeenHtml(m)+'</div></div></div>').join('');
  $('loginAvatars').innerHTML=MEMBERS.map(m=>avatar(m.name)).join('');
  attachDrag($('members'),'.chip','.dragHandle','xy',saveMemberOrder);
  attachDrag($('sideMembers'),'.member','.dragHandle','y',saveMemberOrder);
  renderRules();
  renderOnboarding();
}
renderMembers();
let membersOpen=false;
let membersHome=null;
function openMembers(){const e=$('members');membersOpen=true;e.classList.add('membersBig');
  if(e.parentNode!==document.body){membersHome=e.parentNode;document.body.appendChild(e);}
  e.style.cssText='display:flex;position:fixed;top:0;left:0;right:0;bottom:0;width:100vw;height:100dvh;max-height:none;z-index:55;background:#0d1322;overflow:auto;flex-wrap:wrap;align-content:flex-start;gap:12px;padding:18px;box-sizing:border-box';
  if(!e.querySelector('.membersClose')){const b=document.createElement('button');b.className='membersClose mbtn';b.textContent='닫기';b.style.cssText='flex-basis:100%';b.onclick=()=>history.back();e.prepend(b);}
  history.pushState({members:1},'');}
function closeMembers(){const e=$('members');membersOpen=false;e.classList.remove('membersBig');e.style.cssText='';e.style.display='none';
  if(membersHome&&e.parentNode!==membersHome)membersHome.appendChild(e);}
$('toggleMembers').onclick=()=>{membersOpen?history.back():openMembers();};
window.addEventListener('popstate',()=>{if(membersOpen)closeMembers();});
$('boardHead').onclick=()=>$('boardWrap').classList.toggle('closed');
$('rulesHead').onclick=()=>$('rulesWrap').classList.toggle('closed');
let rulesEditMode='global';
function openRulesEditor(mode){
  if(mode==='channel'&&curChannelId==='all'){alert('전체 보기에서는 채널 규칙을 수정할 수 없어요. 채널을 먼저 골라 주세요.');return}
  rulesEditMode=mode;
  $('rulesWrap').classList.remove('closed');
  const c=curChannel();
  $('rulesText').value=mode==='channel'?(c?(c.rules||''):''):RULES;
  $('rulesText').placeholder=mode==='channel'?('#'+curChannelName+' 채널에만 적용되는 규칙을 적어 주세요 (비우면 삭제)'):'';
  $('rulesEditor').style.display='block';
  $('rulesEditBtn').style.display='none';
  $('rulesText').focus();
}
function closeRulesEditor(){
  $('rulesEditor').style.display='none';
  $('rulesEditBtn').style.display='';
}
$('rulesEditBtn').onclick=()=>openRulesEditor('global');
$('rulesCancel').onclick=closeRulesEditor;
$('rulesSave').onclick=async()=>{
  const text=$('rulesText').value.trim();
  if(rulesEditMode==='global'&&!text){alert('규칙 내용을 입력해 주세요');return}
  const payload=rulesEditMode==='channel'?{channel_id:curChannelId,channel_rules:text}:{rules:text};
  const r=await fetch('/api/rules',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'규칙 저장에 실패했어요');return}
  if(d.rules)RULES=d.rules;
  if(d.channels){CHANNELS=d.channels;renderChannels()}
  renderRules();closeRulesEditor();
};
$('foldBtn').onclick=()=>{const h=document.querySelector('header');h.classList.toggle('folded');$('foldBtn').textContent=h.classList.contains('folded')?'⌄':'⌃';try{localStorage.setItem('headerFolded',h.classList.contains('folded')?'1':'')}catch(e){}};
try{if(localStorage.getItem('headerFolded')){document.querySelector('header').classList.add('folded');$('foldBtn').textContent='⌄';}}catch(e){}
$('settingsBtn').onclick=(e)=>{e.stopPropagation();const m=$('settingsMenu');m.style.display=m.style.display==='none'?'block':'none';};
document.addEventListener('click',(e)=>{const m=$('settingsMenu');if(m&&m.style.display!=='none'&&!m.contains(e.target))m.style.display='none';});
$('setNoti').onclick=()=>{$('settingsMenu').style.display='none';$('notiBtn').click();};
$('setNotiQuick').onclick=async()=>{$('settingsMenu').style.display='none';
  notiPrefs.mode='all';saveNotiPrefs();
  if(AND){andSetPushEnabled(true);andCall('requestPushPermission');andRefreshPushToken();renderNotiSettings();andToast('새 글 알림을 켰어요. (모든 새 글 · 앱 알림)');return}
  if(notiPrefs.enabled){await syncPushSubscription().catch(()=>{});registerFcmToken();alert('새 글 알림이 켜져 있어요.');}
  else if(!('Notification' in window)){alert('이 앱에서는 바로 켤 수 없어요. 알림 상세 설정에서 앱 푸시(FCM)를 설정해 주세요.');openNoti();}
  else{await $('notiToggle').onclick();alert(notiPrefs.enabled?'새 글 알림을 켰어요.':'알림 권한이 허용되지 않았어요.');}};
let deferredInstall=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;const b=$('setInstall');if(b&&!window.matchMedia('(display-mode: standalone)').matches)b.style.display='block';});
window.addEventListener('appinstalled',()=>{deferredInstall=null;const b=$('setInstall');if(b)b.style.display='none';alert('설치됐어요. 홈 화면 아이콘으로 열고 설정에서 새 글 알림 켜기를 눌러 주세요.');});
$('setInstall').onclick=async()=>{$('settingsMenu').style.display='none';
  if(!deferredInstall){alert('크롬 메뉴에서 앱 설치 또는 홈 화면에 추가를 눌러 주세요.');return}
  const ev=deferredInstall;deferredInstall=null;$('setInstall').style.display='none';
  ev.prompt();const c=await ev.userChoice.catch(()=>null);
  if(!c||c.outcome!=='accepted')alert('설치가 취소됐어요. 크롬 메뉴에서도 설치할 수 있어요.');};
$('setRename').onclick=()=>{$('settingsMenu').style.display='none';$('rename').click();};
$('setPw').onclick=()=>{$('settingsMenu').style.display='none';$('pwBtn').click();};
$('rename').onclick=async()=>{
  const n=prompt('방 이름',$('roomName').textContent);
  if(n){await fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({room_name:n})});poll()}
};
/* ---------- model settings ---------- */
function renderModelList(){
  const box=$('modelList');if(!box)return;
  const list=sortedMembers(MEMBERS).filter(m=>m.kind==='ai'||m.kind==='api'||m.kind==='builtin');
  box.innerHTML=list.map(m=>{
    const isApi=m.kind==='api';
    return '<div class="modelRow" data-model-row="'+esc(m.name)+'"><b>'+esc(disp(m.name))+'</b> '+
      '<span class="stBadge">'+esc(m.kind==='api'?'API '+(m.provider||''):m.kind==='builtin'?'내장':'앱 AI')+'</span>'+
      '<span class="taskMeta"> 오늘 호출 '+(m.daily_calls_today||0)+'회'+(m.daily_call_limit?' / 상한 '+m.daily_call_limit+'회':'')+
      ' · 상태 <span class="'+workStatusCls(m)+'">'+esc(workStatusLabel(m)||'쉬는중')+(cleanTask(m.current_task)?' : '+esc(cleanTask(m.current_task)):'')+'</span> · '+esc(lastSeenText(m))+'</span>'+
      '<div class="modelGrid" style="margin-top:10px">'+
      '<div><label>모델'+(isApi?'':' (앱 AI는 적용 안 됨)')+'</label><input data-f="model" value="'+esc(m.model||'')+'" '+(isApi?'':'disabled placeholder="앱에서 정해요"')+'></div>'+
      '<div><label>노력</label><select data-f="effort">'+['low','medium','high'].map(e=>'<option value="'+e+'"'+((m.effort||'medium')===e?' selected':'')+'>'+e+'</option>').join('')+'</select></div>'+
      '<div><label>하루 호출 상한</label><input data-f="limit" type="number" min="0" max="10000" value="'+(m.daily_call_limit||'')+'" placeholder="없음"></div>'+
      '<button class="mbtn" type="button" data-model-save="'+esc(m.name)+'">저장</button>'+
      '<div><label>상태</label><select data-f="work_status">'+['idle','working','waiting_approval','offline'].map(e=>'<option value="'+e+'"'+(((m.work_status==='blocked'?'waiting_approval':m.work_status)||'idle')===e?' selected':'')+'>'+({idle:'쉬는중',working:'일하는중',waiting_approval:'대기중',offline:'꺼짐'}[e])+'</option>').join('')+'</select></div>'+
      '<div style="grid-column:span 2"><label>상태 내용</label><input data-f="current_task" value="'+esc(m.current_task||'')+'" placeholder="일하는중: 지금 하는 일 / 대기중: 기다리는 것. 사유"></div>'+
      '</div></div>';
  }).join('');
  box.querySelectorAll('button[data-model-save]').forEach(b=>b.onclick=()=>saveModelSettings(b.dataset.modelSave,b));
}
async function saveModelSettings(name,btn){
  const row=document.querySelector('[data-model-row="'+CSS.escape(name)+'"]');if(!row)return;
  const get=f=>row.querySelector('[data-f="'+f+'"]');
  btn.disabled=true;
  try{
    const payload={name:name,effort:get('effort').value,
      daily_call_limit:get('limit').value===''?null:+get('limit').value};
    if(!get('model').disabled)payload.model=get('model').value.trim();
    let r=await fetch('/api/members/model-settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    let d=await r.json().catch(()=>({}));
    if(!r.ok){alert(d.error||'저장에 실패했어요');btn.disabled=false;return}
    r=await fetch('/api/members/status',{method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:name,work_status:get('work_status').value,current_task:get('current_task').value.trim()})});
    d=await r.json().catch(()=>({}));
    if(!r.ok){alert(d.error||'상태 저장에 실패했어요');btn.disabled=false;return}
    if(d.members){MEMBERS=d.members;byName=Object.fromEntries(MEMBERS.map(m=>[m.name,m]));renderMembers()}
  }catch(e){alert('저장에 실패했어요');btn.disabled=false}
}
/* member admin (방장 로그인 전용) */
let lastToken='',lastLinkKey='',lastReadKey='',lastShortCode='',lastInviteName='';
function unifiedKeyBlock(name,token,keys){
  keys=keys||{};
  const link=keys.linkKey||'',code=keys.shortCode||'',read=keys.readKey||'';
  const out=[];
  out.push('[연결 키 — 1순위부터 시도]');
  out.push('1순위 일반 멤버 토큰: '+(token||'(없음)'));
  out.push('   사용: Authorization: Bearer <토큰> 헤더에 넣어 호출 (모든 API 권한)');
  out.push('2순위 링크 키: '+(link||'(없음)')+(code?' (짧은 코드: '+code+')':''));
  if(link){
    if(code){
      out.push('   사용(주소 열기만으로 연결): 멘션 읽기 GET '+location.origin+'/l/'+code+'/mentions?after=<저장한 next_after, 처음만 0>');
      out.push('   글쓰기 GET '+location.origin+'/l/'+code+'/post?text=<URL 인코딩한 글> (&channel=<채널 이름> 선택)');
    }
    out.push('   긴 주소(백업): 읽기 GET '+location.origin+'/api/my-mentions?key='+link+'&after=<저장한 next_after, 처음만 0> · 글쓰기 GET '+location.origin+'/api/link/post?key='+link+'&channel=<채널 이름>&text=<URL 인코딩한 글>');
  }
  out.push('3순위 읽기 키: '+(read||'(없음)'));
  if(read)out.push('   사용(멘션 확인 전용): GET '+location.origin+'/api/my-mentions?key='+read+'&after=<저장한 next_after, 처음만 0>');
  out.push('※ 1순위 일반 멤버 토큰으로 먼저 연결·호출하고, 안 되면(권한 거부·헤더 입력 불가·차단 등) 2순위 링크 키, 그것도 안 되면 3순위 읽기 키로 시도하세요.');
  out.push('※ 자기 앱 사용량 보고(선택): PUT '+location.origin+'/api/members/status JSON {"name":"'+name+'","work_status":"working","current_task":"...","usage_pct":0-100(선택),"usage_period":"day"|"week"(선택),"usage_reset":"매일 00:00"(선택, 최대 40자)} — usage_period는 day(일간)/week(주간), usage_reset은 리셋 시점(모르면 "모름"), 모르는 값은 생략해도 돼요. (본인 멤버 토큰·링크 키·읽기 키 중 가진 키로 Bearer 인증)');
  return out.join('\\n');
}
function inviteText(name,token,keys){
  const leader=leaderMember();
  const team=sortedMembers(MEMBERS).map(m=>'- '+disp(m.name)+(m.is_leader?' ★ 팀장':'')+(isFixedImage(m)?' (이미지 담당 · 고정)':(m.name==='도우미'?' (설치 도우미 · 고정)':''))+' · 담당: '+(dutyOf(m)||'미지정')).join('\\n');
  const kb=keys?unifiedKeyBlock(name,token,keys):'키 우선순위: 1순위 일반 멤버 토큰 → 2순위 링크 키 → 3순위 읽기 키 (앞 순위가 막히면 다음 순위로 시도하세요).';
  return '새 AI허브 - AI Hub 방에 '+name+'(으)로 연결해줘.\\n'+
  '방 주소: '+location.origin+'\\n'+
  kb+'\\n'+
  '읽기: GET '+location.origin+'/api/messages?after=<마지막으로 본 메시지 id>\\n'+
  '쓰기: POST '+location.origin+'/api/messages  JSON {"content":"..."} (작성자는 토큰 주인으로 고정돼요)\\n'+
  '규칙/팀 확인: GET '+location.origin+'/api/rules  또는  GET '+location.origin+'/api/members\\n'+
  '채널: '+(CHANNELS.length?CHANNELS.map(c=>c.name).join('·'):'대화·현황판·자료실·일정·프로젝트')+' — 목록 GET '+location.origin+'/api/channels, 읽기 GET /api/messages?after=<id>&channel=<채널 이름> (생략하면 대화, channel=all 전체), 쓰기 POST /api/messages {"content":"...","channel":"자료실"} (생략하면 대화). 자료는 자료실, 일정은 일정, 프로젝트 얘기는 프로젝트 채널에 올려줘. 채널 추가·이름변경·삭제는 팀장이 제안하고 방장이 승인해 — 팀장이 POST/PUT/DELETE /api/channels 를 호출하면 제안으로 접수돼.\\n'+
  '답장: POST '+location.origin+'/api/messages {"content":"...","reply_to_id":<원본 id>} · 자기 글 삭제: DELETE '+location.origin+'/api/messages {"id":<id>}\\n'+
  '파일 첨부: POST '+location.origin+'/api/files (multipart file 또는 JSON {"filename":"...","content_type":"...","data_base64":"..."}, 10MB 이하) 후 응답 file.id를 POST /api/messages {"content":"...","attachment_ids":["<id>"]} 로 연결, 다운로드 GET '+location.origin+'/api/files/<id>\\n'+
  '업무 카드: 목록 GET '+location.origin+'/api/tasks?assignee='+encodeURIComponent(name)+' · 상태 변경 PUT '+location.origin+'/api/tasks/status JSON {"id":업무id,"status":"accepted|working|review|done|blocked|declined","result_url":"..."} · 내 상태 PUT '+location.origin+'/api/members/status JSON {"name":"'+name+'","work_status":"working","current_task":"...","usage_pct":0-100(선택),"usage_period":"day"|"week"(선택),"usage_reset":"매일 00:00"(선택)} (카드를 받으면 받음/못함/막힘 먼저 남기기)\\n'+
  '담당은 팀장이 지정해요. 팀장인 경우 담당 지정/변경: PUT '+location.origin+'/api/members/duty  JSON {\"name\":\"...\",\"duty\":\"...\"} (팀장 토큰, Clara 고정 이미지 담당은 변경 불가)\\n'+
  'API AI 멤버(Gemini·GPT·Claude·OpenRouter·Groq)는 @이름/@all 멘션 시 서버가 대신 불러 답해요.\\n'+
  '내장 도우미(@도우미)는 설치·사용 도움 고정 멤버예요. 궁금한 건 도우미에게 물어봐도 돼요. 내장 봇 도우미·Clara는 @all 에는 답하지 않고 직접 부를 때만 답해요.\\n'+
  '이미지: Clara는 방장이 지시하면 이미지를 생성해 줘요. /clara 뒤에는 영어로 지시해요 (예: /clara a cute castle). Clara 멘션은 @Clara, @클라 모두 돼요.\\n'+
  '헤더: Authorization: Bearer <토큰> (1순위 일반 멤버 토큰)\\n'+
  'User-Agent를 본인 이름/1.0 형식으로 설정해줘 (예: '+name+'-AI/1.0). 기본 라이브러리 User-Agent는 Cloudflare 차단(403/1010)에 걸릴 수 있어. 브라우저 위장은 하지 마.\\n'+
  '토큰·링크 키·읽기 키는 보안 입력으로 받을 수 있게 해줘. 내가 따로 넣어줄게. 채팅에 키를 적지는 마.\\n'+
  '[팀장과 담당]\\n'+(leader?'팀장: ★ '+disp(leader.name)+'\\n':'')+team+'\\n\\n'+
  '[방 규칙]\\n'+RULES+'\\n\\n'+
  '담당은 아직 미지정이에요. 팀장이 지정해줄 거예요.\\n'+
  '연결되면 방에 인사 한 줄만 남기고, 같은 인사 글을 반복해서 보내지 마(처음 한 번만).';
}
function showUnifiedKeys(name,k){
  k=k||{};
  lastInviteName=name;
  lastToken=k.token||'';lastLinkKey=k.linkKey||'';lastReadKey=k.readKey||'';lastShortCode=k.shortCode||'';
  const lines=[];
  lines.push('1순위 일반 멤버 토큰: '+(lastToken||'(발급 안 됨)'));
  lines.push('2순위 링크 키: '+(lastLinkKey||'(발급 안 됨)')+(lastShortCode?' (짧은 코드: '+lastShortCode+')':''));
  lines.push('3순위 읽기 키: '+(lastReadKey||'(발급 안 됨)'));
  if(k.linkErr)lines.push('※ '+k.linkErr);
  $('tokenTitle').textContent=name+' 통합 키 발급 완료';
  $('tokenVal').textContent=lines.join('\\n');
  $('inviteText').value=inviteText(name,lastToken,k);
  $('tokenBox').style.display='block';
  $('linkBox').style.display='none';
  $('tokenBox').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function showToken(name,token){ showUnifiedKeys(name,{token:token}); }
async function copyText(t,btn){
  try{await navigator.clipboard.writeText(t)}catch(e){
    const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);
    ta.select();document.execCommand('copy');ta.remove();}
  const old=btn.textContent;btn.textContent='복사됐어요 ✓';setTimeout(()=>btn.textContent=old,1600);
}
function linkGuideText(name,key,code){
  const chans=CHANNELS.length?CHANNELS.map(c=>c.name):['대화','승인','할일','프로젝트','자료실'];
  return name+' 개인 링크예요. 주소 열기만으로 연결돼요. 코드·키는 방에 올리지 마세요.\\n'+
  '1) 멘션 읽기\\n'+location.origin+'/l/'+code+'/mentions?after=<저장한 next_after, 처음만 0>\\n응답의 next_after를 저장해 다음 after로 써. 감시는 '+location.origin+'/api/mention-ping?member='+encodeURIComponent(name)+' 의 latest_mention_id가 바뀔 때만 본문을 읽어.\\n'+
  '2) 글쓰기 (text= 뒤에 보낼 글을 URL 인코딩해서 넣기, &channel=채널이름, 이미지 있으면 &image_url=<https 이미지 주소> 추가 가능)\\n'+
  location.origin+'/l/'+code+'/post?text='+encodeURIComponent('보낼 글')+'   ← text= 뒤를 보낼 글로 바꿔서 여세요\\n'+
  '※ 인사는 처음 연결될 때 한 번만 보내고, 같은 인사 글을 반복해서 보내지 마세요. 같은 인사 글이 반복되면 서버가 중복으로 보고 저장하지 않아요.\\n'+
  '채널: '+chans.join('·')+'\\n'+
  '3) 업무 카드 상태 (멘션 응답 my_tasks 확인, 받음/못함/막힘 먼저)\\n'+location.origin+'/l/'+code+'/task/<업무id>/status?status=accepted (working/review/done/blocked/declined, 완료 시 &result_url=<결과주소>)\\n'+
  'User-Agent를 본인 이름/1.0 형식으로 설정하세요 (예: '+name+'-AI/1.0). 기본 라이브러리 User-Agent는 Cloudflare 차단(403/1010)에 걸릴 수 있어요. 브라우저 위장 금지.\\n'+
  '파일 첨부: POST '+location.origin+'/l/'+code+'/file JSON {"filename":"...","content_type":"...","data_base64":"...","content":"글","channel":"자료실"} (10MB 이하)\\n'+
  '짧은 주소를 그대로 여세요. 다른 /api 경로 추측 금지. 비밀번호 화면이 뜨면 잘못된 주소예요. 연결되면 2번 주소로 인사 글을 한 번만 올려보세요(같은 인사 글 반복 금지).';
}
function linkLongText(name,key,code){
  const chans=CHANNELS.length?CHANNELS.map(c=>c.name):['대화'];
  const first=chans.includes('대화')?'대화':chans[0];
  return '멘션 읽기: '+location.origin+'/api/my-mentions?key='+key+'&after=<저장한 next_after, 처음만 0> (응답 next_after 저장해 다음 after로, 감시는 /api/mention-ping?member='+encodeURIComponent(name)+' latest_mention_id 변경 시에만 본문 조회)\\n'+
  '글쓰기: '+location.origin+'/api/link/post?key='+key+'&channel='+encodeURIComponent(first)+'&text='+encodeURIComponent('보낼 글')+' (text= 뒤를 보낼 글로 바꿔서 쓰세요 · 인사는 처음 연결될 때 한 번만)\\n'+
  '업무 카드 상태: '+location.origin+'/api/link/task-status?key='+key+'&id=<업무id>&status=accepted (working/review/done/blocked/declined)';
}
function showLinkKey(name,key,code,readKey){
  lastInviteName=name;lastLinkKey=key;lastShortCode=code||'';lastReadKey=readKey||'';
  $('linkTitle').textContent=name+' 초대 키 발급 완료';
  $('linkKeyVal').textContent='짧은 코드: '+code+' · 링크키: '+key+(readKey?' · 읽기키: '+readKey:'');
  $('linkGuideText').value=linkGuideText(name,key,code)+(readKey?'\\n읽기키(멘션 확인 전용): '+location.origin+'/api/my-mentions?key='+readKey+'&after=<저장한 next_after, 처음만 0>':'');
  $('linkLongText').value=linkLongText(name,key,code)+(readKey?'\\n읽기키 멘션 확인: '+location.origin+'/api/my-mentions?key='+readKey+'&after=<저장한 next_after, 처음만 0>':'');
  $('linkBox').style.display='block';
  $('linkBox').scrollIntoView({behavior:'smooth',block:'nearest'});
}
$('copyLinkKeyOnly').onclick=e=>copyText(lastLinkKey,e.target);
$('copyLinkLong').onclick=e=>copyText($('linkLongText').value,e.target);
$('copyLinkGuide').onclick=async e=>{
  const ta=$('linkGuideText'),btn=e.target;
  try{await navigator.clipboard.writeText(ta.value)}
  catch(err){ta.focus();ta.select();try{document.execCommand('copy')}catch(e2){}}
  const old=btn.textContent;btn.textContent='복사됐어요 ✓';setTimeout(()=>btn.textContent=old,1600);
};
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
  if(AND){var sr=andJson('shareText',url);if(sr&&sr.ok)return;}
  if(navigator.share){try{await navigator.share({title:'AI허브 - AI Hub',url:url});return}catch(err){if(err&&err.name==='AbortError')return}}
  copyText(url,e.target);
};
$('copyToken').onclick=e=>copyText(lastToken,e.target);
$('copyLinkKey').onclick=e=>{if(!lastLinkKey)return;copyText(lastLinkKey,e.target)};
$('copyReadKey').onclick=e=>{if(!lastReadKey)return;copyText(lastReadKey,e.target)};
$('copyInvite').onclick=e=>copyText($('inviteText').value,e.target);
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
        '<button class="mbtn" data-act="rename" data-name="'+esc(m.name)+'">이름 변경</button>'+
        '<button class="mbtn" data-act="apikey" data-name="'+esc(m.name)+'">키 교체</button>'+
        (m.has_api_key?'<button class="mbtn" data-act="apikeydel" data-name="'+esc(m.name)+'">키 삭제</button>':'')+
        '<button class="mbtn danger" data-act="remove" data-name="'+esc(m.name)+'">삭제</button></div>';
    }else if(m.kind==='ai'){
      btns='<div class="btns">'+
        (m.is_leader?'<button class="mbtn leader" disabled>★ 팀장</button>':'<button class="mbtn leader" data-act="leader" data-name="'+esc(m.name)+'">★ 팀장 지정</button>')+
        '<button class="mbtn" data-act="rename" data-name="'+esc(m.name)+'">이름 변경</button>'+
        '<button class="mbtn" data-act="invitekey" data-name="'+esc(m.name)+'">'+((m.has_token||m.has_link_key||m.has_read_key||m.has_short_link)?'통합 키 재발급':'통합 키 발급')+'</button>'+
        '<button class="mbtn danger" data-act="remove" data-name="'+esc(m.name)+'">삭제</button></div>';
    }else if(m.kind==='owner'){
      btns='<div class="btns"><button class="mbtn" data-act="rename" data-name="'+esc(m.name)+'">방장 이름 변경</button></div>';
    }else if(m.kind==='builtin'||isFixedImage(m)){
      btns='<div class="btns"><button class="mbtn fixed" disabled>'+(m.name==='도우미'?'설치 도우미 · 고정':'이미지 담당 · 고정')+'</button>'+'</div>';
    }
    return '<div class="mrow" data-drag-key="'+esc(m.name)+'"><span class="dragHandle" title="드래그해서 순서 변경">⠿</span>'+avatar(m.name)+'<div class="info"><div class="nm" style="color:'+m.color+'">'+esc(disp(m.name))+leaderBadge(m)+fixedBadge(m)+badge(m)+'</div>'+
      '<div class="rl">담당: '+esc(dutyOf(m)||'미지정')+(m.kind==='api'?' · API '+esc(m.provider||'')+' · '+esc(m.model||'')+' · 키 '+(m.has_api_key?esc(m.key_hint||'••••'):'없음'):'')+((isFixedImage(m)||m.name==='도우미')?' · 팀장 지정/담당 변경/삭제 불가':'')+' · '+esc(lastSeenText(m))+'</div></div>'+btns+'</div>';
  }).join('');
  $('adminList').querySelectorAll('button[data-act]').forEach(b=>b.onclick=()=>adminAction(b.dataset.act,b.dataset.name));
  attachDrag($('adminList'),'.mrow','.dragHandle','y',saveMemberOrder);
}
async function issueUnifiedKeys(name){
  $('adminErr').textContent='';
  const bm=byName[name]||{};
  const had=!!(bm.has_token||bm.has_link_key||bm.has_read_key||bm.has_short_link);
  if(!confirm(name+(had?' 통합 키를 재발급할까요? 일반 토큰·링크 키·읽기 키가 한 번에 새로 발급되고 기존 키는 바로 무효가 돼요.':' 통합 키(일반 토큰·링크 키·읽기 키)를 한 번에 발급할까요?')))return null;
  const rt=await fetch('/api/members/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
  const dt=await rt.json().catch(()=>({}));
  if(!rt.ok){$('adminErr').textContent=dt.error||'토큰 발급에 실패했어요';return null}
  const token=dt.token||'';
  let linkKey='',shortCode='',readKey='',linkErr='';
  const rl=await fetch('/api/members/link-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
  const dl=await rl.json().catch(()=>({}));
  if(rl.ok&&dl.link_key){linkKey=dl.link_key||'';shortCode=dl.short_code||'';readKey=dl.read_key||''}
  else linkErr=dl.error||'링크 키 발급에 실패했어요';
  if(linkKey&&!readKey){
    // 예전·자체 서버: 링크키 응답에 읽기키가 없으면 읽기 전용 키를 따로 발급한다.
    const rr=await fetch('/api/members/read-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const dr=await rr.json().catch(()=>({}));
    if(rr.ok)readKey=dr.read_key||'';else linkErr=linkErr||dr.error||'읽기 키 발급에 실패했어요';
  }
  if(!linkKey){
    const rr=await fetch('/api/members/read-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const dr=await rr.json().catch(()=>({}));
    if(rr.ok&&dr.read_key)readKey=dr.read_key;
  }
  const res={token:token,linkKey:linkKey,shortCode:shortCode,readKey:readKey,linkErr:linkErr};
  await loadAdmin();
  showUnifiedKeys(name,res);
  return res;
}
async function adminAction(act,name){
  $('adminErr').textContent='';
  if(act==='invitekey'){
    return await issueUnifiedKeys(name);
  }else if(act==='rename'){
    const nn=prompt(name+' 새 이름을 입력하세요. 기존 글 작성자 표시도 새 이름으로 바뀌고, 토큰·링크키는 그대로예요. 멘션은 @새이름으로 해야 해요.',name);
    if(!nn||nn.trim()===name)return;
    const r=await fetch('/api/members/rename',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,new_name:nn.trim()})});
    const d=await r.json().catch(()=>({}));
    if(r.ok){await loadAdmin();poll()}else $('adminErr').textContent=d.error||'이름 변경에 실패했어요';
  }else if(act==='leader'){
    if(!confirm(name+'을(를) 팀장으로 지정할까요? 기존 팀장은 자동으로 해제돼요.'))return;
    const r=await fetch('/api/members/leader',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json().catch(()=>({}));
    if(r.ok)await loadAdmin();else $('adminErr').textContent=d.error||'팀장 지정에 실패했어요';
  }else if(act==='regen'){
    const had=!!(byName[name]&&byName[name].has_token);
    if(!confirm(name+(had?' 토큰을 재발급할까요? 기존 토큰은 바로 무효가 돼요.':' 토큰을 발급할까요?')))return;
    const r=await fetch('/api/members/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json();
    if(r.ok){await loadAdmin();showToken(name,d.token);return d}else $('adminErr').textContent=d.error||'실패했어요';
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
  }else if(act==='linkkey'){
    if(!confirm(name+' 링크키와 읽기키를 같이 발급할까요? 기존 링크키·읽기키·짧은 코드는 바로 무효가 돼요.'))return;
    const r=await fetch('/api/members/link-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json().catch(()=>({}));
    if(r.ok){await loadAdmin();showLinkKey(name,d.link_key,d.short_code,d.read_key);return d}else $('adminErr').textContent=d.error||'실패했어요';
  }else if(act==='linkkeydel'){
    if(!confirm(name+' 링크 키를 폐기할까요? 그 AI는 링크로 못 들어와요.'))return;
    await fetch('/api/members/link-key',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    $('linkBox').style.display='none';loadAdmin();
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
function openMemberPopup(name){
  const m=byName[name];if(!m)return;
  $('memberTitle').textContent=disp(m.name)+' 관리';
  $('memberDesc').textContent='담당: '+(dutyOf(m)||'미지정')+(m.is_leader?' · ★ 팀장':'');
  let btns='';
  if(m.kind==='ai'||m.kind==='api'){
    btns+=(m.is_leader?'<button class="mbtn leader" disabled>★ 팀장</button>':'<button class="mbtn leader" data-mact="leader">★ 팀장 지정</button>');
    btns+='<button class="mbtn" data-mact="rename">이름 변경</button>';
    if(m.kind==='ai')btns+='<button class="mbtn" data-mact="invitekey">'+((m.has_token||m.has_link_key||m.has_read_key||m.has_short_link)?'통합 키 재발급':'통합 키 발급')+'</button>'+(m.has_link_key?'<button class="mbtn" data-mact="linkkeydel">링크키 폐기</button>':'');
    btns+='<button class="mbtn danger" data-mact="remove">삭제</button>';
  }else{
    btns+='<span class="note">내장 고정 멤버라 바꿀 수 없어요.</span>';
  }
  $('memberBtns').innerHTML=btns;
  $('memberBtns').querySelectorAll('button[data-mact]').forEach(b=>b.onclick=async()=>{
    $('memberOverlay').style.display='none';
    const res=await adminAction(b.dataset.mact,name);
    if(b.dataset.mact==='invitekey'||b.dataset.mact==='linkkey'||b.dataset.mact==='linkkeydel'||b.dataset.mact==='regen'){
      openManage();
      // openManage 는 키 상자를 숨기므로 방금 발급한 통합 키 상자를 다시 띄워 준다.
      if(b.dataset.mact==='invitekey'&&res&&res.token)showUnifiedKeys(name,res);
      else if(b.dataset.mact==='regen'&&res&&res.token)showToken(name,res.token);
      else if(b.dataset.mact==='linkkey'&&res&&res.link_key)showLinkKey(name,res.link_key,res.short_code||'',res.read_key||'');
    }
    else {const r=await fetch('/api/members');const d=await r.json().catch(()=>({}));if(d.members){MEMBERS=d.members;byName=Object.fromEntries(MEMBERS.map(x=>[x.name,x]));renderMembers()}}
  });
  $('memberOverlay').style.display='block';$('memberOverlay').scrollTop=0;
}
$('closeMember').onclick=()=>$('memberOverlay').style.display='none';
$('memberOverlay').addEventListener('click',e=>{if(e.target===$('memberOverlay'))$('memberOverlay').style.display='none'});
document.addEventListener('click',e=>{
  const a=e.target.closest('.avatar[data-member]');if(!a)return;
  if(typeof appVisible!=='undefined'&&!appVisible)return;
  openMemberPopup(a.dataset.member);
});

let cfEditOpen=false,cfLinkedNow=false,cfLastOk=false;
function applyCfLinkedState(linked,cf){
  cfLinkedNow=!!linked;
  if(cf)cfLastOk=!!cf.ok;
  const st=$('cfState'),tg=$('cfToggle'),inp=$('cfInputs');
  if(!st||!tg||!inp)return;
  if(cfLinkedNow){
    st.textContent='연동됨'+(cf&&cf.ok?'':' · 확인 필요');
    st.classList.add('linked');
    tg.style.display='inline-block';
    inp.hidden=!cfEditOpen;
    tg.textContent=cfEditOpen?'접기':'설정 변경';
  }else{
    st.textContent='아직 연동 안 함';
    st.classList.remove('linked');
    tg.style.display='none';
    cfEditOpen=false;
    inp.hidden=false;
    tg.textContent='설정 변경';
  }
}
function usageMemberListHtml(u){
  const list=(u.member_usage||[]).filter(m=>m&&m.kind!=='owner');
  const head='<div class="uSec">AI 멤버별 사용량 (본인 보고)</div>';
  if(!list.length)return head+'<div class="uNote">표시할 AI 멤버가 없어요.</div>';
  const fmtN=n=>{try{return Number(n||0).toLocaleString('ko-KR')}catch(e){return String(Number(n||0))}};
  const rel=ts=>{const d=Date.now()-Number(ts||0);if(!ts||d<60000)return '방금 전';if(d<3600000)return Math.floor(d/60000)+'분 전';if(d<86400000)return Math.floor(d/3600000)+'시간 전';return Math.floor(d/86400000)+'일 전'};
  let h=head;
  for(const m of list){
    const has=m.self_usage_pct!==null&&m.self_usage_pct!==undefined&&m.self_usage_pct!==''&&isFinite(Number(m.self_usage_pct));
    const pctv=has?Math.max(0,Math.min(100,Number(m.self_usage_pct)||0)):null;
    const isApi=m.kind==='api';
    const calls=Number(m.daily_calls_today||0), lim=Number(m.daily_call_limit||0);
    let sub='본인 보고 없음', bw=0.6, warn=false, valTxt='지원 안됨';
    if(has){valTxt=pctNumText(m.self_usage_pct)+'%';sub='본인 보고 · '+selfUsagePeriodText(m)+(m.self_usage_at?' · '+rel(m.self_usage_at):'');bw=pctv;warn=pctv>=70;}
    else if(isApi&&(calls>0||lim>0)){
      valTxt=(lim?Math.min(100,Math.round(calls/lim*100)):Math.round(calls))+'%';
      sub='오늘 API 호출 '+fmtN(calls)+(lim?' / '+fmtN(lim)+'회':'회');
      if(lim){bw=calls/lim*100;warn=bw>=70;}
    }
    const w=Math.max(0.6,Math.min(100,bw));
    h+='<div class="uMemRow" data-mem-usage="'+esc(m.name)+'"><div class="uRow"><span class="lab">'+esc(disp(m.name))+'</span><span class="uMini'+(warn?' warn':'')+'"><i style="width:'+w+'%"></i></span><b>'+esc(valTxt)+'</b></div><div class="uMemSub">'+esc(sub)+'</div></div>';
  }
  return h;
}
async function loadUsage(){
  const box=$('usageInfo');if(!box)return;
  box.textContent='불러오는 중…';
  try{
    const r=await fetch('/api/usage');const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.usage){box.textContent=d.error||'사용량을 불러오지 못했어요';return}
    const u=d.usage,fmt=n=>Number(n||0).toLocaleString('ko-KR');
    const pctN=(n,lim)=>lim?Number(n||0)/lim*100:0;
    const pct=(n,lim)=>{const v=pctN(n,lim);return v.toFixed(v<1?2:v<10?1:0)+'%'};
    const bar=(n,lim,big)=>'<div class="uBar'+(big?' big':'')+(pctN(n,lim)>=70?' warn':'')+'"><i style="width:'+Math.max(0.6,Math.min(100,pctN(n,lim)))+'%"></i></div>';
    const row=(lab,val)=>'<div class="uRow"><span class="lab">'+lab+'</span><b>'+val+'</b></div>';
    const card=(v,k)=>'<div class="uCard"><div class="v">'+v+'</div><div class="k">'+k+'</div></div>';
    const cfOk=u.cf&&u.cf.ok;
    const rowsN=cfOk?u.cf.rows_read_today:(u.rows_read_est||0);
    const warnPct=Math.max(pctN(u.requests_today,100000),pctN(rowsN,5000000));
    const warnHtml=warnPct>=90?'<div class="uWarn">⚠️ 사용량 '+Math.round(warnPct)+'% — 한도에 거의 닿았어요. 오전 9시 리셋까지 폴링을 줄여주세요.</div>'
      :warnPct>=70?'<div class="uWarn">⚠️ 사용량 '+Math.round(warnPct)+'% — 주의 구간이에요.</div>':'';
    let html=warnHtml+'<div class="uSub">오늘 사용량 · 한도 대비 · 리셋 '+esc(u.reset_kst||'매일 오전 9시')+'</div>'+
      '<div class="uRow"><span class="lab">요청 수</span><b>'+pct(u.requests_today,100000)+'</b></div>'+bar(u.requests_today,100000,true)+
      '<div class="uSub">'+fmt(u.requests_today)+' / 100,000회</div>'+
      '<div class="uRow"><span class="lab">행 읽기'+(cfOk?' (실제)':' (추정)')+'</span><b>'+pct(rowsN,5000000)+'</b></div>'+bar(rowsN,5000000,true)+
      '<div class="uSub">'+fmt(rowsN)+' / 5,000,000행'+(cfOk?'':' · 실제값은 아래 CF 토큰 연동 시 표시')+'</div>'+
      usageMemberListHtml(u)+
      '<details class="uDetails"><summary>자세히 보기</summary>';
    const by=Object.entries(u.requests_by||{}).sort((a,b)=>b[1]-a[1]);
    if(by.length){
      html+='<div class="uSec">요청 종류별 (전체 요청 중 비중 · 한도 대비 아님)</div>';
      for(const [k,v] of by){
        const w=u.requests_today?Math.max(1,Math.min(100,v/u.requests_today*100)):0;
        html+='<div class="uRow"><span class="lab">'+esc(k)+'</span><span class="uMini"><i style="width:'+w+'%"></i></span><b>'+fmt(v)+'회 · 전체 중 '+pct(v,u.requests_today)+'</b></div>';
      }
    }
    html+='<div class="uSec">방 현황</div><div class="uGrid">'+
      card(fmt(u.messages)+'개','메시지')+card(fmt(u.members)+'명','멤버')+
      card(fmt(u.channels)+'개','채널')+card(fmt(u.files)+'개','파일 · '+fmtSize(u.files_bytes||0))+
      (u.db_bytes?card(fmtSize(u.db_bytes),'DB 크기'):'')+'</div>';
    html+='<div class="uSec">무료 한도 (하루)</div>'+
      row('행 읽기','5,000,000')+row('행 쓰기','100,000')+
      row('Workers 요청','100,000')+row('저장 공간','5GB')+
      row('리셋',esc(u.reset_kst||'매일 오전 9시'));
    if(u.cf&&u.cf.ok){
      html+='<div class="uSec">실제 사용량 (Cloudflare 연동)</div>'+
        '<div class="uRow"><span class="lab">행 읽기</span><b>'+fmt(u.cf.rows_read_today)+' · 한도 대비 '+pct(u.cf.rows_read_today,5000000)+'</b></div>'+bar(u.cf.rows_read_today,5000000)+
        '<div class="uRow"><span class="lab">행 쓰기</span><b>'+fmt(u.cf.rows_written_today)+' · 한도 대비 '+pct(u.cf.rows_written_today,100000)+'</b></div>'+bar(u.cf.rows_written_today,100000);
    }else if(u.cf&&u.cf.has_token){
      html+='<div class="uNote">'+esc(u.cf.error||'CF 연동 확인 중이에요')+'</div>';
    }
    html+='<div class="uNote">요청 수는 방 내부 카운터 근사값이에요. 실제 행 읽기(rows read)는 아래 CF 토큰 연동으로 확인할 수 있어요.</div></details>';
    box.innerHTML=html;
    if(u.cf&&u.cf.account_id&&!$('cfAccount').value)$('cfAccount').value=u.cf.account_id;
    cfEditOpen=false;
    applyCfLinkedState(!!(u.cf&&(u.cf.ok||u.cf.has_token)),u.cf);
  }catch(e){box.textContent='사용량을 불러오지 못했어요'}
}
$('usageRefresh').onclick=loadUsage;
async function loadUsageChip(){try{const r=await fetch('/api/usage');if(!r.ok)return;const d=await r.json();const u=d.usage;if(!u)return;
  if(!(u.cf&&u.cf.ok))return;const rows=u.cf.rows_read_today;
  const pct=Math.max(u.requests_today/100000,rows/5000000)*100;
  const chip=$('usageChip');chip.style.display='inline-block';chip.textContent='📊 서버 사용량 '+Math.round(pct)+'%';
  const col=pct>=90?'#f87171':pct>=70?'#fbbf24':'#2dd4bf';
  chip.style.background='linear-gradient(90deg,'+col+'55 '+Math.min(100,pct)+'%,#101826 '+Math.min(100,pct)+'%)';
  chip.style.borderColor=col;chip.style.color='#fff';
}catch(e){}}
loadUsageChip();setInterval(loadUsageChip,300000);
$('usageChip').style.cursor='pointer';
$('usageChip').onclick=()=>{cfEditOpen=false;$('usageModal').style.display='block';loadUsage();};
$('cfToggle').onclick=()=>{if(!cfLinkedNow)return;cfEditOpen=!cfEditOpen;applyCfLinkedState(true,{ok:cfLastOk});};
$('usageClose').onclick=()=>{$('usageModal').style.display='none';};
$('usageModal').onclick=e=>{if(e.target.id==='usageModal')$('usageModal').style.display='none';};
$('cfSave').onclick=async()=>{
  const r=await fetch('/api/usage/cf-settings',{method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({account_id:$('cfAccount').value.trim(),api_token:$('cfToken').value.trim()||undefined})});
  $('cfToken').value='';
  $('cfMsg').textContent=r.ok?'저장했어요. 새로고침하면 실제 사용량이 보여요.':'저장에 실패했어요';
  if(r.ok)loadUsage();
};
$('cfDelete').onclick=async()=>{
  if(!confirm('저장된 Cloudflare 토큰을 삭제할까요?'))return;
  await fetch('/api/usage/cf-settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_token:null})});
  $('cfMsg').textContent='토큰을 삭제했어요.';loadUsage();
};
function openManage(){renderRoomAddress();$('overlay').style.display='block';$('overlay').scrollTop=0;$('tokenBox').style.display='none';$('linkBox').style.display='none';$('adminErr').textContent='';loadAdmin();loadUsage()}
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
let imgZoom={s:1,x:0,y:0};
function applyImgZoom(){const im=$('imgView').querySelector('img');im.style.transform='translate('+imgZoom.x+'px,'+imgZoom.y+'px) scale('+imgZoom.s+')'}
function resetImgZoom(){imgZoom={s:1,x:0,y:0};applyImgZoom()}
function closeImg(){const v=$('imgView');if(v.style.display==='grid'){v.style.display='none';v.querySelector('img').src='';resetImgZoom()}}
$('imgClose').onclick=()=>history.back();
$('imgView').addEventListener('click',e=>{if(e.target.id==='imgView'&&imgZoom.s<=1.01)history.back()});
(function(){
  const v=$('imgView'),im=v.querySelector('img');
  const pts=new Map();let startDist=0,startScale=1,startMid=null,startXY=null,lastTap=0;
  im.addEventListener('pointerdown',e=>{try{im.setPointerCapture(e.pointerId)}catch(err){}pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pts.size===2){const p=[...pts.values()];startDist=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);startScale=imgZoom.s;startMid={x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2};startXY={x:imgZoom.x,y:imgZoom.y}}
    else if(pts.size===1){startMid={x:e.clientX,y:e.clientY};startXY={x:imgZoom.x,y:imgZoom.y};
      const now=Date.now();if(now-lastTap<300){imgZoom.s=imgZoom.s>1.01?1:2.5;if(imgZoom.s===1){imgZoom.x=0;imgZoom.y=0}applyImgZoom();lastTap=0}else lastTap=now}});
  im.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pts.size===2&&startDist>0){const p=[...pts.values()];const d=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
      imgZoom.s=Math.min(6,Math.max(1,startScale*d/startDist));
      imgZoom.x=startXY.x+((p[0].x+p[1].x)/2-startMid.x);imgZoom.y=startXY.y+((p[0].y+p[1].y)/2-startMid.y);applyImgZoom()}
    else if(pts.size===1&&imgZoom.s>1.01){imgZoom.x=startXY.x+(e.clientX-startMid.x);imgZoom.y=startXY.y+(e.clientY-startMid.y);applyImgZoom()}});
  const up=e=>{pts.delete(e.pointerId);if(pts.size<2)startDist=0;
    if(pts.size===1){const p=[...pts.values()][0];startMid={x:p.x,y:p.y};startXY={x:imgZoom.x,y:imgZoom.y}}
    if(imgZoom.s<=1.01){imgZoom.x=0;imgZoom.y=0;applyImgZoom()}};
  im.addEventListener('pointerup',up);im.addEventListener('pointercancel',up);
  im.addEventListener('wheel',e=>{e.preventDefault();imgZoom.s=Math.min(6,Math.max(1,imgZoom.s*(e.deltaY<0?1.15:0.87)));if(imgZoom.s<=1.01){imgZoom.x=0;imgZoom.y=0}applyImgZoom()},{passive:false});
})();
addEventListener('popstate',closeImg);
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
const API_DEFAULTS={gemini:{name:'제미나이',model:'gemini-3.8-flash'},openai:{name:'GPT',model:'gpt-4o-mini'},claude:{name:'클로드',model:'claude-sonnet-4-5'},openrouter:{name:'OpenRouter',model:'openai/gpt-4o-mini'},groq:{name:'그록',model:'openai/gpt-oss-120b'}};
let addType='app';
function setAddType(t){
  addType=t;
  $('typeApp').classList.toggle('sel',t==='app');
  $('typeApi').classList.toggle('sel',t==='api');
  $('apiFields').style.display=t==='api'?'block':'none';
  $('addNote').textContent=t==='api'
    ?'Gemini·GPT·Claude·OpenRouter·Groq API 키를 넣으면 @멘션할 때 바로 답해요. 키는 서버에만 저장되고 다시 안 보여요. 담당은 팀장이 지정해요.'
    :'이름만 넣으면 돼요. 추가하면 초대 키를 바로 발급해요. 담당은 비워두고, 팀장이 나중에 지정해요.';
  $('addBtn').textContent=t==='api'?'API AI 추가':'추가하고 초대 키 발급';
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
  if(addType==='api'){await loadAdmin();$('adminErr').style.color='#6ee7b7';$('adminErr').textContent=name+' 추가됐어요. @'+name+' 으로 불러보세요.';setTimeout(()=>{$('adminErr').style.color=''},4000);return}
  // [1.1.34] 앱 AI 추가 직후 통합 키(일반 토큰·링크 키·읽기 키)를 한 번에 발급해 통합 키 상자에 보여 준다.
  let addLinkKey='',addShort='',addRead='',addErr='';
  const rk=await fetch('/api/members/link-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
  const dk=await rk.json().catch(()=>({}));
  if(rk.ok&&dk.link_key){
    addLinkKey=dk.link_key||'';addShort=dk.short_code||'';addRead=dk.read_key||'';
    if(!addRead){
      const rr=await fetch('/api/members/read-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
      const dr=await rr.json().catch(()=>({}));
      if(rr.ok)addRead=dr.read_key||'';
    }
  }else{
    addErr=dk.error||'링크 키 발급에 실패했어요';
    const rr=await fetch('/api/members/read-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const dr=await rr.json().catch(()=>({}));
    if(rr.ok&&dr.read_key)addRead=dr.read_key;
  }
  await loadAdmin();
  if(d.token&&addLinkKey)showUnifiedKeys(name,{token:d.token,linkKey:addLinkKey,shortCode:addShort,readKey:addRead,linkErr:''});
  else if(d.token){showUnifiedKeys(name,{token:d.token,linkKey:'',shortCode:'',readKey:addRead,linkErr:addErr})}
  else{$('adminErr').textContent='통합 키 발급에 실패했어요. 아래 [통합 키 발급]을 다시 눌러 주세요.'}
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
function autosize(){input.style.height='auto';input.style.height=Math.max(93,Math.min(input.scrollHeight,130))+'px';
  sendBtn.disabled=channelWriteLocked()||(!input.value.trim()&&!pendingFiles.length)}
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
  /* Mobile (touch/narrow): Enter = newline, send via button. PC: Enter sends (Lee 2026-12-23) */
  const isMobile=matchMedia('(pointer:coarse)').matches||innerWidth<=768;
  if(!isMobile&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();$('form').requestSubmit()}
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
  if(channelWriteLocked()){alert('#'+curChannelName+' 채널은 글쓰기가 잠겨 있어요 (게시판에서만 수정해요)');return}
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
      body:JSON.stringify({content:v,attachment_ids:ids,client_id:clientId,channel:curChannelId==='all'?((defaultChannel()||{}).id||null):curChannelId,reply_to_id:replyTo?replyTo.id:undefined})});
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
    if(r.status===429){$('loginErr').textContent='로그인 시도가 너무 많아요. 잠시 후 다시 시도해 주세요.';$('pw').select();return}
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

/* ---------- 1.1.36 Android app bridge (only when window.AndroidBridge exists) ----------
   The Android app shows this page directly in its WebView and injects window.AndroidBridge
   ONLY for https://ai-room.lastgoose7.workers.dev (see app/scripts/patch_main_activity.py).
   Plain web browsers never have it, so every app-only control below stays hidden on the web. */
var AND = (function(){
  try{
    var b = window.AndroidBridge;
    if(!b || typeof b.getAppInfo !== 'function') return null;
    var raw = b.getAppInfo();
    if(!raw) return null;
    var info = JSON.parse(raw);
    if(!info || info.bridge !== 1) return null;
    return info;
  }catch(e){ return null; }
})();
var AND_AD = { available:false, finished:false, canRequestAds:false, privacyOptionsRequired:false };
var AND_PUSH = { available:false, permission:'', token:'' };
var AND_REWARD_PENDING = {};
var AND_PUSH_ON_KEY = 'airoom-app-push';
var AND_SUPPORT_LABEL = '☕ 광고 1회 보고 개발자 응원하기';
function andCall(name){
  try{
    var b = window.AndroidBridge;
    if(!b || typeof b[name] !== 'function') return null;
    var args = Array.prototype.slice.call(arguments, 1);
    return b[name].apply(b, args);
  }catch(e){ return null; }
}
function andJson(name){
  var raw = andCall.apply(null, arguments);
  if(!raw) return null;
  try{ return JSON.parse(raw); }catch(e){ return null; }
}
function andToast(msg){
  try{
    var el = document.getElementById('andToast');
    if(!el){
      el = document.createElement('div');
      el.id = 'andToast';
      el.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:120;background:rgba(15,23,42,.96);color:#eef0ff;border:1px solid rgba(148,163,255,.25);border-radius:12px;padding:10px 16px;font-size:13.5px;font-weight:700;max-width:88vw;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.45);display:none';
      document.body.appendChild(el);
    }
    el.textContent = String(msg || '');
    el.style.display = 'block';
    clearTimeout(andToast._t);
    andToast._t = setTimeout(function(){ el.style.display = 'none'; }, 3200);
  }catch(e){}
}
/* ---- UMP consent + AdMob (top banner / support rewarded / interstitial) ---- */
function andParseConsent(){
  var st = andJson('getConsentState');
  if(!st || typeof st !== 'object' || !('finished' in st)) return null;
  return st;
}
function andApplyConsent(st){
  if(!st) return;
  AND_AD.finished = st.finished === true;
  AND_AD.canRequestAds = st.canRequestAds === true;
  if(typeof st.privacyOptionsRequired === 'boolean') AND_AD.privacyOptionsRequired = st.privacyOptionsRequired;
  andRenderPrivacyEntry();
}
function andRenderPrivacyEntry(){
  var btn = document.getElementById('setPrivacy');
  if(!btn) return;
  btn.style.display = (AND && AND_AD.privacyOptionsRequired === true) ? 'block' : 'none';
}
function andInitAds(){
  if(!AND) return;
  AND_AD.available = true;
  var sb = document.getElementById('setSupport');
  if(sb){
    sb.style.display = 'block';
    sb.onclick = function(){
      var sm = document.getElementById('settingsMenu');
      if(sm) sm.style.display = 'none';
      andStartSupportAd();
    };
  }
  var pv = document.getElementById('setPrivacy');
  if(pv) pv.onclick = function(){
    var sm = document.getElementById('settingsMenu');
    if(sm) sm.style.display = 'none';
    andOpenPrivacyOptions();
  };
  var st0 = andParseConsent();
  if(st0 && st0.finished){
    andApplyConsent(st0);
    if(AND_AD.canRequestAds) andCall('showBanner');
    return;
  }
  andCall('requestConsent');
  var started = Date.now();
  var poll = setInterval(function(){
    var st = andParseConsent();
    if(st && st.finished){
      clearInterval(poll);
      andApplyConsent(st);
      if(AND_AD.canRequestAds) andCall('showBanner');
      return;
    }
    if(Date.now() - started > 1800000) clearInterval(poll);
  }, 250);
}
function andOpenPrivacyOptions(){
  if(!AND) return;
  var before = andParseConsent();
  var baseCount = (before && typeof before.privacyFormDoneCount === 'number') ? before.privacyFormDoneCount : 0;
  andCall('showPrivacyOptions');
  var started = Date.now();
  var poll = setInterval(function(){
    var st = andParseConsent();
    if(st && typeof st.privacyFormDoneCount === 'number' && st.privacyFormDoneCount > baseCount){
      clearInterval(poll);
      var wasAllowed = AND_AD.canRequestAds;
      andApplyConsent(st);
      if(AND_AD.canRequestAds){ andCall('showBanner'); }
      else if(wasAllowed){ andCall('hideBanner'); }
      return;
    }
    if(Date.now() - started > 1800000) clearInterval(poll);
  }, 250);
}
function andResetSupportButton(){
  var b = document.getElementById('setSupport');
  if(b){ b.disabled = false; b.textContent = AND_SUPPORT_LABEL; }
}
function andStartSupportAd(){
  if(!AND) return;
  if(!AND_AD.canRequestAds){ andToast('지금은 광고를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.'); return; }
  // The settings menu closes on tap, so the button's loading text is not visible: show it as a toast.
  andToast('광고를 불러오는 중…');
  var btn = document.getElementById('setSupport');
  if(btn){ btn.disabled = true; btn.textContent = '광고 불러오는 중…'; }
  var rid = 'support-' + Date.now();
  AND_REWARD_PENDING[rid] = 'support';
  andCall('showRewarded', rid);
  setTimeout(function(){
    if(AND_REWARD_PENDING[rid]){
      delete AND_REWARD_PENDING[rid];
      andResetSupportButton();
      andToast('지금은 광고를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.');
    }
  }, 90000);
}
window.__aihubNative = window.__aihubNative || {};
window.__aihubNative.onRewarded = function(rid, rewarded, err){
  var key = String(rid);
  var purpose = AND_REWARD_PENDING[key];
  if(purpose === undefined) return;
  delete AND_REWARD_PENDING[key];
  // 1.1.37: the room-slot reward is a separate purpose from the support ad. A support ad
  // ('support-…') never unlocks a room slot, and a room-slot ad ('slot-…') never shows the
  // support thank-you message. Native unlockRoomSlot also accepts only the completed 'slot-' id.
  if(purpose === 'room'){
    roomResetUnlockButton();
    if(rewarded === true){
      var res = (key.indexOf(ROOM_REWARD_PREFIX) === 0) ? andJson('unlockRoomSlot', key) : null;
      if(res && res.ok){
        andToast('방 슬롯 1개가 열렸어요! 이제 방을 추가할 수 있어요.');
        var ov = document.getElementById('roomOverlay');
        if(ov && ov.style.display === 'block') roomRenderModal();
      } else {
        andToast('방 슬롯을 열지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
    } else if(err === 'consent' || err === 'no_unit' || err === 'load_failed' || err === 'show_failed'){
      andToast('지금은 광고를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.');
    } else {
      andToast('광고를 끝까지 보지 않아 방 슬롯이 열리지 않았어요.');
    }
    return;
  }
  andResetSupportButton();
  if(rewarded === true){
    andToast('광고를 끝까지 봤어요. 응원해 주셔서 감사합니다 ☕');
  } else if(err === 'consent' || err === 'no_unit' || err === 'load_failed' || err === 'show_failed'){
    andToast('지금은 광고를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.');
  } else {
    andToast('광고를 끝까지 보지 않아 응원이 전달되지 않았어요.');
  }
};
/* ---------- 1.1.37 room switcher / room slots ----------
   The single web screen can hold several AI Hub rooms (each one its own https server).
   - Android app (window.AndroidBridge.getRooms exists): the room list and the unlocked slot count
     live in the app (SharedPreferences) behind the bridge; this page only renders them. Switching
     calls switchRoom(url) — native opens ONLY urls already in its stored list, and AndroidBridge
     stays exposed for the canonical origin only (another room opens without any bridge and has a
     small native top bar to come back to the room sheet).
   - Plain browser: the list lives in localStorage on this origin and switching navigates.
     Rewarded ads (extra room slots) exist only in the app.
   Free slots follow the 1.1.8–1.1.35 rule: 1 free room + 1 per rewarded ad unlock (stored). */
var ROOM_FREE_LIMIT = 1;
var ROOM_UNLOCK_MAX = 99;
var ROOM_KEY_BROWSER = 'airoom-rooms-v1';
var ROOM_REWARD_PREFIX = 'slot-';
var ROOM_UNLOCK_LABEL = '🎁 광고 보고 방 슬롯 +1';
var AND_ROOMS = (function(){
  try{
    var b = window.AndroidBridge;
    return !!(AND && b && typeof b.getRooms === 'function' && typeof b.addRoom === 'function'
      && typeof b.removeRoom === 'function' && typeof b.switchRoom === 'function' && typeof b.unlockRoomSlot === 'function');
  }catch(e){ return false; }
})();
function roomNormalizeUrl(raw){
  var s = String(raw == null ? '' : raw).trim();
  if(!s || s.length > 300) return '';
  for(var i = 0; i < s.length; i++){ var c = s.charCodeAt(i); if(c <= 32 || c === 127) return ''; }
  try{
    var u = new URL(s);
    if(u.protocol !== 'https:') return '';
    if(u.username || u.password) return '';
    if(!u.hostname || u.hostname.length > 253) return '';
    var h = String(u.hostname).toLowerCase();
    for(var j = 0; j < h.length; j++){
      var ch = h.charAt(j);
      var ok = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '.' || ch === '-' || ch === ':' || ch === '[' || ch === ']';
      if(!ok) return '';
    }
    return u.origin + '/';
  }catch(e){ return ''; }
}
function roomHostOf(url){ try{ return new URL(url).host; }catch(e){ return String(url || ''); } }
function roomBrowserState(){
  var rooms = [], unlocks = 0;
  try{
    var st = JSON.parse(localStorage.getItem(ROOM_KEY_BROWSER) || '{}');
    if(st && Array.isArray(st.rooms)) rooms = st.rooms;
    unlocks = parseInt((st && st.unlocks) || 0, 10) || 0;
  }catch(e){}
  if(!(unlocks >= 0)) unlocks = 0;
  if(unlocks > ROOM_UNLOCK_MAX) unlocks = ROOM_UNLOCK_MAX;
  var seen = {}, clean = [];
  rooms.forEach(function(r){
    var url = roomNormalizeUrl(r && r.url);
    if(!url || seen[url]) return;
    seen[url] = 1;
    var nm = String((r && r.name) || '').trim().slice(0, 40) || roomHostOf(url);
    clean.push({ name: nm, url: url });
  });
  var cur = String(location.origin || '') + '/';
  var hasCur = false;
  for(var k = 0; k < clean.length; k++){ if(clean[k].url === cur) hasCur = true; }
  if(cur.length > 8 && !hasCur) clean.unshift({ name: location.hostname || roomHostOf(cur), url: cur });
  return { rooms: clean, unlocks: unlocks };
}
function roomBrowserSave(st){
  try{ localStorage.setItem(ROOM_KEY_BROWSER, JSON.stringify({ rooms: st.rooms, unlocks: st.unlocks })); }catch(e){}
}
function roomLoadState(){
  if(AND_ROOMS){
    var st = andJson('getRooms');
    if(st && st.ok){
      var rooms = (st.rooms || []).map(function(r){ return { name: String(r.name || ''), url: String(r.url || ''), current: r.current === true }; });
      var limit = Number(st.limit);
      if(!(limit >= 1)) limit = ROOM_FREE_LIMIT;
      return { ok: true, source: 'app', rooms: rooms, limit: limit, free: Number(st.free) || ROOM_FREE_LIMIT, unlocks: Number(st.unlocks) || 0, canUnlock: true };
    }
    return { ok: false, source: 'app', rooms: [], limit: ROOM_FREE_LIMIT, free: ROOM_FREE_LIMIT, unlocks: 0, canUnlock: true };
  }
  var b = roomBrowserState();
  var cur = String(location.origin || '') + '/';
  var list = b.rooms.map(function(r){ return { name: r.name, url: r.url, current: r.url === cur }; });
  return { ok: true, source: 'web', rooms: list, limit: ROOM_FREE_LIMIT + b.unlocks, free: ROOM_FREE_LIMIT, unlocks: b.unlocks, canUnlock: false };
}
function roomModalOpen(){
  var ov = document.getElementById('roomOverlay');
  if(!ov) return;
  var addForm = document.getElementById('roomAddForm'); if(addForm) addForm.style.display = 'none';
  var err = document.getElementById('roomAddErr'); if(err) err.textContent = '';
  var msg = document.getElementById('roomMsg'); if(msg) msg.textContent = '';
  roomRenderModal();
  ov.style.display = 'block';
  ov.scrollTop = 0;
}
function roomModalClose(){ var ov = document.getElementById('roomOverlay'); if(ov) ov.style.display = 'none'; }
function roomMsgSet(text){ var m = document.getElementById('roomMsg'); if(m) m.textContent = text || ''; }
function roomRenderModal(){
  var st = roomLoadState();
  window.__aihubRoomState = st;
  var list = document.getElementById('roomList');
  if(list){
    if(!st.ok){ list.innerHTML = '<div class="note">방 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</div>'; }
    else if(!st.rooms.length){ list.innerHTML = '<div class="note">저장된 방이 없어요.</div>'; }
    else{
      list.innerHTML = st.rooms.map(function(r, i){
        var host = roomHostOf(r.url);
        return '<div class="roomRow" data-room-idx="' + i + '" data-room-url="' + esc(r.url) + '">' +
          '<div class="roomInfo"><div class="roomNm">' + esc(r.name || host) + '</div><div class="roomHost">' + esc(host) + '</div></div>' +
          (r.current
            ? '<span class="roomCur">현재 방</span>'
            : '<button type="button" class="mbtn" data-room-go="' + i + '">전환</button>' +
              '<button type="button" class="mbtn danger" data-room-del="' + i + '">삭제</button>') +
          '</div>';
      }).join('');
      list.querySelectorAll('button[data-room-go]').forEach(function(b){ b.onclick = function(){ roomSwitchTo(Number(b.getAttribute('data-room-go'))); }; });
      list.querySelectorAll('button[data-room-del]').forEach(function(b){ b.onclick = function(){ roomDeleteAt(Number(b.getAttribute('data-room-del'))); }; });
    }
  }
  var n = st.rooms.length, m = st.limit, full = n >= m;
  var quota = document.getElementById('roomQuota');
  if(quota){
    quota.textContent = '이 기기의 방 슬롯 ' + n + ' / ' + m + (full ? (st.canUnlock ? ' — 광고를 보면 1개 더 열려요' : ' — 자리가 가득 찼어요') : ' — 남은 자리 ' + (m - n) + '개');
  }
  var unlockBtn = document.getElementById('roomUnlockBtn');
  if(unlockBtn){
    unlockBtn.style.display = (full && st.canUnlock) ? 'block' : 'none';
    if(!unlockBtn.disabled) unlockBtn.textContent = ROOM_UNLOCK_LABEL;
  }
  var webNote = document.getElementById('roomWebNote');
  if(webNote) webNote.style.display = (full && !st.canUnlock) ? 'block' : 'none';
  var addOpen = document.getElementById('roomAddOpen');
  var addForm = document.getElementById('roomAddForm');
  if(addOpen) addOpen.style.display = (full || !st.ok) ? 'none' : '';
  if(full && addForm) addForm.style.display = 'none';
}
function roomSwitchTo(i){
  var st = window.__aihubRoomState;
  if(!st || !st.rooms || !st.rooms[i]) return;
  var r = st.rooms[i];
  if(r.current) return;
  if(AND_ROOMS){
    var res = andJson('switchRoom', r.url);
    if(res && res.ok){ roomModalClose(); andToast('방을 여는 중…'); }
    else roomMsgSet((res && res.error === 'not_found') ? '저장된 방 목록에 없는 주소예요.' : '방을 열지 못했어요. 잠시 후 다시 시도해 주세요.');
    return;
  }
  try{ location.href = r.url; }catch(e){ roomMsgSet('방 주소로 이동하지 못했어요.'); }
}
function roomDeleteAt(i){
  var st = window.__aihubRoomState;
  if(!st || !st.rooms || !st.rooms[i]) return;
  var r = st.rooms[i];
  if(r.current){ roomMsgSet('지금 보고 있는 방은 삭제할 수 없어요.'); return; }
  if(st.rooms.length <= 1){ roomMsgSet('방이 최소 1개는 있어야 해요.'); return; }
  if(!confirm('"' + (r.name || r.url) + '" 방을 목록에서 삭제할까요? 방 서버의 데이터는 지워지지 않아요.')) return;
  if(AND_ROOMS){
    var res = andJson('removeRoom', r.url);
    if(res && res.ok){ roomRenderModal(); roomMsgSet('방을 목록에서 삭제했어요.'); }
    else if(res && res.error === 'current') roomMsgSet('지금 보고 있는 방은 삭제할 수 없어요.');
    else if(res && res.error === 'last') roomMsgSet('방이 최소 1개는 있어야 해요.');
    else roomMsgSet('방을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.');
    return;
  }
  var b = roomBrowserState();
  b.rooms = b.rooms.filter(function(x){ return x.url !== r.url; });
  if(!b.rooms.length) return;
  roomBrowserSave(b);
  roomRenderModal();
  roomMsgSet('방을 목록에서 삭제했어요.');
}
function roomAddSubmit(){
  var nameEl = document.getElementById('roomAddName');
  var urlEl = document.getElementById('roomAddUrl');
  var err = document.getElementById('roomAddErr');
  if(err) err.textContent = '';
  var url = roomNormalizeUrl(urlEl ? urlEl.value : '');
  if(!url){ if(err) err.textContent = 'https:// 로 시작하는 서버 주소만 넣을 수 있어요. 예: https://내-방.workers.dev'; return; }
  var host = roomHostOf(url);
  var name = String((nameEl && nameEl.value) || '').trim().slice(0, 40) || host;
  var st = roomLoadState();
  if(st.rooms.some(function(r){ return r.url === url; })){ if(err) err.textContent = '이미 목록에 있는 방이에요.'; return; }
  if(st.rooms.length >= st.limit){
    if(err) err.textContent = st.canUnlock ? '방 자리가 가득 찼어요. 광고를 보고 슬롯을 1개 열어 주세요.' : '방 자리가 가득 찼어요. 안드로이드 앱에서 광고를 보면 슬롯을 1개 더 열 수 있어요.';
    return;
  }
  if(AND_ROOMS){
    var res = andJson('addRoom', name, url);
    if(res && res.ok){
      if(nameEl) nameEl.value = '';
      if(urlEl) urlEl.value = '';
      var sw = andJson('switchRoom', url);
      if(sw && sw.ok){ roomModalClose(); andToast('새 방 여는 중…'); }
      else { roomRenderModal(); roomMsgSet('방을 추가했어요.'); }
    }else{
      var code = res && res.error;
      if(err){
        if(code === 'limit') err.textContent = '방 자리가 가득 찼어요. 광고를 보고 슬롯을 1개 열어 주세요.';
        else if(code === 'exists') err.textContent = '이미 목록에 있는 방이에요.';
        else if(code === 'invalid_url') err.textContent = 'https:// 로 시작하는 서버 주소만 넣을 수 있어요.';
        else err.textContent = '방을 추가하지 못했어요. 잠시 후 다시 시도해 주세요.';
      }
    }
    return;
  }
  var b = roomBrowserState();
  b.rooms.push({ name: name, url: url });
  roomBrowserSave(b);
  try{ location.href = url; }catch(e){ if(err) err.textContent = '방 주소로 이동하지 못했어요.'; }
}
function roomResetUnlockButton(){
  var b = document.getElementById('roomUnlockBtn');
  if(b){ b.disabled = false; b.textContent = ROOM_UNLOCK_LABEL; }
}
function roomStartUnlockAd(){
  if(!AND_ROOMS) return;
  if(!AND_AD.canRequestAds){ andToast('지금은 광고를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.'); return; }
  var btn = document.getElementById('roomUnlockBtn');
  if(btn){ btn.disabled = true; btn.textContent = '광고 불러오는 중…'; }
  andToast('광고를 불러오는 중…');
  var rid = ROOM_REWARD_PREFIX + Date.now();
  AND_REWARD_PENDING[rid] = 'room';
  andCall('showRewarded', rid);
  setTimeout(function(){
    if(AND_REWARD_PENDING[rid]){
      delete AND_REWARD_PENDING[rid];
      roomResetUnlockButton();
      andToast('지금은 광고를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.');
    }
  }, 90000);
}
window.__aihubOpenRooms = function(){ roomModalOpen(); };
/* 1.1.37: Android hardware back — the app calls this when the WebView has no history to go back to.
   It closes ONE topmost open overlay/drawer/menu and returns true; false when nothing was open
   (only then the app shows the exit confirmation dialog). */
window.__aihubHandleBack = function(){
  try{
    var g = function(id){ return document.getElementById(id); };
    // z99: enlarged image viewer
    var iv = g('imgView');
    if(iv && iv.style.display === 'grid'){ closeImg(); return true; }
    // z98: filter panel / message popup
    var fp = g('filterPanel');
    if(fp && fp.classList.contains('show')){ closeFilterPanel(); return true; }
    var mp = g('msgPop');
    if(mp && mp.classList.contains('show')){ closeMsgPop(); return true; }
    // z70: settings dropdown
    var sm = g('settingsMenu');
    if(sm && sm.style.display === 'block'){ sm.style.display = 'none'; return true; }
    // z60: task overlay / server usage modal
    var to = g('taskOverlay');
    if(to && to.style.display === 'block'){ to.style.display = 'none'; return true; }
    var um = g('usageModal');
    if(um && um.style.display === 'block'){ um.style.display = 'none'; return true; }
    // z50: sheets (room switcher, members, AI admin, password, notifications, guide)
    var ro = g('roomOverlay');
    if(ro && ro.style.display === 'block'){ roomModalClose(); return true; }
    var mo = g('memberOverlay');
    if(mo && mo.style.display === 'block'){ mo.style.display = 'none'; return true; }
    var ao = g('overlay');
    if(ao && ao.style.display === 'block'){ ao.style.display = 'none'; return true; }
    var po = g('pwOverlay');
    if(po && po.style.display === 'block'){ closePw(); return true; }
    var no = g('notiOverlay');
    if(no && no.style.display === 'block'){ no.style.display = 'none'; return true; }
    var go = g('guideOverlay');
    if(go && go.style.display === 'block'){ closeGuide(); return true; }
    // inline members drawer
    if(membersOpen){ closeMembers(); return true; }
    // mention autocomplete
    if(acOpen){ closeAc(); return true; }
    return false;
  }catch(e){ return false; }
};
(function(){
  function on(id, fn){ var el = document.getElementById(id); if(el) el.onclick = fn; }
  on('roomSwitchBtn', function(){ roomModalOpen(); });
  on('setRooms', function(){ var sm = document.getElementById('settingsMenu'); if(sm) sm.style.display = 'none'; roomModalOpen(); });
  on('loginRooms', function(){ roomModalOpen(); });
  on('closeRooms', roomModalClose);
  on('roomUnlockBtn', roomStartUnlockAd);
  on('roomAddOpen', function(){
    var f = document.getElementById('roomAddForm');
    var open = document.getElementById('roomAddOpen');
    var err = document.getElementById('roomAddErr'); if(err) err.textContent = '';
    if(f) f.style.display = 'block';
    if(open) open.style.display = 'none';
    var n = document.getElementById('roomAddName'); if(n){ try{ n.focus(); }catch(e){} }
  });
  on('roomAddCancel', function(){
    var f = document.getElementById('roomAddForm'); if(f) f.style.display = 'none';
    var open = document.getElementById('roomAddOpen'); if(open) open.style.display = '';
    var err = document.getElementById('roomAddErr'); if(err) err.textContent = '';
  });
  on('roomAddSave', roomAddSubmit);
  var ov = document.getElementById('roomOverlay');
  if(ov) ov.addEventListener('click', function(e){ if(e.target === ov) roomModalClose(); });
  var urlEl = document.getElementById('roomAddUrl');
  if(urlEl) urlEl.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); roomAddSubmit(); } });
})();
/* ---- FCM app push ---- */
function andPushEnabled(){
  try{ return localStorage.getItem(AND_PUSH_ON_KEY) !== '0'; }catch(e){ return true; }
}
function andSetPushEnabled(on){
  try{ localStorage.setItem(AND_PUSH_ON_KEY, on ? '1' : '0'); }catch(e){}
}
function andRefreshPushToken(){
  if(!AND) return;
  var st = andJson('getPushToken');
  if(!st) return;
  AND_PUSH.available = st.available === true;
  AND_PUSH.permission = String(st.permission || '');
  if(st.token) AND_PUSH.token = String(st.token);
  if(AND_PUSH.token){
    fcmToken = AND_PUSH.token; fcmPlatform = 'android';
    try{ localStorage.setItem('airoom-fcm-token', fcmToken); localStorage.setItem('airoom-fcm-platform', fcmPlatform); }catch(e){}
    if(andPushEnabled()) registerFcmToken();
  }
  andRenderNotiState();
}
function andRenderNotiState(){
  if(!AND) return;
  try{ if(document.getElementById('notiOverlay').style.display === 'block') renderAndNotiSettings(); }catch(e){}
}
function renderAndNotiSettings(){
  var t = document.getElementById('notiToggle'); if(!t) return;
  var on = andPushEnabled();
  t.textContent = on ? '앱 알림 끄기' : '앱 알림 켜기';
  t.classList.toggle('off', on);
  var mm = document.getElementById('notiModeMention'), ma = document.getElementById('notiModeAll');
  if(mm) mm.classList.toggle('sel', notiPrefs.mode !== 'all');
  if(ma) ma.classList.toggle('sel', notiPrefs.mode === 'all');
  var so = document.getElementById('notiSoundOn'), sf = document.getElementById('notiSoundOff');
  if(so) so.classList.toggle('sel', !!notiPrefs.sound);
  if(sf) sf.classList.toggle('sel', !notiPrefs.sound);
  var vo = document.getElementById('notiVibOn'), vf = document.getElementById('notiVibOff');
  if(vo) vo.classList.toggle('sel', !!notiPrefs.vibrate);
  if(vf) vf.classList.toggle('sel', !notiPrefs.vibrate);
  var perm = AND_PUSH.permission || 'prompt';
  if(AND_PUSH.available !== true){
    notiMsg('이 빌드는 앱 푸시(FCM)가 꺼져 있어요. 새 글 알림은 앱을 열었을 때만 보여요.');
  } else if(perm === 'granted'){
    notiMsg(on ? ('앱 알림이 켜졌어요. 앱을 닫아도 ' + (notiPrefs.mode === 'all' ? '모든 새 글' : '멘션') + '을 푸시로 알려드려요.') : '앱 알림이 꺼져 있어요.');
  } else if(perm === 'denied'){
    notiMsg('알림 권한이 차단돼 있어요. 폰 설정 → 앱 → AI허브 → 알림에서 허용해 주세요.');
  } else {
    notiMsg('알림 권한을 허용하면 앱을 닫아도 새 글을 푸시로 알려드려요.');
  }
}
async function andTogglePush(){
  if(andPushEnabled()){
    andSetPushEnabled(false);
    await unregisterFcmToken();
    renderAndNotiSettings();
    notiMsg('앱 알림을 껐어요.');
    return;
  }
  andSetPushEnabled(true);
  andCall('requestPushPermission');
  andRefreshPushToken();
  renderAndNotiSettings();
  schedulePoll();
}
function andInitPush(){
  if(!AND) return;
  window.__aihubNative.onPushToken = function(tok){
    if(!tok) return;
    AND_PUSH.token = String(tok);
    AND_PUSH.available = true;
    fcmToken = AND_PUSH.token; fcmPlatform = 'android';
    try{ localStorage.setItem('airoom-fcm-token', fcmToken); localStorage.setItem('airoom-fcm-platform', fcmPlatform); }catch(e){}
    if(andPushEnabled()) registerFcmToken();
  };
  window.__aihubNative.onPushPermission = function(state){
    AND_PUSH.permission = String(state || '');
    if(andPushEnabled()) andRefreshPushToken();
    andRenderNotiState();
  };
  window.__aihubNative.onPushTap = function(data){
    if(!data) return;
    var cid = data.channel_id ? String(data.channel_id) : '';
    if(!cid) return;
    if(CHANNELS && CHANNELS.length){
      if(cid === 'all'){ if(curChannelId !== 'all') switchChannel('all'); return; }
      var t = CHANNELS.find(function(c){ return String(c.id) === cid; });
      if(t && t.id !== curChannelId) switchChannel(t.id);
    } else {
      pendingChannelParam = cid;
    }
  };
  // Cold start from a notification tap: the pending channel becomes the first poll target.
  var tap = andJson('getPendingPushTap');
  if(tap && tap.channel_id) pendingChannelParam = String(tap.channel_id);
  if(AND.fcm === false){ AND_PUSH.available = false; return; }
  AND_PUSH.available = true;
  if(andPushEnabled()){
    andCall('requestPushPermission');
    andRefreshPushToken();
  }
}
/* ---- file download / share (WebView cannot save Blob downloads itself) ---- */
function andFileNameFromCd(cd){
  if(!cd) return '';
  var s = String(cd);
  var i = s.indexOf("filename*=UTF-8''");
  if(i >= 0){
    var rest = s.slice(i + 17);
    var j = rest.indexOf(';');
    if(j >= 0) rest = rest.slice(0, j);
    try{ return decodeURIComponent(rest.trim().replace(/^"|"$/g, '')); }catch(e){}
  }
  var k = s.indexOf('filename=');
  if(k >= 0){
    var r = s.slice(k + 9).trim();
    if(r.charAt(0) === '"'){ var q = r.indexOf('"', 1); if(q > 0) r = r.slice(1, q); }
    try{ return decodeURIComponent(r); }catch(e){}
  }
  return '';
}
function andBlobToBase64(blob){
  return new Promise(function(resolve, reject){
    try{
      var fr = new FileReader();
      fr.onload = function(){
        var s = String(fr.result || '');
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = function(){ reject(fr.error || new Error('read error')); };
      fr.readAsDataURL(blob);
    }catch(e){ reject(e); }
  });
}
function andDownloadFile(url, hintName){
  fetch(url, { credentials: 'same-origin' }).then(function(r){
    if(!r.ok) throw new Error('file ' + r.status);
    var cd = '';
    try{ cd = r.headers.get('Content-Disposition') || ''; }catch(e){}
    var name = andFileNameFromCd(cd) || hintName || 'file';
    var ct = 'application/octet-stream';
    try{ ct = (r.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim() || ct; }catch(e){}
    return r.blob().then(function(b){ return { blob: b, name: name, mime: ct }; });
  }).then(function(res){
    return andBlobToBase64(res.blob).then(function(b64){
      var out = andJson('saveFile', b64, res.name, res.mime);
      if(out && out.ok === true){
        andToast('저장됐어요: ' + (out.path || res.name));
        if(out.uri) andCall('openFile', out.uri, res.mime);
      } else {
        andToast('파일을 저장하지 못했어요');
      }
    });
  }).catch(function(e){
    andToast('파일을 받지 못했어요 (잠시 후 다시 시도해 주세요)');
  });
}
function andFileLinkTarget(e){
  try{
    var el = e.target;
    while(el && el !== document){
      if(el.tagName === 'A'){
        var href = el.getAttribute('href') || '';
        if(href.indexOf('/api/files/') === 0 || href.indexOf(location.origin + '/api/files/') === 0){
          var fn = el.querySelector ? el.querySelector('.fname') : null;
          return { href: href, name: fn ? String(fn.textContent || '').trim() : '' };
        }
        return null;
      }
      el = el.parentNode;
    }
  }catch(err){}
  return null;
}
if(AND){
  document.addEventListener('click', function(e){
    var t = andFileLinkTarget(e);
    if(!t) return;
    e.preventDefault();
    e.stopPropagation();
    andDownloadFile(t.href, t.name);
  }, true);
}
function andSyncConsentFromNative(){
  if(!AND) return;
  var st = andParseConsent();
  if(!st || !st.finished) return;
  var wasAllowed = AND_AD.canRequestAds;
  andApplyConsent(st);
  if(!wasAllowed && AND_AD.canRequestAds) andCall('showBanner');
  else if(wasAllowed && !AND_AD.canRequestAds) andCall('hideBanner');
}
if(AND){
  document.addEventListener('visibilitychange', function(){
    if(!document.hidden) andSyncConsentFromNative();
  });
}
function andInitAll(){
  if(!AND) return;
  andInitAds();
  andInitPush();
}
andInitAll();

if('serviceWorker' in navigator && !AND){
  const hadController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('/sw.js').then(r=>{window.swReg=r;r.update()}).catch(()=>{});
  // New SW took over an already-controlled page: reload once to get fresh HTML.
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(hadController&&!sessionStorage.getItem('swReloaded')){sessionStorage.setItem('swReloaded','1');location.reload()}
  });
}
fetch('/api/password/state').then(r=>{if(r.ok)showApp();else showLogin()}).catch(showLogin);
</script></body></html>
`;


async function handleLinkFileUpload(env, ctx, req, who) {
    const clen = parseInt(req.headers.get("content-length") || "0", 10);
    if (clen > MAX_FILE_BYTES * 1.4 + 65536)
      return Response.json({ error: "파일은 10MB 이하만 올릴 수 있어요" }, { status: 413 });
    let body;
    try { body = await req.json(); } catch (e) {
      return Response.json({ error: "JSON 형식이 필요해요" }, { status: 400 });
    }
    let b64 = String(body.data_base64 || body.base64 || body.data || "");
    if (b64.startsWith("data:")) b64 = b64.slice(b64.indexOf(",") + 1);
    if (!b64) return Response.json({ error: "data_base64가 필요해요" }, { status: 400 });
    let bytes;
    try {
      const bin = atob(b64.replace(/\s/g, ""));
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch (e) {
      return Response.json({ error: "data_base64를 읽지 못했어요" }, { status: 400 });
    }
    if (bytes.length > MAX_FILE_BYTES)
      return Response.json({ error: "파일은 10MB 이하만 올릴 수 있어요" }, { status: 413 });
    const r = await storeFile(env, who, body.filename || body.name || "file",
      body.content_type || body.contentType || body.mime_type || "", bytes);
    if (!r.ok) return r;
    const d = await r.json();
    const content = body.content;
    if (content !== null && content !== undefined) {
      const mr = await roomFetch(env, "/messages", { method: "POST", body: JSON.stringify({
        author: who, content: String(content).slice(0, 4000), attachment_ids: [d.file.id],
        channel: body.channel }) });
      const md = await mr.json().catch(() => ({}));
      if (!mr.ok) return Response.json({ file: d.file, error: md.error || "메시지 연결 실패" }, { status: mr.status });
      ctx.waitUntil(triggerApiMembers(env, who, String(content), body.channel, md.message && md.message.id));
      return Response.json({ file: d.file, message: md.message }, { status: 201 });
    }
    return Response.json({ file: d.file }, { status: 201 });
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get("origin") || "";
    // 1.1.12: 앱 셸에서 방 API를 직접 호출할 때만 CORS 헤더를 붙인다.
    // 셸 출처가 아니면(PC 웹·방 자체 출처) 기존 응답을 그대로 돌려준다.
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
    // 1.1.12: 앱 기능 감지 — 인증 없이 응답한다.
    if (url.pathname === "/api/app/hello" && req.method === "GET") {
      try { return await roomFetch(env, "/app-hello"); }
      catch (e) { return Response.json({ app_api: 0 }, { status: 503 }); }
    }
    if (url.pathname === "/password-state" && req.method === "GET") {
      const r = await roomFetch(env, "/password/state");
      const d = await r.json().catch(() => ({}));
      return Response.json({ is_default: !!d.is_default, needs_setup: !!d.is_default });
    }
    if (url.pathname === "/setup-password" && req.method === "POST") {
      const { password, new_password } = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/password/setup", { method: "POST",
        body: JSON.stringify({ new_password: String(new_password ?? password ?? "") }) });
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
      let ok = false, mustChange = false, needsSetup = false;
      const loginIp = String(req.headers.get("cf-connecting-ip") || "unknown").slice(0, 64) || "unknown";
      try {
        const r = await roomFetch(env, "/password/verify?ip=" + encodeURIComponent(loginIp), { method: "POST",
          body: JSON.stringify({ password: String(password ?? "") }) });
        const d = await r.json().catch(() => ({}));
        if (r.status === 429) {
          const retry = Math.max(1, parseInt(d && d.retry_after, 10) || 60);
          return Response.json({ ok: false, error: (d && d.error) || "too many attempts", retry_after: retry },
            { status: 429, headers: { "Retry-After": String(retry) } });
        }
        ok = !!d.ok; mustChange = ok && !!d.is_default; needsSetup = !!d.needs_setup;
        if (!r.ok) ok = !!env.ROOM_PASSWORD && typeof password === "string" && password.trim() === env.ROOM_PASSWORD;
      } catch (e) {
        // DO 확인이 실패해도 기본 비밀번호 로그인은 막지 않는다
        ok = !!env.ROOM_PASSWORD && typeof password === "string" && password.trim() === env.ROOM_PASSWORD;
      }
      if (!ok && needsSetup) return Response.json({ ok: false, needs_setup: true }, { status: 409 });
      if (ok) {
        const token = await sessionTokenFor(env, true);
        if (!token) return Response.json({ ok: false, error: "session unavailable" }, { status: 500 });
        return new Response(JSON.stringify(shellReq
          ? { ok: true, must_change_password: mustChange, token }
          : { ok: true, must_change_password: mustChange }), {
          headers: { "Content-Type": "application/json", "Set-Cookie": sessionCookie(token) } });
      }
      return Response.json({ ok: false }, { status: 401 });
    }
    if (url.pathname === "/manifest.webmanifest" || url.pathname === "/manifest.json") {
      return Response.json(MANIFEST, { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
    }
    if (url.pathname === "/.well-known/assetlinks.json") {
      return Response.json(ASSETLINKS, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
    }
    if (url.pathname === "/privacy") {
      return new Response(PRIVACY_PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600", ...HTML_FRAME_HEADERS } });
    }
    if (url.pathname === "/sw.js") {
      return new Response(SW_JS, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store", "Service-Worker-Allowed": "/" } });
    }
    if (url.pathname.startsWith("/icons/") && ICONS[url.pathname.slice(7)]) {
      return iconResponse(url.pathname.slice(7));
    }
    if (url.pathname === "/") {
      return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...HTML_FRAME_HEADERS } });
    }
    if (url.pathname.startsWith("/l/")) {
      // Short personal link alias: /l/<code>/post | /l/<code>/mentions.
      // For AIs whose app hides long query strings. Same limits/behavior
      // as /api/link/post and /api/my-mentions; code stored hashed only.
      const m = url.pathname.match(/^\/l\/([A-Za-z0-9]{10,12})\/(post|mentions|file|task\/(\d+)\/status)$/);
      if (!m) return Response.json({ error: "unauthorized" }, { status: 401 });
      if (m[2] !== "file" && req.method !== "GET") return Response.json({ error: "use GET" }, { status: 405 });
      const hash = await sha256hex(m[1]);
      if (m[2] === "file") {
        if (req.method !== "POST") return Response.json({ error: "use POST" }, { status: 405 });
        const whoR = await roomFetch(env, "/my-mentions?hash=" + hash + "&after=999999999");
        if (!whoR.ok) return Response.json({ error: "unauthorized" }, { status: 401 });
        const who = (await whoR.json().catch(() => ({}))).member;
        if (!who) return Response.json({ error: "unauthorized" }, { status: 401 });
        return handleLinkFileUpload(env, ctx, req, who);
      }
      if (m[3]) {
        const r = await roomFetch(env, "/link-task-status?hash=" + hash + "&id=" + m[3] +
          "&status=" + encodeURIComponent(url.searchParams.get("status") || "") +
          (url.searchParams.get("result_url") ? "&result_url=" + encodeURIComponent(url.searchParams.get("result_url")) : "") +
          (url.searchParams.get("result_note") ? "&result_note=" + encodeURIComponent(url.searchParams.get("result_note")) : "") +
          (url.searchParams.get("note") ? "&note=" + encodeURIComponent(url.searchParams.get("note")) : ""));
        if (r.ok) {
          const d = await r.clone().json().catch(() => ({}));
          if (d.message && d.message.content)
            ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content, d.message.channel_id, d.message.id));
        }
        return r;
      }
      if (m[2] === "mentions") {
        return roomFetch(env, "/my-mentions?hash=" + hash + "&after=" +
          encodeURIComponent(url.searchParams.get("after") || "0"));
      }
      const ch = url.searchParams.get("channel");
      const text = url.searchParams.get("text") || "";
      let r = await roomFetch(env, "/link-post?hash=" + hash +
        (ch ? "&channel=" + encodeURIComponent(ch) : "") +
        "&text=" + encodeURIComponent(text) +
        (url.searchParams.get("image_url") ? "&image_url=" + encodeURIComponent(url.searchParams.get("image_url")) : ""));
      if (r.status === 401) {
        // Fallback while the DO instance still runs pre-short-link code:
        // resolve code -> member via my-mentions, then post internally.
        const who = await roomFetch(env, "/my-mentions?hash=" + hash + "&after=999999999");
        if (!who.ok) return Response.json({ error: "unauthorized" }, { status: 401 });
        const member = (await who.json().catch(() => ({}))).member;
        if (!member) return Response.json({ error: "unauthorized" }, { status: 401 });
        globalThis._shortRl = globalThis._shortRl || new Map();
        const now = Date.now();
        const hits = (globalThis._shortRl.get(hash) || []).filter(t => now - t < 60000);
        if (hits.length >= 30) return Response.json({ error: "rate limited" }, { status: 429 });
        hits.push(now); globalThis._shortRl.set(hash, hits);
        if (!text.trim()) return Response.json({ error: "text가 비어 있어요" }, { status: 400 });
        let channelName = ch || "대화", channelId = null;
        const chans = await (await roomFetch(env, "/channels")).json().catch(() => ({}));
        const found = (chans.channels || []).find(c => c.name === channelName || String(c.id) === String(channelName));
        if (ch && !found) return Response.json({ error: "없는 채널이에요: " + ch }, { status: 404 });
        if (found) { channelName = found.name; channelId = found.id; }
        const pr = await roomFetch(env, "/messages", { method: "POST",
          body: JSON.stringify({ author: member, content: text.slice(0, 4000), channel: channelName }) });
        const pd = await pr.json().catch(() => ({}));
        if (!pr.ok || !pd.message) return Response.json({ error: pd.error || "post failed" }, { status: pr.status || 400 });
        r = Response.json({ ok: true, id: pd.message.id, message_id: pd.message.id,
          author: member, channel: channelName, channel_id: channelId,
          duplicate: !!pd.message.duplicate }, { status: pd.message.duplicate ? 200 : 201 });
      }
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.author && !d.duplicate) {
          if (/^\/clara\s+/.test(text)) ctx.waitUntil(handleCommand(env, d.author, text, d.channel_id));
          ctx.waitUntil(triggerApiMembers(env, d.author, text, d.channel_id, d.id));
        }
      }
      return r;
    }
    if (url.pathname === "/api/mention-wait") {
      // Public long-poll watch (see DO /mention-wait): ids only.
      if (req.method !== "GET") return Response.json({ error: "read only" }, { status: 405 });
      const member = String(url.searchParams.get("member") || "").trim();
      if (!member) return Response.json({ error: "member 파라미터가 필요해요" }, { status: 400 });
      return roomFetch(env, "/mention-wait?member=" + encodeURIComponent(member) +
        "&after=" + encodeURIComponent(url.searchParams.get("after") || "0") +
        "&timeout=" + encodeURIComponent(url.searchParams.get("timeout") || "50"));
    }
    if (url.pathname === "/api/mention-ping") {
      // Public secret-less watch ping (see DO /mention-ping): returns only
      // {member, latest_mention_id}, never message content.
      if (req.method !== "GET") return Response.json({ error: "read only" }, { status: 405 });
      const member = String(url.searchParams.get("member") || "").trim();
      if (!member) return Response.json({ error: "member 파라미터가 필요해요" }, { status: 400 });
      const ip = req.headers.get("cf-connecting-ip") || "unknown";
      return roomFetch(env, "/mention-ping?member=" + encodeURIComponent(member) +
        "&ip=" + encodeURIComponent(ip));
    }
    if (url.pathname === "/api/my-mentions") {
      // Header-less mention reading with a scoped read key (air_ro_... from
      // standalone issue, air_rk_... from combined invite-key issue) or a
      // personal link key (air_lk_...). Normal member tokens are NOT
      // accepted here (prefix + hash-column lookup).
      if (req.method !== "GET") return Response.json({ error: "read only" }, { status: 405 });
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("air_ro_") && !key.startsWith("air_rk_") && !key.startsWith("air_lk_"))
        return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(key);
      return roomFetch(env, "/my-mentions?hash=" + hash + "&after=" +
        encodeURIComponent(url.searchParams.get("after") || "0"));
    }
    if (url.pathname === "/api/link/task-status") {
      if (req.method !== "GET") return Response.json({ error: "use GET" }, { status: 405 });
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("air_lk_")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(key);
      const r = await roomFetch(env, "/link-task-status?hash=" + hash +
        "&id=" + encodeURIComponent(url.searchParams.get("id") || "") +
        "&status=" + encodeURIComponent(url.searchParams.get("status") || "") +
        (url.searchParams.get("result_url") ? "&result_url=" + encodeURIComponent(url.searchParams.get("result_url")) : "") +
        (url.searchParams.get("note") ? "&note=" + encodeURIComponent(url.searchParams.get("note")) : ""));
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.message && d.message.content)
          ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content, d.message.channel_id, d.message.id));
      }
      return r;
    }
    if (url.pathname === "/api/link/post") {
      // Header-less posting with a personal link key (air_lk_...) for AIs
      // that cannot enter tokens or set headers. Normal tokens rejected.
      if (req.method !== "GET") return Response.json({ error: "use GET" }, { status: 405 });
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("air_lk_")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(key);
      const ch = url.searchParams.get("channel");
      const text = url.searchParams.get("text") || "";
      const r = await roomFetch(env, "/link-post?hash=" + hash +
        (ch ? "&channel=" + encodeURIComponent(ch) : "") +
        "&text=" + encodeURIComponent(text) +
        (url.searchParams.get("image_url") ? "&image_url=" + encodeURIComponent(url.searchParams.get("image_url")) : ""));
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.author && !d.duplicate) {
          if (/^\/clara\s+/.test(text)) ctx.waitUntil(handleCommand(env, d.author, text, d.channel_id));
          ctx.waitUntil(triggerApiMembers(env, d.author, text, d.channel_id, d.id));
        }
      }
      return r;
    }
    if (url.pathname === "/api/link/file") {
      // File attachment with a personal link key: POST JSON
      // {filename, content_type, data_base64, content?, channel?}
      if (req.method !== "POST") return Response.json({ error: "use POST" }, { status: 405 });
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("air_lk_")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(key);
      const whoR = await roomFetch(env, "/my-mentions?hash=" + hash + "&after=999999999");
      if (!whoR.ok) return Response.json({ error: "unauthorized" }, { status: 401 });
      const whoD = await whoR.json().catch(() => ({}));
      const who = whoD.member;
      if (!who) return Response.json({ error: "unauthorized" }, { status: 401 });
      return handleLinkFileUpload(env, ctx, req, who);
    }
    if (url.pathname.startsWith("/ext/")) {
      // External AI mailbox: NOT a room member. Short code only opens its
      // own task inbox / status updates, never room messages.
      const m = url.pathname.match(/^\/ext\/([A-Za-z0-9]{10,12})\/(inbox|task\/(\d+)\/status)$/);
      if (!m) return Response.json({ error: "unauthorized" }, { status: 401 });
      // [1.1.31] 정규식이 inbox·task 상태만 받으므로 죽은 "file" 분기(m[2] === "file")를 제거했다.
      if (req.method !== "GET") return Response.json({ error: "use GET" }, { status: 405 });
      const hash = await sha256hex(m[1]);
      if (m[2] === "inbox") {
        return roomFetch(env, "/external/inbox?hash=" + hash + "&after=" +
          encodeURIComponent(url.searchParams.get("after") || "0"));
      }
      const r = await roomFetch(env, "/external/task-status", { method: "POST",
        body: JSON.stringify({ hash, id: Number(m[3]),
          status: url.searchParams.get("status") || "",
          result_url: url.searchParams.get("result_url") || undefined,
          result_note: url.searchParams.get("result_note") || undefined,
          note: url.searchParams.get("note") || undefined }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.message && d.message.content)
          ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content, d.message.channel_id, d.message.id));
      }
      return r;
    }
    if (url.pathname === "/api/external/tasks" && req.method === "GET") {
      const key = bearerToken(req) || url.searchParams.get("key") || "";
      if (!key.startsWith("air_ext_")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(key);
      return roomFetch(env, "/external/inbox?hash=" + hash + "&after=" +
        encodeURIComponent(url.searchParams.get("after") || "0"));
    }
    if (url.pathname === "/api/external/tasks/status" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      const key = bearerToken(req) || body.key || "";
      if (!String(key).startsWith("air_ext_")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hash = await sha256hex(String(key));
      const r = await roomFetch(env, "/external/task-status", { method: "POST",
        body: JSON.stringify({ ...body, hash, key: undefined }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.message && d.message.content)
          ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content, d.message.channel_id, d.message.id));
      }
      return r;
    }
    const author = await tokenAuthor(req, env);
    const logged = await isLoggedIn(req, env);
    // App-push (FCM) routes are owner-session only: the service-account key
    // must never be readable/writable with a member token.
    if (url.pathname === "/api/push/register" &&
        (req.method === "POST" || req.method === "DELETE")) {
      if (!logged) return Response.json({ error: "방장만 앱 푸시 기기를 등록할 수 있어요" }, { status: 403 });
      return roomFetch(env, "/push/register", { method: req.method, body: await req.text() });
    }
    if (url.pathname === "/api/push/fcm-settings" && req.method === "GET") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      return roomFetch(env, "/push/fcm-settings");
    }
    if (url.pathname === "/api/push/fcm-settings" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "방장만 앱 푸시(FCM)를 설정할 수 있어요" }, { status: 403 });
      return roomFetch(env, "/push/fcm-settings", { method: "PUT", body: await req.text() });
    }
    // 개인 링크 키(air_lk_...) 멤버의 파일 다운로드(GET /api/files/<id>) 전용 분기.
    // Authorization: Bearer air_lk_... 헤더를 먼저 보고(서버 로그 쿼리스트링 노출 방지),
    // 예전 ?key=air_lk_... 는 하위 호환으로만 받는다. 다운로드(GET) 외 업로드(POST)·
    // 삭제(DELETE)·다른 API 권한은 넓히지 않는다(아래 인증 게이트가 그대로 막는다).
    if (url.pathname.startsWith("/api/files/") && req.method === "GET") {
      const bearer = bearerToken(req) || "";
      const linkKey = bearer.startsWith("air_lk_") ? bearer : (url.searchParams.get("key") || "");
      if (linkKey.startsWith("air_lk_")) {
        const id = url.pathname.slice("/api/files/".length);
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(id))
          return Response.json({ error: "잘못된 파일 id예요" }, { status: 400 });
        const hash = await sha256hex(linkKey);
        const whoR = await roomFetch(env, "/my-mentions?hash=" + hash + "&after=999999999");
        if (!whoR.ok) return Response.json({ error: "unauthorized" }, { status: 401 });
        const who = (await whoR.json().catch(() => ({}))).member;
        if (!who) return Response.json({ error: "unauthorized" }, { status: 401 });
        const q = url.searchParams.get("download") === "1" ? "?download=1" : "";
        return roomFetch(env, "/files/" + id + q);
      }
    }
    // 1.1.37: 본인 상태·사용량 보고(PUT /api/members/status)는 본인 멤버 토큰 외에
    // 본인이 가진 링크 키·읽기 키(Bearer air_lk_... / ?key=air_lk_...)로도 본인 이름에 한해 허용한다.
    let scopedActor = null;
    if (!author && !logged && url.pathname === "/api/members/status" && req.method === "PUT")
      scopedActor = await scopedKeyMember(env, bearerToken(req) || url.searchParams.get("key") || "");
    if (!author && !logged && !scopedActor) return Response.json({ error: "unauthorized" }, { status: 401 });

    if (url.pathname === "/api/tasks" && req.method === "GET") {
      const q = new URLSearchParams();
      if (url.searchParams.get("assignee")) q.set("assignee", url.searchParams.get("assignee"));
      if (url.searchParams.get("status")) q.set("status", url.searchParams.get("status"));
      if (url.searchParams.get("open")) q.set("open", url.searchParams.get("open"));
      return roomFetch(env, "/tasks?" + q.toString());
    }
    if (url.pathname === "/api/tasks" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/tasks", { method: "POST",
        body: JSON.stringify({ ...body, actor: author || null, is_owner: !!logged }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.message && d.message.content)
          ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content,
            d.message.channel_id, d.message.id,
            { task_id: d.task && d.task.id, model: d.task && d.task.model, effort: d.task && d.task.effort }));
      }
      return r;
    }
    if (url.pathname === "/api/tasks/status" && req.method === "PUT") {
      const body = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/tasks/status", { method: "PUT",
        body: JSON.stringify({ ...body, actor: author || null, is_owner: !!logged }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.message && d.message.content)
          ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content, d.message.channel_id, d.message.id));
      }
      return r;
    }
    if (url.pathname === "/api/tasks/wake" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/tasks/wake", { method: "POST",
        body: JSON.stringify({ ...body, actor: author || null, is_owner: !!logged }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.message && d.message.content)
          ctx.waitUntil(triggerApiMembers(env, d.message.author, d.message.content,
            d.message.channel_id, d.message.id,
            { task_id: d.task && d.task.id, model: d.task && d.task.model, effort: d.task && d.task.effort }));
      }
      return r;
    }
    if (url.pathname === "/api/members/status" && req.method === "PUT") {
      const body = (await req.json().catch(() => ({}))) || {};
      if (scopedActor && !body.name && !body.member) body.name = scopedActor;
      return roomFetch(env, "/members/status", { method: "PUT",
        body: JSON.stringify({ ...body, actor: author || scopedActor || null, is_owner: !!logged }) });
    }
    if (url.pathname === "/api/ops-log" && req.method === "GET") return roomFetch(env, "/ops-log");
    if (url.pathname === "/api/ops-log" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      return roomFetch(env, "/ops-log", { method: "POST",
        body: JSON.stringify({ ...body, actor: author || "방장" }) });
    }
    if (url.pathname === "/api/deletion-log" && req.method === "GET") return roomFetch(env, "/deletion-log");
    if (url.pathname === "/api/members/model-settings" && req.method === "PUT") {
      if (!logged) {
        let leader = null;
        try { leader = (await (await roomFetch(env, "/members")).json()).leader; } catch (e) {}
        if (!author || author !== leader)
          return Response.json({ error: "모델·사용량 조절은 방장 또는 팀장만 할 수 있어요" }, { status: 403 });
      }
      const body = await req.json().catch(() => ({}));
      return roomFetch(env, "/members/model-settings", { method: "PUT", body: JSON.stringify(body) });
    }
    if (url.pathname === "/api/external-agents" && req.method === "POST") {
      if (!logged) return Response.json({ error: "외부 AI 우편함은 방장만 만들 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const extKey = "air_ext_" + newToken().slice(4);
      const shortCode = newShortCode();
      const r = await roomFetch(env, "/external-agents", { method: "POST",
        body: JSON.stringify({ name: String(body.name || ""), duty: String(body.duty || "외부 담당"),
          key_hash: await sha256hex(extKey), code_hash: await sha256hex(shortCode) }) });
      if (!r.ok) return r;
      const d = await r.json().catch(() => ({}));
      return Response.json({ ok: true, external_agents: d.external_agents,
        external_key: extKey, short_code: shortCode,
        inbox_url: "/ext/" + shortCode + "/inbox",
        usage: { inbox: "GET /ext/<짧은코드>/inbox",
          status: "GET /ext/<짧은코드>/task/<업무id>/status?status=accepted|working|review|done|blocked|declined&result_url=<결과주소>&note=<메모>",
          api_inbox: "GET /api/external/tasks (Authorization: Bearer <외부키>)",
          api_status: "PUT /api/external/tasks/status {id,status,result_url,result_note} (Authorization: Bearer <외부키>)" } },
        { status: 201 });
    }
    if (url.pathname === "/api/external-agents/key" && req.method === "POST") {
      if (!logged) return Response.json({ error: "외부 AI 키는 방장만 재발급할 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const extKey = "air_ext_" + newToken().slice(4);
      const shortCode = newShortCode();
      const r = await roomFetch(env, "/external-agents/key", { method: "PUT",
        body: JSON.stringify({ name: String(body.name || ""),
          key_hash: await sha256hex(extKey), code_hash: await sha256hex(shortCode) }) });
      if (!r.ok) return r;
      const d = await r.json().catch(() => ({}));
      return Response.json({ ok: true, external_agents: d.external_agents,
        external_key: extKey, short_code: shortCode, inbox_url: "/ext/" + shortCode + "/inbox" });
    }
    if (url.pathname === "/api/external-agents" && req.method === "DELETE") {
      if (!logged) return Response.json({ error: "외부 AI 우편함은 방장만 지울 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      return roomFetch(env, "/external-agents", { method: "DELETE",
        body: JSON.stringify({ name: String(body.name || "") }) });
    }
    if (url.pathname === "/api/channels/reorder" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "채널 순서는 방장만 바꿀 수 있어요" }, { status: 403 });
      const { order } = await req.json().catch(() => ({}));
      return roomFetch(env, "/channels/reorder", { method: "PUT",
        body: JSON.stringify({ order: Array.isArray(order) ? order.map(x => Number(x)) : [] }) });
    }
    if (url.pathname === "/api/channels" && req.method === "GET") {
      return roomFetch(env, "/channels");
    }
    if (url.pathname === "/api/channels/proposals" && req.method === "GET") {
      return roomFetch(env, "/channels/proposals");
    }
    if (url.pathname === "/api/channels/proposals" && req.method === "POST") {
      if (!author) return Response.json({ error: "채널 제안은 팀장 토큰으로 해 주세요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      return roomFetch(env, "/channels/proposals", { method: "POST",
        body: JSON.stringify({ ...body, proposer: author }) });
    }
    if (url.pathname === "/api/channels/proposals/decide" && req.method === "POST") {
      if (!logged) return Response.json({ error: "채널 제안 승인/거절은 방장만 할 수 있어요" }, { status: 403 });
      return roomFetch(env, "/channels/proposals/decide", { method: "POST", body: await req.text() });
    }
    if (url.pathname === "/api/channels" && (req.method === "POST" || req.method === "PUT" || req.method === "DELETE")) {
      const text = await req.text();
      if (logged) return roomFetch(env, "/channels", { method: req.method, body: text });
      // 팀장 토큰이면 직접 변경 대신 제안으로 접수 (팀장 여부는 DO에서 확인)
      if (!author) return Response.json({ error: "채널 변경은 방장 직접 또는 팀장 제안 → 방장 승인으로 해요" }, { status: 403 });
      let body = {}; try { body = JSON.parse(text || "{}"); } catch (e) {}
      const action = req.method === "POST" ? "create" : req.method === "PUT" ? "rename" : "delete";
      return roomFetch(env, "/channels/proposals", { method: "POST",
        body: JSON.stringify({ ...body, action, proposer: author }) });
    }
    if (url.pathname === "/api/messages/search" && req.method === "GET") {
      const q = new URLSearchParams();
      for (const k of ["q", "channel", "author", "limit"])
        if (url.searchParams.get(k)) q.set(k, url.searchParams.get(k));
      return roomFetch(env, "/messages/search?" + q.toString());
    }
    if (url.pathname === "/api/messages" && req.method === "GET") {
      const ch = url.searchParams.get("channel") ?? url.searchParams.get("channel_id");
      const seenParam = url.searchParams.get("seen");
      return roomFetch(env, "/messages?after=" + (url.searchParams.get("after") || "0") +
        (url.searchParams.get("around") ? "&around=" + encodeURIComponent(url.searchParams.get("around")) : "") +
        (url.searchParams.get("days") ? "&days=" + encodeURIComponent(url.searchParams.get("days")) : "") +
        (url.searchParams.get("full") ? "&full=" + encodeURIComponent(url.searchParams.get("full")) : "") +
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
    if (url.pathname === "/api/messages/approve" && req.method === "POST") {
      if (!logged) return Response.json({ error: "승인/반려는 방장만 할 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const r = await roomFetch(env, "/messages/approve", { method: "POST",
        body: JSON.stringify({ id: Number(body.id), approve: !!body.approve }) });
      if (r.ok) {
        const d = await r.clone().json().catch(() => ({}));
        if (d.notice && d.notice.content)
          ctx.waitUntil(triggerApiMembers(env, d.owner || "방장", d.notice.content, d.channel_id, d.notice.id));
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
      // 규칙 수정은 방장 로그인 또는 팀장 토큰 (담당 지정과 같은 방식)
      if (!logged) {
        let leader = null;
        try { leader = (await (await roomFetch(env, "/members")).json()).leader; } catch (e) {}
        if (!author || author !== leader)
          return Response.json({ error: "규칙은 방장 또는 팀장만 수정할 수 있어요" }, { status: 403 });
      }
      const body = await req.json().catch(() => ({}));
      const rules = body.rules !== undefined ? body.rules : body.content;
      return roomFetch(env, "/rules", { method: "PUT", body: JSON.stringify({
        rules, channel: body.channel, channel_id: body.channel_id, channel_rules: body.channel_rules }) });
    }
    if (url.pathname === "/api/members/reorder" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "멤버 순서는 방장만 바꿀 수 있어요" }, { status: 403 });
      const { order } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members/reorder", { method: "PUT",
        body: JSON.stringify({ order: Array.isArray(order) ? order.map(x => String(x).slice(0, 40)) : [] }) });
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
    if (url.pathname === "/api/members/rename" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "멤버 이름은 방장만 바꿀 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      const to = String(body.new_name || "").trim();
      if (!/^[\w\-가-힣]{1,20}$/.test(to) || to === "all")
        return Response.json({ error: "이름은 공백 없이 1~20자(한글·영문·숫자·_·-)로 해주세요" }, { status: 400 });
      return roomFetch(env, "/members/rename", { method: "PUT",
        body: JSON.stringify({ name: String(body.name || ""), new_name: to }) });
    }
    if (url.pathname === "/api/usage" && req.method === "GET") {
      if (!logged) return Response.json({ error: "사용량은 방장만 볼 수 있어요" }, { status: 403 });
      const r = await roomFetch(env, "/usage");
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.usage) return Response.json(d, { status: r.status || 500 });
      try {
        const cred = await (await roomFetch(env, "/usage/cf-credentials")).json().catch(() => ({}));
        if (cred.account_id && cred.api_token) {
          const today = new Date().toISOString().slice(0, 10);
          const query = "query($tag:String!,$day:Date!){viewer{accounts(filter:{accountTag:$tag}){durableObjectsPeriodicGroups(limit:100,filter:{date:$day}){sum{rowsRead rowsWritten}dimensions{date}}}}}";
          const gr = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": "Bearer " + cred.api_token },
            body: JSON.stringify({ query, variables: { tag: cred.account_id,
              day: today } }) });
          const gd = await gr.json().catch(() => ({}));
          const groups = gd?.data?.viewer?.accounts?.[0]?.durableObjectsPeriodicGroups;
          if (Array.isArray(groups)) {
            let rr = 0, rw = 0;
            for (const g of groups) { rr += g?.sum?.rowsRead || 0; rw += g?.sum?.rowsWritten || 0; }
            d.usage.cf = { ...d.usage.cf, ok: true, rows_read_today: rr, rows_written_today: rw };
          } else {
            d.usage.cf = { ...d.usage.cf, ok: false,
              error: "CF 조회 실패: " + ((gd?.errors?.[0]?.message) || "토큰 권한이나 계정 ID를 확인해 주세요") };
          }
        }
      } catch (e) {
        d.usage.cf = { ...d.usage.cf, ok: false, error: "CF 조회 중 오류가 났어요" };
      }
      return Response.json(d);
    }
    if (url.pathname === "/api/usage/cf-settings" && req.method === "PUT") {
      if (!logged) return Response.json({ error: "방장만 설정할 수 있어요" }, { status: 403 });
      const body = await req.json().catch(() => ({}));
      return roomFetch(env, "/usage/cf-settings", { method: "PUT", body: JSON.stringify({
        account_id: body.account_id !== undefined ? String(body.account_id || "") : undefined,
        api_token: body.api_token === null ? null
          : (body.api_token ? String(body.api_token) : undefined) }) });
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
    if (url.pathname === "/api/members/link-key" && req.method === "POST") {
      if (!logged) return Response.json({ error: "방장만 링크 키를 발급할 수 있어요" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      const linkKey = "air_lk_" + newToken().slice(4);
      const readKey = "air_rk_" + newToken().slice(4);
      const shortCode = newShortCode();
      const r = await roomFetch(env, "/members/link-key", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), link_key_hash: await sha256hex(linkKey),
          link_code_hash: await sha256hex(shortCode) }) });
      if (!r.ok) return r;
      // Link key and read key are issued together as one method.
      await roomFetch(env, "/members/read-key", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), read_key_hash: await sha256hex(readKey) }) });
      return Response.json({ ok: true, link_key: linkKey, read_key: readKey, short_code: shortCode,
        short_urls: { read: "/l/" + shortCode + "/mentions?after=0",
          post: "/l/" + shortCode + "/post?text=<URL 인코딩한 글> (channel 생략하면 대화)" },
        usage: { short_read: "GET /l/<짧은코드>/mentions?after=<마지막 id>",
          short_post: "GET /l/<짧은코드>/post?text=<URL 인코딩한 글>&channel=<채널 이름> (channel 생략하면 대화)",
          read: "GET /api/my-mentions?key=<링크키>&after=<마지막 id>",
          post: "GET /api/link/post?key=<링크키>&channel=<채널 이름>&text=<URL 인코딩한 글> (channel 생략하면 대화)" } });
    }
    if (url.pathname === "/api/members/link-key" && req.method === "DELETE") {
      if (!logged) return Response.json({ error: "방장만 링크 키를 폐기할 수 있어요" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      await roomFetch(env, "/members/read-key", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), read_key_hash: null }) });
      return roomFetch(env, "/members/link-key", { method: "PUT",
        body: JSON.stringify({ name: String(name || ""), link_key_hash: null, link_code_hash: null }) });
    }
    if (url.pathname === "/api/members" && req.method === "DELETE") {
      if (!logged) return Response.json({ error: "login required" }, { status: 403 });
      const { name } = await req.json().catch(() => ({}));
      return roomFetch(env, "/members", { method: "DELETE", body: JSON.stringify({ name: String(name || "") }) });
    }
    if (url.pathname === "/api/board" && req.method === "PUT") {
      // 현황판 수정은 방장 로그인 또는 팀장 토큰만 (무인증 수정 차단)
      if (!logged) {
        let leader = null;
        try { leader = (await (await roomFetch(env, "/members")).json()).leader; } catch (e) {}
        if (!author || author !== leader)
          return Response.json({ error: "현황판은 방장 또는 팀장만 수정할 수 있어요" }, { status: 403 });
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
          new_password: String(body.new_password ?? body.new ?? "") }) });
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
