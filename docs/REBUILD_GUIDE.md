# MediExposure 새로 만들기 / 이어서 개발하기 안내서

다른 컴퓨터의 Claude(또는 개발자)가 이 문서만 보고 같은 서비스를 세우거나 이어서 개발할 수 있게 정리한 안내서입니다.
운영 중인 사이트: https://mediexposure.vercel.app (2026-11 기준)

---

## 1. 이 서비스가 하는 일

병원(또는 일반 업체)이 **ChatGPT·Gemini 같은 AI 검색에서 얼마나 추천되는지** 자동으로 재고, 개선 방법과 리포트를 만들어 주는 관리자용 대시보드입니다.

| 기능 | 설명 | 주요 파일 |
|---|---|---|
| 병원(클라이언트) 관리 | 병원명·지역·진료과·별칭·홈페이지·담당 이메일 등록 | `src/components/NewClientForm.tsx`, `api/clients` |
| 질문(키워드) 관리 | 환자가 칠 법한 질문 등록, AI가 같은 뜻의 다른 표현 3개를 만들어 회차마다 돌려 가며 물음 | `KeywordManager.tsx`, `lib/keywordVariants.ts`, `lib/keywordTopic.ts` |
| AI 노출 측정 | 질문 × AI × 3회 물어서 답변 원문에 병원 이름이 나오는지 판정 | `lib/runMonitoringForClient.ts`, `lib/ai/*`, `lib/nameMatch.ts` |
| 네이버 기록 | 같은 질문의 월간 검색량(검색광고 API), 플레이스·블로그·웹문서 노출(검색 API) | `lib/naver/*` |
| 경쟁 분석 | 답변에 같이 나온 경쟁 병원 집계, 질문별 "콘텐츠 처방" | `CompetitorAnalysis.tsx`, `lib/contentPlan.ts` |
| 위치 오류 감지 | AI가 병원 위치를 틀리게 말하는지 확인(예: 엉뚱한 역 근처라고 답함) | `lib/locationCheck.ts` |
| 추이 그래프 | 측정 회차별 노출률, 측정 방식이 바뀐 지점은 점선 표시 | `TrendChart.tsx`, `api/trends` |
| 홈페이지 진단 | 25개 항목 점검(제목·설명·구조화 데이터 등) + 개발사 전달용 작업 요청서 PDF | `lib/diagnose.ts`, `SiteAudit.tsx`, `SiteFixReport.tsx`, `lib/siteFixGuide.ts` |
| 통합 리포트 | 노출현황·경쟁분석·추이·홈페이지를 하나의 PDF로 만들어 Gmail로 발송 | `lib/emailTemplate.ts`, `lib/pdf.ts`, `lib/reportDelivery.ts` |
| 자동 실행 | Vercel Cron이 하루 3번 깨어나 측정 주기가 된 병원만 측정하고 리포트 발송 | `api/cron/monitor-all`, `vercel.json` |
| 계정 관리 | 관리자/병원 계정, 병원별 측정 주기·리포트 항목·자동 발송 설정 | `AccountManagement.tsx` |
| 비용 현황 | 이번 달·지난달 AI 비용과 병원별 예상 비용 | `UsageDashboard.tsx`, `api/usage`, `lib/pricing.ts` |
| 측정 조건 실험 | 모델·검색 방식을 바꿔 같은 질문을 물어 비교(기록에는 저장 안 함, 관리자 전용) | `api/admin/experiment` |

## 2. 기술 구성

- **Next.js 16 (App Router)** + React 19 + Tailwind 4 + TypeScript
  - ⚠️ Next.js 16은 예전 버전과 API가 다릅니다. 코드를 고치기 전에 `node_modules/next/dist/docs/`를 먼저 읽으세요(`AGENTS.md` 참고).
- **Supabase (Postgres)**: 데이터 저장. 서버에서 service role 키로만 접근합니다.
- **Vercel**: 호스팅 + Cron. 함수 실행 한도 300초를 기준으로 시간 배분이 짜여 있습니다.
- **AI API**
  - OpenAI: `gpt-5.5` + 웹 검색(검색 여부는 모델이 판단). 답변 분석·질문 표현 생성에는 저렴한 모델을 씁니다.
  - Google Gemini: `gemini-3.8-flash` + Google 검색 그라운딩
  - Perplexity·Claude도 키를 넣으면 자동으로 측정에 포함됩니다(선택).
- **네이버 API**: 검색광고 API(검색량), 검색 API(지역·블로그·웹문서)
- **Gmail SMTP**(nodemailer): 리포트 메일 발송
- **PDF**: 서버에서 `@sparticuz/chromium-min` + `puppeteer-core`로 HTML을 PDF로 변환

## 3. 두 가지 경우 중 고르기

### A. 지금 사이트를 다른 컴퓨터에서 **이어서 개발**하는 경우

같은 데이터·같은 주소를 그대로 씁니다. 새 계정이나 DB를 만들 필요가 없습니다.

1. 코드 받기
   ```bash
   git clone https://github.com/heana0901/mediexposure.git
   cd mediexposure
   npm install
   ```
2. 개발 흐름(지금 쓰는 방식)
   - 작업은 `feat/ai-engines-sampling` 브랜치에 커밋·푸시하면 Vercel 미리보기 주소가 생깁니다(미리보기는 Vercel 로그인 필요).
   - 확인이 끝나면 사람이 직접 아래 명령으로 운영(main)에 반영합니다.
     ```bash
     git push origin feat/ai-engines-sampling:main
     ```
3. 내 컴퓨터에서 실행해 보고 싶을 때만: Vercel CLI로 로그인한 뒤 설정값을 내려받습니다(로그인은 사람이 직접).
   ```bash
   npx vercel link
   npx vercel env pull .env.local
   npm run dev
   ```
   `.env.local`은 git에 올라가지 않습니다. 키 값을 채팅창에 붙여넣지 마세요.

### B. **별도의 새 사이트**를 하나 더 만드는 경우

데이터와 비용이 지금 사이트와 완전히 분리됩니다. 아래 4장 순서대로 진행하세요.

## 4. 새 사이트 세우는 순서 (B의 경우)

### 4-1. 준비할 계정

| 서비스 | 용도 | 필수 |
|---|---|---|
| GitHub | 코드 저장 | 필수 |
| Supabase | 데이터베이스 | 필수 |
| Vercel | 사이트 운영·자동 실행 | 필수 |
| OpenAI Platform | ChatGPT 측정, 답변 분석 | 필수 (결제 수단 등록 필요) |
| Google AI Studio | Gemini 측정 | 권장 |
| 네이버 검색광고 | 월간 검색량 | 선택 |
| 네이버 API HUB(검색 API) | 플레이스·블로그·웹문서 노출 | 선택 |
| Gmail (발송 전용 계정) | 리포트 메일 | 리포트를 보낼 때 |

### 4-2. 코드 복사

GitHub에서 이 저장소를 **Fork**하거나, 받아서 새 저장소로 올립니다.

### 4-3. 데이터베이스 만들기

1. Supabase에서 새 프로젝트를 만듭니다.
2. **SQL Editor**에 `supabase/schema.sql` 전체를 붙여넣고 실행합니다. 이 파일이 최신 전체 구조입니다(`migrations/`는 기존 DB를 단계별로 올릴 때만 씁니다).
3. Settings > API에서 **Project URL**과 **service_role 키**를 확인합니다(다음 단계에서 Vercel에 넣음).

### 4-4. Vercel에 올리기

1. Vercel에서 **Add New → Project**로 GitHub 저장소를 가져옵니다.
2. **Settings → Environment Variables**에 아래 값을 넣습니다(Production과 Preview 모두 체크).

| 이름 | 값 | 필수 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL | 필수 |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role 키 | 필수 |
| `OPENAI_API_KEY` | OpenAI API 키 | 필수 |
| `GEMINI_API_KEY` | Google AI Studio 키 | 권장 |
| `AUTH_SECRET` | 아무 긴 랜덤 문자열(로그인 서명용) | 필수 |
| `CRON_SECRET` | 아무 긴 랜덤 문자열(자동 실행 보호용) | 필수 |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | 발송용 Gmail 주소, 앱 비밀번호 | 리포트 발송 시 |
| `NAVER_AD_API_KEY`, `NAVER_AD_SECRET_KEY`, `NAVER_AD_CUSTOMER_ID` | 네이버 검색광고 API | 선택 |
| `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET` | 네이버 검색 API | 선택 |

   나머지 설정(모델 이름, 동시 호출 수 등)은 비워 두면 코드 기본값을 씁니다. 전체 목록과 설명은 `.env.local.example`에 있습니다.
   랜덤 문자열은 터미널에서 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`로 만들 수 있습니다.
3. 배포가 끝나면 `vercel.json`의 Cron(하루 3번)이 자동으로 등록됩니다.

### 4-5. 첫 관리자 계정 만들기

화면에서 가입하는 기능이 없으므로 첫 관리자만 DB에 직접 넣습니다.

1. 내 컴퓨터 터미널(프로젝트 폴더, `npm install` 후)에서 비밀번호를 암호화합니다. **비밀번호는 본인이 직접 입력**하세요.
   ```bash
   node -e "console.log(require('bcryptjs').hashSync(process.argv[1], 10))" "여기에_비밀번호"
   ```
2. Supabase SQL Editor에서 실행합니다.
   ```sql
   insert into app_users (username, password_hash, is_admin)
   values ('admin', '위에서_나온_암호화_값', true);
   ```
3. 사이트에 `admin`으로 로그인 → 병원 추가 → 질문 등록 → "모니터링 실행"으로 첫 측정을 해 봅니다.

## 5. 지금까지 정한 중요한 규칙 (바꾸기 전에 꼭 읽기)

1. **ChatGPT는 `gpt-5.5` + 검색 여부 모델 판단**으로 잽니다.
   - 2026-10 실험: 로그인 안 한 ChatGPT 화면에서 박진영병원이 15번 중 7번 언급됐는데, `gpt-5.5`(검색 자율)가 12번 중 5번으로 가장 비슷했습니다.
   - `gpt-5.4-mini`는 0번이었습니다. 병원을 추천하지 않고 되묻는 답이 많았습니다.
   - **2026-12-11 재확인: 실제 앱과 차이가 커졌습니다.** 박진영병원 질문 15개(키워드 5개 × 측정과 같은 문장 3종)를 로그인 안 한 화면에 물었습니다.
     - ChatGPT 앱 15번 중 13번(87%) ↔ 측정(gpt-5.5 API) 최근 8주 59건 중 22건(37%).
     - Gemini 앱 15번 중 5번(33%) ↔ 측정 75건 중 38건(51%), 같은 날 API 실험 15건 중 6건(40%).
     - ChatGPT 앱은 병원 질문에 **지도 카드(별점·주소·전화, 전문의 수)**를 붙여 지역 병원 목록으로 답합니다. API의 웹 검색에는 이 기능이 없어, API는 웹 문서 위주로 답하고 병원 이름을 덜 냅니다.
     - 단어만 넣은 질문("안산정형외과")에서 차이가 가장 컸습니다: 앱은 지역 병원 목록, API는 4번 중 0번.
     - 앱은 접속 위치(IP)를 쓰므로, 병원 근처에서 물으면 그 병원이 유리할 수 있습니다. 한 번에 15번이라 오차도 큽니다(±17%p 안팎).
     - 카드의 별점·업종은 구글 지도 데이터와 같습니다(박진영 4.9, 고든 4.4 '신경외과의'→Neurosurgeon 등).
     - 같은 날 API 실험(질문 15개씩): gpt-5.5 지금 설정 5번(33%), 검색 강제 8번(53%), gpt-5.6-sol 3번(20%) → 모델·검색 설정으로는 앱을 못 따라감.
     - **Gemini + 구글 지도(`gemini-maps`)는 13번(87%)이고, 빠진 2개(지역 없는 "디스크내장증", "척추내시경")까지 앱과 15개 모두 일치**했습니다. 비용 15번에 0.08달러. 단, 실험 좌표가 병원 위치 그 자체라 병원에 유리합니다.
2. **비용**: ChatGPT 한 번 묻는 데 약 0.25달러입니다(대부분 검색 자료 읽는 비용).
   - 그래서 병원별 측정 주기를 2주로 둡니다.
   - 검색 자료량을 "보통"으로 낮춰도 비용은 6%밖에 안 줄어 바꾸지 않았습니다.
   - **모든 질문을 같은 횟수로 묻습니다.** 예전엔 결과가 갈린 질문만 Gemini에 더 물었는데, 그러면 갈린 질문이 합계에서 비중이 커져 수치가 50% 쪽으로 쏠렸습니다(2026-12 삭제).
3. **판정은 답변 원문에서 이름 일치로** 합니다(`lib/nameMatch.ts`). AI 판정에 맡기지 않습니다.
4. **실패한 호출은 저장하지 않습니다.** 크레딧 소진 등으로 못 물어본 걸 "미노출 0%"로 기록하면 안 되기 때문입니다.
5. **질문 변형 규칙**: 원래 질문의 주제어와 지역 범위를 그대로 지켜야 합니다. 병원 주소를 넣거나 지역을 좁히거나 넓히면 안 됩니다(`lib/keywordTopic.ts`).
6. **시간 배분**(함수 한도 300초)
   - 자동 실행은 병원을 한 곳씩 차례로 측정하고, 끝나면 그 병원 리포트를 바로 보냅니다.
   - 호출 하나가 150초를 넘으면 끊습니다.
   - 시간이 모자라 못 한 병원은 같은 날 다음 실행 때 먼저 처리합니다.
7. **측정 조건이 바뀌면**(모델·반복 횟수·질문 방식) 추이 그래프에 "측정 방식 변경" 점선이 자동으로 찍힙니다. 숫자가 갑자기 바뀐 이유를 구분하기 위해서입니다.
8. **의료광고 규정**: 콘텐츠 처방·리포트 문구는 의료법 제56조에 걸리는 표현(최고·유일·완치 등)을 걸러냅니다(`lib/contentPlan.ts`의 RISKY 검사). "전문병원"은 보건복지부 지정 병원만 쓸 수 있습니다.
9. **대표 수치는 "지금 측정 방식 + 최근 8주" 결과로만** 냅니다(`lib/basis.ts`, `BASIS_WINDOW_DAYS`로 기간 조정). 경쟁분석 화면·PDF·메일의 AI 추천 확률, 점유율, 경쟁 병원 빈도, 검색 수요 반영 확률이 해당됩니다. 추이 그래프만 전체 기록을 보여 줍니다.
   - 2026-12: 누적으로 계산했더니 예전 방식(9월 목록 형식, 10월 gpt-5.4-mini) 결과가 섞여 ChatGPT가 15~42%p 낮게 나왔습니다(이음이비인후과 누적 10% ↔ 지금 방식 52%).
10. **자동 측정은 한 주기를 며칠에 나눠 묻습니다**(`lib/schedule.ts`의 `planVisit`, 020 마이그레이션 필요, `MONITOR_SPREAD=0`이면 예전처럼 한 번에).
    - 같은 시각에 3번 물으면 같은 검색 결과를 읽어 답이 비슷해서 3번이 사실상 1번이었습니다. 2주 주기면 0일·4일·9일에 1번씩 묻고, 마지막 회차가 끝나면 리포트를 보냅니다. 비용은 같습니다.
    - 화면의 "모니터링 실행"은 지금처럼 한 번에 다 묻습니다. 병원 계정은 하루 1번까지, 관리자는 5분 안에 다시 누르면 막힙니다.
    - 측정 중인 실행은 실행 목록에 "(측정 중)"으로 보이고, 추이 그래프에는 다 끝난 뒤에 점이 찍힙니다.
11. **보안**
    - 로그인: 같은 아이디나 같은 IP로 10번 틀리면 30분 잠금(`lib/loginLimit.ts`, `login_attempts` 표).
    - 로그인 확인은 요청마다 계정을 DB에서 다시 봅니다. 계정을 지우거나 관리자 권한을 빼면 바로 적용됩니다.
    - 자동 실행 주소는 `CRON_SECRET`이 비어 있으면 아예 동작하지 않습니다.
12. **API 키는 코드나 채팅에 넣지 않습니다.** Vercel 환경변수(또는 git에 안 올라가는 `.env.local`)에만 둡니다.
13. **지도 기반 AI(`gemini_maps`)** — 2026-12-11 추가, 021 마이그레이션 필요.
    - Gemini에 구글 지도를 붙여 묻습니다. 위 1번의 실험에서 실제 ChatGPT 앱과 질문별 결과까지 같게 나왔기 때문에, 화면·메일에 **"실제 ChatGPT 앱에 가까운 값"**으로 따로 보여 줍니다. ChatGPT 값은 "지도 없이 웹 검색만 했을 때"라는 뜻이 됩니다.
    - 검색 위치는 병원 자리가 아니라 **도시 중심(시청, 서울·광역시는 구청)**입니다(`lib/cityCenter.ts`). 병원 자리에서 물으면 병원에 유리하기 때문입니다. 시청을 못 찾으면 병원 자리로 대신합니다.
    - **AI 전체 합계(추천 확률·점유율·1순위·검색 수요 반영)에는 넣지 않습니다**(`providers.ts`의 `inOverall: false`). 새 AI를 합계에 넣으면 예전 측정엔 그 AI가 없어 합계가 저절로 올라가 실제로 나아진 것처럼 보이기 때문입니다.
    - 좌표 없이 묻지 않습니다(그냥 Gemini와 같아져 버림). 좌표를 못 찾으면 그 회는 빼고 경고를 남깁니다.
    - 비용은 질문 1회 약 0.004달러로 작습니다. 끄려면 `MONITOR_PROVIDERS`에 `gemini_maps`를 빼고 적습니다.
14. **질환 추세(심평원 질병정보) · 경쟁 병원 의사 수(심평원 병원정보)** — 2026-12-11 추가, 022 마이그레이션 필요.
    - 질문마다 질병코드(KCD 3단)를 AI가 고르고, 심평원 코드 목록에 있는 것만 저장합니다. 진료과·시술 이름은 '질환 아님'(빈 문자열). 화면에서 질문 이름을 눌러 고칠 수 있습니다.
    - 2019년~작년 연간 환자 수(시·도별, 종별, 성·연령별)를 `disease_stats`에 저장해 두고, 지난 해는 다시 부르지 않습니다. 처음 열 때만 1분 안팎 걸립니다. 리포트 메일은 저장된 통계만 읽습니다(발송이 심평원을 기다리지 않게).
    - 지역 수치는 **의료기관 소재지** 기준 시·도입니다. 월별·시군구별은 공개되지 않습니다.
    - "환자는 늘었는데(+5% 이상) AI 추천이 50% 미만"인 질환을 빨갛게 짚습니다.
    - 키는 서비스마다 따로입니다: 병원정보 `HIRA_SERVICE_KEY`, 질병정보 `HIRA_DISEASE_KEY`.
    - **심평원 서버는 가끔 HTTP 200에 `resultCode 99`(일시 오류)를 주고, 응답이 15초 넘게 걸리기도 합니다.** 정상(00)일 때만 결과로 믿고, 일시 오류는 저장하지 않습니다(`lib/hira/client.ts`). 예전엔 이걸 '등록 정보 없음'으로 30일 저장하는 문제가 있어 022에서 그 캐시를 비웠습니다.

## 6. 다른 컴퓨터의 Claude에게 처음 보낼 메시지 예시

> https://github.com/heana0901/mediexposure 저장소를 받아서 `docs/REBUILD_GUIDE.md`를 먼저 읽어줘.
> (A의 경우) 이 사이트를 이어서 개발하려고 해. 작업은 feat/ai-engines-sampling 브랜치에 올리고, 운영 반영 명령은 내가 직접 실행할게.
> (B의 경우) 이걸 바탕으로 별도의 새 사이트를 만들고 싶어. 4장 순서대로 같이 진행해줘. 키 값은 채팅에 안 붙이고 Vercel에 내가 직접 넣을게.
