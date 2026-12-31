/**
 * 모니터링 대상 AI 목록. 화면·리포트·이메일·집계가 모두 이 순서와 색을 따른다.
 *
 * 새 AI를 붙일 때는 여기에 한 줄 추가하고, src/lib/ai/registry.ts에 호출 함수를 등록하고,
 * DB의 provider check 제약(supabase/migrations)도 함께 넓혀야 한다(최근: 021).
 */
// 화면 순서도 이 순서를 따른다. 'ChatGPT'(실제 앱 기준 = gemini_maps)를 맨 앞에 둔다.
export const PROVIDERS = ["gemini_maps", "gemini", "chatgpt", "perplexity", "claude"] as const;

export type Provider = (typeof PROVIDERS)[number];

type ProviderMeta = {
  label: string;
  color: string;
  bg: string;
  /** 화면에 붙이는 한 줄 설명(없으면 이름만) */
  note?: string;
  /**
   * false면 'AI 전체' 합계(추천 확률·점유율·경쟁 병원 빈도 등)에 넣지 않고 AI별 칸에만 보여 준다.
   * 새로 붙인 측정을 합계에 바로 넣으면, 예전 측정에는 그 AI가 없어 합계가 서서히 올라가
   * 실제로 나아진 것처럼 보이기 때문이다.
   */
  inOverall?: boolean;
  /**
   * true면 화면·리포트 어디에도 보이지 않고, 기본으로 측정하지도 않는다(MONITOR_PROVIDERS에 직접 적으면 측정).
   * 예전 결과는 DB에 그대로 남는다.
   */
  hidden?: boolean;
};

/*
 * 화면에는 'ChatGPT · Gemini' 두 가지만 보인다(2026-12-11, 담당자 요청: "실제 비회원 환자가 검색했을 때 보이는 노출").
 *
 * - ChatGPT 칸 = gemini_maps 측정값.
 *   로그인 안 한 실제 ChatGPT 앱은 병원 질문에 구글 지도 데이터(별점·업종) 카드를 붙여 답하는데, ChatGPT API에는 그 기능이 없어
 *   API 측정(37%)이 앱(87%)보다 크게 낮았다. Gemini에 구글 지도를 붙여 같은 15개 질문을 물었더니 13번(87%)으로
 *   앱과 질문별 결과까지 같았다. 그래서 'ChatGPT(실제 앱 기준)' 값으로 이걸 쓴다. API 이름(provider)은 DB 호환 때문에 그대로 둔다.
 * - ChatGPT API 측정(chatgpt)은 실제 앱과 차이가 커 숨기고 더 재지 않는다. 예전 결과는 DB에 남아 있다.
 * - 리포트·화면에서 이 값이 ChatGPT를 직접 부른 게 아니라는 점은 note와 측정 방법 문구로 밝힌다.
 */
export const PROVIDER_META: Record<Provider, ProviderMeta> = {
  gemini_maps: {
    label: "ChatGPT",
    color: "#2a78d6",
    bg: "#eaf2fc",
    note: "로그인 안 한 실제 ChatGPT 앱 기준. 앱처럼 구글 지도 데이터로 답하게 해 잰 값(질문 15개 중 13개가 실제 앱과 같은 결과)",
  },
  gemini: { label: "Gemini", color: "#1baf7a", bg: "#e8f8f1" },
  chatgpt: {
    label: "ChatGPT(API)",
    color: "#9aa4b2",
    bg: "#f1f3f6",
    note: "웹 검색만 하는 API 측정. 실제 앱과 차이가 커 2026-12-11부터 쓰지 않음",
    inOverall: false,
    hidden: true,
  },
  /*
   * Perplexity는 'AI 전체' 합계에 넣지 않고 자기 칸에만 보여 준다(2026-12-31).
   * - 예전 측정에는 Perplexity가 없어서, 합계에 넣으면 병원이 한 일과 상관없이 합계가 달라져 보인다.
   * - API 답변이 실제 Perplexity 앱과 같은지 아직 비교하지 않았다. ChatGPT는 API(37%)와 앱(87%)이 크게 달랐다.
   *   질문 15개쯤을 앱과 비교해 믿을 만하면 inOverall을 지워 합계에 넣는다.
   */
  perplexity: {
    label: "Perplexity",
    color: "#7c5cd6",
    bg: "#f1edfb",
    note: "Perplexity API로 잰 값. 실제 앱과 같은지 확인 전이라 'AI 전체' 합계에는 넣지 않음",
    inOverall: false,
  },
  claude: { label: "Claude", color: "#d97757", bg: "#fbefe9" },
};

/** 'AI 전체' 합계에 넣는 AI인지 */
export function countsInOverall(provider: string): boolean {
  return isProvider(provider) && PROVIDER_META[provider].inOverall !== false && !PROVIDER_META[provider].hidden;
}

/** 화면·리포트에 보여 주는 AI인지 */
export function isShown(provider: string): boolean {
  return isProvider(provider) && !PROVIDER_META[provider].hidden;
}

/** 화면에 보여 주는 AI 목록(표준 순서) */
export const SHOWN_PROVIDERS: Provider[] = PROVIDERS.filter((p) => !PROVIDER_META[p].hidden);

export function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && (PROVIDERS as readonly string[]).includes(value);
}

export function providerLabel(provider: string): string {
  return isProvider(provider) ? PROVIDER_META[provider].label : provider;
}

/**
 * 결과에 실제로 등장한 AI만 표준 순서대로 돌려준다. 측정하지 않은 AI는 화면에 빈 칸으로 띄우지 않는다.
 * 숨긴 AI(hidden)는 빠진다 — 이 함수는 화면·리포트 열을 정하는 데 쓴다.
 */
export function providersIn(items: Iterable<{ provider: string }>): Provider[] {
  const seen = new Set<string>();
  for (const item of items) seen.add(item.provider);
  return SHOWN_PROVIDERS.filter((p) => seen.has(p));
}

/** Partial<Record<Provider, …>>의 키를 표준 순서대로 돌려준다(숨긴 AI 제외). */
export function providerKeys(record: Partial<Record<Provider, unknown>>): Provider[] {
  return SHOWN_PROVIDERS.filter((p) => record[p] !== undefined);
}
