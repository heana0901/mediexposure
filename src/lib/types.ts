import type { Provider } from "./providers";

export type { Provider } from "./providers";

export type ClientType = "hospital" | "business";

export type Client = {
  id: string;
  name: string;
  client_type: ClientType;
  region: string | null;
  department: string | null;
  director_name: string | null;
  is_specialist: boolean | null;
  contact_email: string | null;
  website_url: string | null;
  auto_report_enabled: boolean;
  auto_report_day: number | null;
  /** AI가 우리 병원을 부를 수 있는 다른 이름(약칭·영문명·지점명). 016 이전 데이터엔 없다 */
  aliases?: string[];
  /** 병원 네이버 블로그 주소 (017) */
  naver_blog_url?: string | null;
  /** 자동 모니터링 주기(일). 없으면 기본 주기(7일) (018) */
  monitor_interval_days?: number | null;
  /** 리포트에 넣을 항목 (019). 없으면 전부 */
  report_sections?: string[] | null;
  created_at: string;
};

export type ClientInput = {
  name: string;
  client_type?: ClientType;
  region?: string;
  department?: string;
  director_name?: string;
  is_specialist?: boolean | null;
  contact_email?: string;
  website_url?: string;
  aliases?: string[];
  naver_blog_url?: string;
};

export type Keyword = {
  id: string;
  client_id: string;
  text: string;
  /** 같은 의도의 다른 표현. 반복 측정 때 회차마다 돌려 가며 묻는다 */
  variants?: string[];
  /** 지명이 여러 지역에 있을 때의 경고 */
  variant_note?: string | null;
  /** 네이버 대표 검색어와 월간 검색량 (017) */
  search_keyword?: string | null;
  search_volume?: number | null;
  search_volume_note?: string | null;
  /** 심평원 질병코드(022). ''면 한 질병으로 볼 수 없는 질문, null이면 아직 안 정함 */
  disease_code?: string | null;
  disease_name?: string | null;
  created_at: string;
};

export type Source = { title: string; url: string };

export type MonitoringResult = {
  id: string;
  run_id: string;
  keyword_id: string | null;
  /** 질문이 지워져도 남는 질문 문구 사본 (013 마이그레이션) */
  keyword_text: string | null;
  provider: Provider;
  mentioned: boolean;
  rank: number | null;
  raw_response: string;
  competitors: string[];
  analysis_note: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_cost_usd: number | null;
  sources: Source[];
  /** AI가 실제로 웹 검색을 수행했는지(마이그레이션 이전 데이터는 null) */
  searched: boolean | null;
  search_queries: string[];
  /** 같은 질문을 같은 AI에 반복해서 물은 회차(0부터). 014 마이그레이션 이전 데이터는 null */
  sample_index: number | null;
  /** 이 회차에 실제로 보낸 표현 (016 이전 데이터는 null → keyword_text와 같다) */
  query_text?: string | null;
  /** 우리 병원이 처음 언급된 문장 (판정 근거) */
  evidence?: string | null;
  created_at: string;
};

/** 결과 + 질문 조인. 질문이 지워졌으면 조인이 비므로 사본을 쓴다. */
export type ResultWithKeyword = MonitoringResult & { keywords: { text: string } | null };

/** 화면에 보여줄 질문 문구. 조인 → 사본 순으로 찾는다. */
export function keywordTextOf(result: {
  keywords?: { text: string } | null;
  keyword_text?: string | null;
}): string {
  return result.keywords?.text ?? result.keyword_text ?? "(지워진 질문)";
}

export type MonitoringRun = {
  id: string;
  client_id: string;
  created_at: string;
  /** 며칠에 나눠 묻는 실행이면 방문(회차) 수. 020 전이거나 한 번에 다 물은 실행이면 없음 */
  spread_visits?: number | null;
  /** 나눠 묻는 실행의 마지막 회차가 끝난 시각. 비어 있으면 아직 측정 중 */
  completed_at?: string | null;
};

/** AI별 횟수. 측정하지 않은 AI는 키가 없다. */
export type ProviderCounts = Partial<Record<Provider, number>>;

export type CompetitorFrequencyEntry = {
  name: string;
  counts: ProviderCounts;
  total: number;
  /** AI별 '답변 100번 중 몇 번'(0~100). 답변 수가 AI마다 달라 횟수 대신 이걸로 비교한다 */
  rates?: Partial<Record<Provider, number>>;
  /** AI별 비율의 평균(합계에 넣는 AI만). 순위 기준 */
  rate?: number | null;
  /** 한 병원으로 합친 다른 표기들 */
  spellings?: string[];
  /** 건강보험심사평가원 병원정보로 확인한 결과. 확인하지 않았으면 없다 */
  registry?: RegistryInfo | null;
};

/** 건강보험심사평가원 병원정보 (종별·의사 수는 022부터) */
export type RegistryInfo = {
  found: boolean;
  officialName: string | null;
  address: string | null;
  clinicType?: string | null;
  doctors?: number | null;
  specialists?: number | null;
  /** 개설일 YYYYMMDD */
  openedOn?: string | null;
};

export type SourceFrequencyEntry = {
  domain: string;
  counts: ProviderCounts;
  total: number;
};

export type ExposureTally = { count: number; total: number };

export type SelfExposure = ExposureTally & {
  byProvider: Partial<Record<Provider, ExposureTally>>;
};

/** 노출 여부 외에 함께 보는 지표 */
export type VisibilityMetrics = {
  /** 답변에 나온 병원 언급 전체 중 우리 병원 비중 */
  shareOfVoice: ExposureTally;
  /** 전체 답변 중 우리 병원이 첫 번째로 추천된 비율 */
  firstPlace: ExposureTally;
  /** 출처가 있는 답변 중 우리 홈페이지가 인용된 비율 */
  ownCitation: ExposureTally;
  /** 병원 이름이 하나라도 나온(=추천을 한) 답변 중 우리 병원이 들어간 비율. 예전 응답엔 없을 수 있다 */
  inRecommendations?: ExposureTally;
};

export type UsageSummary = {
  /** 원화 환산에 쓴 환율(원/달러, 추정) */
  krwPerUsd: number;
  /** 이번 달 예상 비용의 계산 근거 */
  assumptions: {
    /** 병원별 주기를 정하지 않은 병원에 쓰는 기본 자동 실행 주기(일) */
    defaultIntervalDays: number;
    providers: Provider[];
    baseSamples: number;
  };
  /** AI별 질문 1회당 비용과 질문당 평균 반복 횟수. measured=false면 실측이 없어 추정값 */
  costPerCall: Partial<Record<Provider, { usd: number; samples: number; measured: boolean }>>;
  lastMonth: { label: string; runs: number; costUsd: number };
  thisMonth: { label: string; runs: number; costUsd: number; remainingRuns: number; projectedUsd: number };
  byClient: {
    clientId: string;
    clientName: string;
    keywords: number;
    /** 이 병원의 자동 실행 주기(일) */
    intervalDays: number;
    /** 지금 설정으로 한 번 실행할 때 예상 비용 */
    perRunUsd: number;
    lastMonthRuns: number;
    lastMonthUsd: number;
    thisMonthRuns: number;
    thisMonthUsd: number;
    remainingRuns: number;
    projectedUsd: number;
  }[];
};

/** 질문 하나에 대한 콘텐츠 처방: AI가 대신 추천한 곳과 이유, 근거로 읽은 페이지, 만들 페이지 설계서 */
export type ContentPrescription = {
  keywordId: string;
  question: string;
  /** 네이버 대표 검색어와 월간 검색량 */
  searchKeyword: string | null;
  volume: number | null;
  /** 우리 병원을 추천한 횟수 (PLAN_VERSION 6부터 최근 8주 기준, 그 전엔 최근 3회 실행) */
  tally: ExposureTally;
  /** AI가 대신 추천한 곳과, 답변 문장에 근거한 추천 이유 */
  competitors: { name: string; count: number; why: string }[];
  /** AI가 이 질문에 근거로 인용한 페이지 (우리 홈페이지 제외) */
  citedPages: { host: string; title: string | null; url: string | null; count: number }[];
  /** 우리 홈페이지가 출처로 인용된 답변 수 */
  ownCited: number;
  /** 우리 병원이 밀리는 이유 한 줄 */
  gap: string;
  /** 화면에 보여줄 한 줄 처방 */
  headline: string;
  /** 만들 페이지 설계서 */
  page: { title: string; slug: string; summary: string; faqs: string[]; mustHave: string[] };
  /** 의료광고 규정에 걸릴 수 있어 빼거나 확인이 필요한 표현 */
  cautions: string[];
};

/** AI가 말한 우리 병원 위치 하나 (같은 표현은 묶어서 센다) */
export type LocationClaim = {
  /** AI가 말한 위치 표현. 예: "단원구 선부동 / 선부역 인근" */
  text: string;
  verdict: "correct" | "wrong" | "unsure";
  /** 판정 근거. 예: "선부역은 실제 위치에서 2.4km" */
  reason: string;
  /** 이 표현을 쓴 답변 수 */
  count: number;
  providers: string[];
  example: { quote: string; question: string | null };
};

/** AI가 잘못 알고 있는 우리 병원 정보 (지금은 위치) */
export type LocationCheck = {
  /** 네이버 플레이스로 확인한 실제 위치. 확인하지 못했으면 null */
  actual: {
    address: string;
    roadAddress: string;
    gu: string | null;
    dong: string | null;
    /** 네이버 플레이스 좌표 (홈페이지 구조화 데이터의 geo에 쓴다) */
    lat?: number | null;
    lng?: number | null;
  } | null;
  /** 우리 병원 위치를 말한 답변 수 */
  mentions: number;
  /** 틀린 위치를 말한 답변 수 */
  wrong: number;
  claims: LocationClaim[];
};

export type ContentPlan = {
  /** 처방을 만든 방식의 버전 (바뀌면 저장된 처방을 새로 만든다) */
  version?: number;
  /** AI가 잘못 알고 있는 우리 병원 위치 */
  locationCheck?: LocationCheck | null;
  generatedAt: string;
  /** 이 처방의 근거가 된 가장 최근 실행 */
  runId: string | null;
  items: ContentPrescription[];
  /** 처방할 질문이 없을 때 등의 안내 */
  note: string | null;
};

export type TrendPoint = {
  runId: string;
  createdAt: string;
  /** AI별 노출률(%). 그 실행에서 측정하지 않은 AI는 키가 없다. */
  rates: Partial<Record<Provider, number>>;
  /** AI별 노출 횟수/측정 횟수 (오차범위·유의성 계산용) */
  counts: Partial<Record<Provider, ExposureTally>>;
  overallRate: number | null;
  overall: ExposureTally;
  /** 측정 조건 요약 (질문 방식·모델·반복 횟수) */
  condition: string | null;
  /** 직전 실행과 측정 조건이 달라졌으면 true — 그래프에 표시해 수치 단절을 알린다 */
  conditionChanged: boolean;
};

export type AppUser = {
  id: string;
  username: string;
  isAdmin: boolean;
  createdAt: string;
  clients: { id: string; name: string }[];
};

export type AppUserInput = {
  username: string;
  password: string;
  isAdmin: boolean;
  clientIds: string[];
};

/** 홈페이지 분석 한 번의 점수 기록 (점수 변화 추적용) */
export type SiteAuditHistoryEntry = {
  id: string;
  createdAt: string;
  url: string;
  score: number;
  grade: string;
  axes: { axis: "seo" | "aeo" | "geo" | "naver"; score: number }[];
  passed: number;
  total: number;
  checks: { id: string; name: string; status: "pass" | "warn" | "fail"; axis: "seo" | "aeo" | "geo" | "naver" }[];
};

/** 검색 수요(네이버 월간 검색량)를 반영한 AI 추천 확률 */
export type DemandSummary = {
  /** 네이버 검색광고 API 키가 설정돼 있는지 */
  configured: boolean;
  /** 검색량 가중 AI 추천 확률(%). 검색량을 아는 질문이 없으면 null */
  weightedRate: number | null;
  totalVolume: number;
  items: {
    keywordId: string;
    text: string;
    searchKeyword: string | null;
    volume: number | null;
    volumeNote: string | null;
    hits: number;
    total: number;
    rate: number | null;
  }[];
};

/** 질문이 다루는 질환 하나의 환자 수 추이(심평원)와 우리 노출 */
export type DiseaseTrendItem = {
  /** KCD 3단 코드(예: M51) */
  code: string;
  name: string;
  keywords: { id: string; text: string }[];
  /** 연도별 환자 수. region은 병원이 있는 시·도 */
  years: { year: number; national: number | null; region: number | null }[];
  latestYear: number | null;
  nationalLatest: number | null;
  regionLatest: number | null;
  /** 첫 해 → 마지막 해 환자 수 변화(지역 기준, 지역을 모르면 전국) */
  change: { from: number; to: number; pct: number } | null;
  /** 마지막 해 의료기관 종별 환자 비중(%) {"의원급": 73, ...} (전국) */
  gradeShares: Record<string, number> | null;
  /** 마지막 해 여성 비중(%)과 가장 많은 연령대 (전국) */
  femalePct: number | null;
  topAge: string | null;
  /** 관련 질문들의 네이버 월간 검색량 합 */
  volume: number | null;
  /**
   * 검색어(질문)별 검색량. volume은 최근 30일, monthly는 월별 추정(데이터랩 비율 × 최근 30일, 못 구하면 null).
   * "안산허리디스크"(지역 병원 찾기)와 "디스크내장증"(전국 정보 검색)처럼 성격이 달라 합치지 않고 따로 보여 준다.
   */
  keywordSearch?: { id: string; text: string; volume: number | null; monthly: { month: string; count: number }[] | null }[];
  /**
   * 질문에서 지역명·일반어를 뺀 질환 검색어("덕양구 항문가려움" → "항문가려움")의 검색량과 월별 추정.
   * 지역이 붙은 질문은 검색량이 너무 적어(월 10회) 질환 수요를 볼 수 없어서 따로 센다(lib/disease/searchTerms.ts).
   */
  searchTerms?: {
    term: string;
    volume: number | null;
    approx: boolean;
    monthly: { month: string; count: number }[] | null;
    /** 이 검색어를 뽑아낸 질문들 */
    questions: string[];
  }[];
  /** 네이버 연관 검색어 중 같은 질환에 해당하는 것(검색량 순) */
  related?: { keyword: string; volume: number; approx: boolean; regional: boolean; monitored: boolean }[];
  /** 관련 질문들의 AI 추천 (대표 수치와 같은 기준) */
  hits: number;
  total: number;
  rate: number | null;
  /** 환자는 늘었는데 AI 추천이 낮은 질환 */
  growingButLow: boolean;
};

/**
 * AI 노출현황 맨 위 요약. 마케터가 들어오자마자 "지금 어떤지·누구한테 지는지·뭘 할지"를 보게 한다.
 * 숫자는 모두 대표 수치와 같은 기준(최근 8주·지금 측정 방식, lib/basis.ts).
 */
export type ClientSummary = {
  /** 집계에 넣은 측정 횟수·기간 */
  runDays: number;
  windowDays: number;
  /** 'AI 전체' 추천 확률(합계에 넣는 AI만) */
  overall: ExposureTally;
  byProvider: Partial<Record<Provider, ExposureTally>>;
  /** 최근 4주 ↔ 그 전 4주. 두 기간 모두 잰 AI만 비교한다(새로 넣은 AI가 끼면 숫자가 튄다). 비교할 게 없으면 null */
  change: { now: number; before: number; providers: Provider[] } | null;
  /** 위 변화를 질문별·경쟁 병원별로 풀어 본 것(lib/changeBreakdown.ts). 비교할 게 없으면 null */
  changeDetail: ChangeBreakdown | null;
  /** 경쟁 병원 사이 우리 순위(AI별 '답변 100번 중 몇 번'의 평균으로) */
  rank: { position: number; of: number; selfRate: number | null; leader: { name: string; rate: number | null } | null } | null;
  /** 순위표 위쪽(상위 5곳, 우리가 그 밖이면 우리 줄을 덧붙임). 요약 화면의 막대 목록에 쓴다 */
  ranking: { position: number; name: string; rate: number | null; isSelf: boolean }[];
  /** 질문별 최근 8주 추천 횟수(키: keyword id). 실행 하나만 보는 카드 옆에 같이 보여 준다 */
  keywords: Record<string, ExposureTally>;
  /** 지금 먼저 할 일(저장된 콘텐츠 처방·위치 오류에서). 없으면 null */
  action: { kind: "location" | "content"; title: string; detail: string | null } | null;
  /** AI가 말한 우리 병원 위치 확인(저장된 처방에서). 예전엔 PDF에만 있어 화면에서 못 봤다 */
  locationCheck: LocationCheck | null;
};

/** 왜 경쟁 병원이 더 추천되나(lib/rivalReasons.ts): 병원 하나가 답변에서 어떻게 소개되는지 */
export type RivalIntro = {
  name: string;
  isSelf: boolean;
  /** 소개 문장을 찾은 답변 수 */
  mentions: number;
  /** 그중 다른 병원과 한 줄에 묶여 나온 답변 수 ("A병원 / B병원 / C병원 등") */
  grouped: number;
  /** 소개 문장에 자주 붙는 말 */
  terms: {
    term: string;
    count: number;
    /** 다른 병원보다 뚜렷이 더 자주 붙는 말인지 */
    distinct: boolean;
    /** 같은 말이 절반 이상 붙는 다른 병원 */
    sharedWith: string[];
  }[];
  /** 대표 소개 문장 */
  quote: string | null;
};

export type RivalReasons = {
  /** 계산에 쓴 답변 수 */
  answers: number;
  /** AI별: 우리 홈페이지를 읽은 답변 / 읽지 않은 답변에서 우리가 추천된 횟수. 비교할 만큼 답변이 있는 AI만 */
  citation: { provider: string; cited: ExposureTally; uncited: ExposureTally; uncertain: boolean }[];
  /** AI별: 검색 없이 답한 답변 수와 그중 병원 이름이 나온 수 */
  noSearch: { provider: string; total: number; noSearch: number; named: number }[];
  /** 우리가 빠진 답변에서 AI가 읽은 사이트 */
  missSources: { host: string; count: number }[];
  missAnswers: number;
  intros: RivalIntro[];
  findings: string[];
  actions: string[];
};

/**
 * AI 평판 확인(lib/brandCheck.ts): 병원 이름으로 물었을 때의 답.
 * 추천 확률 측정과는 따로 쌓는다(024). 이름 질문은 늘 병원이 언급돼 추천 확률에 섞으면 수치가 부풀려진다.
 */
export type BrandQuestionKey = "intro" | "info" | "doctors" | "reputation" | "cost" | "compare";

export type BrandQuestion = { key: BrandQuestionKey; label: string; text: string };

/** 답변 한 개에서 읽어 낸 내용. 답변에 적힌 것만 담는다(없으면 null·빈 목록) */
export type BrandAnalysis = {
  /** 이 병원을 알고 구체적으로 답했는지. no = 정보를 못 찾았다고 하거나 일반론만 말함 */
  knows: "yes" | "partial" | "no";
  /** 우리 병원 대신 이름이 비슷한 다른 병원·다른 지점을 설명했으면 그 이름 */
  confusedWith: string | null;
  /**
   * 우리 병원은 맞게 설명하고 "이름이 비슷한 OO와 헷갈리지 마세요"처럼 따로 짚은 다른 곳.
   * 틀린 답은 아니지만 환자가 헷갈릴 수 있는 이름이 있다는 뜻이라 따로 보여 준다(2판부터. 1판 결과에는 없다)
   */
  similarNames?: string[];
  /** 한 문장 요약 */
  summary: string;
  address: string | null;
  phone: string | null;
  hours: string | null;
  departments: string[];
  doctors: string[];
  positives: string[];
  negatives: string[];
  /** 비교 질문에서 어느 쪽을 더 권했는지. 경우를 나눠 각각 권했으면 neutral. 비교 질문이 아니면 none */
  verdict: "ours" | "rival" | "neutral" | "none";
  /** 비교 질문에서 우리 병원 / 경쟁 병원을 권한 경우(2판부터) */
  oursWhen?: string[];
  rivalWhen?: string[];
};

export type BrandAnswer = {
  questionKey: BrandQuestionKey;
  provider: Provider;
  text: string;
  sources: Source[];
  /** AI가 실제로 웹 검색을 했는지 */
  searched: boolean;
  /** 답변 분석에 실패했으면 null(원문은 그대로 볼 수 있다) */
  analysis: BrandAnalysis | null;
};

export type BrandCheck = {
  version: number;
  createdAt: string;
  /** 비교 질문에 쓴 경쟁 병원(최근 측정에서 가장 자주 추천된 곳). 측정 기록이 없으면 null */
  rival: string | null;
  questions: BrandQuestion[];
  answers: BrandAnswer[];
  /** 답변에 나온 우리 병원 위치를 네이버 플레이스와 비교한 결과 */
  locationCheck: LocationCheck | null;
  /** 묻지 못한 AI 등 알림 */
  warnings: string[];
  costUsd: number | null;
};

export type BrandCheckState = {
  /** false면 저장 표(024)가 아직 없어 쓸 수 없다 */
  ready: boolean;
  latest: BrandCheck | null;
};

/** 한 기간의 추천 횟수와 AI별 비율을 같은 무게로 평균한 추천 확률 */
export type PeriodRate = ExposureTally & { rate: number };

/** '지난 4주 대비'가 왜 변했는지: 어느 질문에서, 어느 병원 대신 (lib/changeBreakdown.ts) */
export type ChangeBreakdown = {
  /** 비교한 AI(두 기간 모두 잰 AI만) */
  providers: Provider[];
  before: PeriodRate & { runDays: number };
  now: PeriodRate & { runDays: number };
  /** 측정 수가 적어 우연히 생긴 차이일 수 있는지 */
  uncertain: boolean;
  /** 질문별 변화. 많이 떨어진 질문부터. 한쪽 기간에만 잰 질문은 그쪽이 null */
  questions: {
    keywordId: string;
    text: string;
    before: PeriodRate | null;
    now: PeriodRate | null;
    diff: number | null;
    /** 답변 수가 적어 한두 번 차이로 크게 움직이는 질문 */
    few: boolean;
  }[];
  /** 질문 구성이 달라졌을 때만: 두 기간 모두 잰 질문만으로 다시 계산한 추천 확률 */
  sameQuestions: { before: number; now: number } | null;
  /** 최근 4주에 우리가 빠진 답변 수와, 그 답변들에 대신 나온 병원(많이 나온 순). before·now는 그 병원의 기간별 추천 확률 */
  instead: { answers: number; hospitals: { name: string; count: number; before: number | null; now: number | null }[] };
  /** 같은 기간 10%p 넘게 더 자주 추천된 병원 */
  risers: { name: string; before: number; now: number; diff: number }[];
  /** AI가 검색하지 않고 답한 답변 수(검색 여부를 기록한 답변 중). mentionedWhenSkipped는 최근 4주에 그렇게 답한 것 중 우리가 나온 수 */
  searchSkipped: { before: ExposureTally; now: ExposureTally; mentionedWhenSkipped: ExposureTally } | null;
  /** 우리 홈페이지가 출처로 쓰인 답변 수(출처가 붙은 답변 중) */
  ownCitation: { before: ExposureTally; now: ExposureTally } | null;
};

/**
 * 예전 측정 리포트 요약(메일에 남은 수치 그대로). 지금 측정과 방식이 달라 참고용으로만 보여준다.
 * 어떤 계산(대표 수치·추이·리포트)에도 쓰지 않는다. 이유는 supabase/migrations/023.
 */
export type ReferenceReport = {
  id: string;
  period_start: string;
  period_end: string;
  source: string;
  method_note: string | null;
  overall: { count: number; total: number } | null;
  by_provider: Partial<Record<string, { count: number; total: number }>> | null;
  daily: { date: string; rates: Partial<Record<string, number | null>>; overall: number | null }[] | null;
  competitors: { name: string; counts: Partial<Record<string, number>>; total: number }[] | null;
  note: string | null;
};

export type DiseaseTrendSummary = {
  /** 심평원 질병정보 키가 있는지 */
  configured: boolean;
  warning: string | null;
  /** 병원이 있는 시·도(심평원 지역 이름) */
  region: string | null;
  /** 우리 병원의 종별 칸("병원급" 등). 심평원 병원정보로 알아낸다 */
  ownGrade: string | null;
  items: DiseaseTrendItem[];
  /** 한 질병으로 볼 수 없는 질문(진료과·시술명) */
  nonDisease: { id: string; text: string }[];
  /** 아직 질병코드를 정하지 못한 질문 */
  pending: { id: string; text: string }[];
  /** 월별 검색량을 못 가져온 이유(데이터랩 미등록 등). 정상이면 null */
  searchTrendNote?: string | null;
  /** 연관 검색어를 못 가져온 이유. 정상이면 null */
  relatedNote?: string | null;
  /** 병원이 있는 시·구와 시·도 인구 중 비율. 시·구 환자 수 '추정'(시·도 환자 수 × 비율)에 쓴다(lib/disease/population.ts) */
  localAreas?: { name: string; population: number; share: number }[];
  populationBasis?: string;
};

/** 질문 추천: 네이버 연관 키워드 */
export type KeywordIdea = {
  keyword: string;
  volume: number;
  approx: boolean;
  competition: string | null;
  /** 우리 병원 이름이 들어간 검색어 */
  brand: boolean;
  /** 경쟁 병원 이름이 들어간 검색어 */
  competitorBrand: string | null;
};

/** 한 번의 실행에서 같은 질문으로 본 네이버 노출 */
export type NaverResult = {
  id: string;
  run_id: string;
  keyword_id: string | null;
  search_keyword: string;
  local_rank: number | null;
  local_total: number;
  blog_rank: number | null;
  blog_own_count: number;
  blog_mention_count: number;
  blog_total: number;
  web_rank: number | null;
  web_total: number;
  top_local: { title: string; address: string; ours: boolean }[];
  top_blogs: { title: string; link: string; blogger: string; own: boolean; mentions: boolean }[];
  created_at: string;
};
