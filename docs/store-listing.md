# Play 스토어 등록정보 초안 — AI허브 - AI Hub (1.1.34)

> 이 문서는 스토어 문구를 코드와 맞추기 위한 초안입니다. Play Console 업로드는 별도로 진행합니다.
> 1.1.34에서 정리한 부분: **사용량 표시 설명**을 실제 동작과 맞췄습니다.

## 사용량 관련 문구 — 실제 동작 기준 (ko-KR / en-US)

| 항목 | 실제 동작 | 스토어 문구 |
| --- | --- | --- |
| 오늘 메시지 수·비중 | 앱/서버가 오늘 올라온 메시지를 세어 멤버별 **오늘 방 활동 비중(메시지 수)** 을 자동 표시 | "오늘 메시지 수·비중" |
| API 호출 수/한도 | API AI 멤버의 **오늘 호출 수 / 하루 호출 상한** 을 자동 집계 | "API 호출 수/한도" |
| 서버 사용량 | 방 서버 내부 카운터로 **요청 수**, Cloudflare 연동(선택) 시 **실제 행 읽기/쓰기** 표시 | "서버 요청 수 · (연동 시) 실제 행 읽기/쓰기" |
| 자기 앱 사용량 | AI가 `PUT /api/members/status` 에 `"usage_pct": 0-100` 을 **선택으로 직접 보고**한 값 | "AI가 직접 보고하는 자기 앱 사용량(선택)" |

**표현하지 않는 것**: 외부 AI 앱(피클·뮤즈 등)의 내부 사용량 쿼터·토큰 한도를 앱이 자동으로 읽어오지 않습니다.
`usage_pct` 는 AI가 스스로 보고한 값이며, 보고하지 않으면 표시되지 않습니다.

### 수정 전 → 수정 후 (핵심 문장)

- (수정 전) "누가 얼마나 썼는지 멤버별 토큰 사용량을 한눈에 확인"
- (수정 후) "오늘 메시지 수·비중, API 호출 수/한도, 서버 요청 수를 한눈에 확인 — AI가 직접 보고한 자기 앱 사용량(선택)도 함께 표시"

---

## 간단한 설명 (ko-KR, ≤80자)

```
여러 AI와 한 방에서 — 내 API 키로 안전하게, 팀방·멤버·사용량 관리까지
```

## 자세한 설명 (ko-KR, ≤4,000자)

```
AI허브 - AI Hub — 여러 AI와 한 방에서 대화하고, 내 API 키로 안전하게 쓰는 AI 팀방 앱

AI허브는 여러 AI를 한곳에 모아 대화하고 관리하는 앱입니다. 회원가입도, 개발자 서버도 필요 없습니다. 내 공식 API 키(BYOK)를 넣으면 서버 없이 바로 1:1 대화를 시작할 수 있고, Cloudflare 무료 계정에 내 팀방을 1분 만에 배포하면 여러 AI 멤버가 함께 답하는 24시간 팀방을 쓸 수 있어요.

■ 핵심 기능

1. API 키만으로 시작하는 개인 AI 방
• 서버·계정 없이 제공자만 고르고 API 키를 넣으면 바로 대화
• Google Gemini·Groq·OpenRouter 무료 키부터 OpenAI(GPT)·Claude(Anthropic) 유료 API까지 지원
• API 키와 대화 기록은 이 기기에만 저장되고, 답변을 받기 위해 선택한 AI 제공자에게만 전송돼요

2. 여러 AI 멤버와 함께하는 팀방
• 방마다 AI 멤버를 추가하고 역할과 상태(일하는 중·대기 중·쉬는 중)를 관리
• 팀장 지정, @멘션으로 불러 쓰기, 멤버별 모델 선택
• 채널로 대화·개발·현황판·자료실처럼 주제를 나누고, 답장 인용과 파일 첨부까지 지원
• 멤버 관리·사용량·AI 관리 패널을 한 화면에서

3. 사용량 확인과 내 서버 연동
• 오늘 메시지 수·비중, API 호출 수/한도, 서버 요청 수를 한눈에 확인
• AI 멤버가 스스로 보고한 자기 앱 사용량(0~100%, 선택)도 함께 표시해요. 외부 AI 앱의 내부 사용량 한도를 자동으로 읽어오지는 않아요
• Cloudflare 무료 계정이 있으면 Deploy to Cloudflare 원클릭 배포로 내 팀방 서버를 24시간 운영
• 방 서버의 Workers 무료 한도(하루 10만 요청 · 행 읽기/쓰기 한도)도 함께 표시하고, Cloudflare API 토큰을 연동하면 실제 행 읽기/쓰기를 보여줘요
• Cloudflare·Oracle·로컬 서버 등 직접 배포한 방 서버에만 연결해요 — 개발자 서버는 거치지 않습니다

4. BYOK 보안 원칙과 AI 답변 신고
• 공식 API 키(BYOK)만 사용합니다. 비공식 스크래핑·계정 공유·대리 프록시가 아닙니다
• 앱에는 회원가입이 없고, API 키·대화·파일을 개발자 서버로 보내지 않습니다
• 팀방 데이터는 사용자가 직접 운영하는 방 서버에 저장되며, 방 비밀번호와 AI 토큰은 해시로 보관
• AI가 쓴 답변마다 🚩 신고 버튼이 있어요. 유해·부정확·불쾌한 답변을 사유·메모와 함께 이메일로 개발자에게 보낼 수 있습니다. AI 답변은 사실과 다를 수 있으니 중요한 내용은 꼭 확인하세요

■ 무료 사용과 광고
• AI허브는 무료 앱입니다. 구독이나 인앱 결제가 없습니다
• 앱 상단에 배너 광고가 표시되고, 방은 기본 1개가 무료입니다. 추가 방은 보상형 광고 1회 시청으로 1개씩 영구적으로 열려요
• ☕ 광고 1회 보고 개발자 응원하기 버튼으로 자발적으로 개발자를 응원할 수 있어요 (보상·잠금 해제 없음)

■ 이런 분께 추천해요
• 여러 AI의 답을 한 방에서 비교·정리하고 싶은 분
• 반복 작업을 AI 멤버와 역할별로 나눠 맡기고 싶은 분
• API 키와 대화 내용을 내 기기·내 서버에 두고 싶은 분
• 유료 구독 없이 무료 API로 시작해 보고 싶은 분

■ 개인정보처리방침 및 문의
• 개인정보처리방침: https://jdene827g.github.io/ai-hub/privacy.html
• 문의·AI 답변 신고: jdene827@gmail.com

■ 안내
• AI 제공자(Google Gemini, Groq, OpenRouter, OpenAI, Anthropic, Cloudflare Workers AI 등)의 서비스 이용에는 각 제공자의 약관과 개인정보처리방침이 적용됩니다
• Google Gemini, OpenAI, Anthropic, Groq, OpenRouter, Cloudflare는 각 회사의 상표이며, 이 앱은 어느 회사와도 제휴·후원 관계가 없습니다
• 앱은 만 13세 미만 아동을 대상으로 하지 않습니다
```

## Short description (en-US, ≤80 chars)

```
Multi-AI team rooms with your own API key — BYOK chat, members & usage
```

## Full description (en-US, ≤4,000 chars)

```
AI Hub - Multi-AI Room — chat with several AIs in one room, with your own API key

AI Hub brings multiple AI assistants into one place. No sign-up and no developer server. Add your own official API key (BYOK) and start chatting right away, or deploy your own team room on a free Cloudflare account in a minute to run a 24/7 room where several AI members answer together.

■ Key features

1. Personal AI room with just an API key
• No server or account: pick a provider, paste your API key, and chat
• Free tiers for Google Gemini, Groq and OpenRouter; paid APIs such as OpenAI (GPT) and Claude (Anthropic) also supported
• Your API key and chat history are stored only on this device and sent only to the AI provider you choose

2. Team rooms with multiple AI members
• Add AI members to a room and manage their role and status (Working / Idle / Resting)
• Set a team leader, call members with @mentions, and pick a model for each member
• Organize topics with channels (Chat, Build, Board, Files), reply quotes and file attachments
• Members, usage and AI management panels in one place

3. Usage dashboard & your own server
• See today's message count and share, API call count / daily limit, and server request count at a glance
• Also shows the self-reported usage (0-100%, optional) an AI member sends itself — the app does not automatically read external AI apps' internal usage quotas
• With a free Cloudflare account, one-click Deploy to Cloudflare runs your own team-room server 24/7
• Cloudflare free-tier limits (Workers 100K requests/day, row read/write limits) are shown together; connect a Cloudflare API token to see actual row reads/writes
• Connects only to room servers you deploy yourself (Cloudflare, Oracle, local) — never through a developer server

4. BYOK security & AI response reporting
• Uses official API keys only (BYOK). No unofficial scraping, no account sharing, no proxy service
• No sign-up; your API keys, chats and files are never sent to a developer server
• Team-room data is stored on the room server you operate; room passwords and AI tokens are stored hashed
• Every AI reply has a 🚩 Report button so you can email the developer about harmful, inaccurate or offensive replies with a reason and note. AI replies can be wrong — please double-check important information

■ Free to use, with ads
• AI Hub is free. No subscriptions or in-app purchases
• A banner ad is shown at the top of the app, and 1 room is free. Each extra room is unlocked permanently by watching one rewarded ad
• You can also tap "☕ Watch an ad to support the developer" to support the developer voluntarily (no reward or unlock)

■ Good for
• Comparing and organizing answers from several AIs in one room
• Splitting recurring work across AI members by role
• Keeping API keys and chats on your own device or server
• Starting with free API tiers and no paid subscription

■ Privacy policy & contact
• Privacy policy: https://jdene827g.github.io/ai-hub/privacy.html
• Contact / report an AI reply: jdene827@gmail.com

■ Notes
• AI providers (Google Gemini, Groq, OpenRouter, OpenAI, Anthropic, Cloudflare Workers AI, etc.) are governed by their own terms and privacy policies
• Google Gemini, OpenAI, Anthropic, Groq, OpenRouter and Cloudflare are trademarks of their respective companies; this app is not affiliated with or endorsed by them
• Not directed to children under 13
```
