/**
 * 모니터링 대상 AI 목록. 화면·리포트·이메일·집계가 모두 이 순서와 색을 따른다.
 *
 * 새 AI를 붙일 때는 여기에 한 줄 추가하고, src/lib/ai/registry.ts에 호출 함수를 등록하고,
 * DB의 provider check 제약(supabase/migrations)도 함께 넓혀야 한다(최근: 021).
 */
export const PROVIDERS = ["chatgpt", "gemini", "gemini_maps", "perplexity", "claude"] as const;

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
};

export const PROVIDER_META: Record<Provider, ProviderMeta> = {
  chatgpt: { label: "ChatGPT", color: "#2a78d6", bg: "#eaf2fc", note: "웹 검색 기반(API)" },
  gemini: { label: "Gemini", color: "#1baf7a", bg: "#e8f8f1" },
  /*
   * 2026-12-11 추가. 로그인 안 한 실제 ChatGPT 앱은 병원 질문에 구글 지도 데이터(별점·업종) 카드를 붙여 답하는데,
   * ChatGPT API에는 그 기능이 없어 측정(37%)이 앱(87%)보다 크게 낮았다. Gemini에 구글 지도를 붙여 같은 15개 질문을
   * 물었더니 13번(87%)으로 앱과 질문별 결과까지 모두 같았다. 그래서 '실제 ChatGPT 앱에 가까운 값'으로 함께 잰다.
   */
  gemini_maps: {
    label: "지도 기반 AI",
    color: "#d48806",
    bg: "#fdf4e3",
    note: "구글 지도 데이터로 답하는 AI. 실제 ChatGPT 앱 화면과 가장 비슷함",
    inOverall: false,
  },
  perplexity: { label: "Perplexity", color: "#7c5cd6", bg: "#f1edfb" },
  claude: { label: "Claude", color: "#d97757", bg: "#fbefe9" },
};

/** 'AI 전체' 합계에 넣는 AI인지 */
export function countsInOverall(provider: string): boolean {
  return isProvider(provider) && PROVIDER_META[provider].inOverall !== false;
}

export function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && (PROVIDERS as readonly string[]).includes(value);
}

export function providerLabel(provider: string): string {
  return isProvider(provider) ? PROVIDER_META[provider].label : provider;
}

/** 결과에 실제로 등장한 AI만 표준 순서대로 돌려준다. 측정하지 않은 AI는 화면에 빈 칸으로 띄우지 않는다. */
export function providersIn(items: Iterable<{ provider: string }>): Provider[] {
  const seen = new Set<string>();
  for (const item of items) seen.add(item.provider);
  return PROVIDERS.filter((p) => seen.has(p));
}

/** Partial<Record<Provider, …>>의 키를 표준 순서대로 돌려준다. */
export function providerKeys(record: Partial<Record<Provider, unknown>>): Provider[] {
  return PROVIDERS.filter((p) => record[p] !== undefined);
}
