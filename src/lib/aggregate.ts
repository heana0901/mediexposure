import { countsInOverall, isProvider, type Provider } from "./providers";
import { citesDomain, clientNameVariants, mergeKey, nameKey, sourceHost } from "./nameMatch";
import type {
  CompetitorFrequencyEntry,
  ExposureTally,
  ProviderCounts,
  SelfExposure,
  SourceFrequencyEntry,
  VisibilityMetrics,
} from "./types";

/**
 * 모니터링 결과 집계.
 *
 * 한 질문을 같은 AI에 여러 번(샘플) 물으면 샘플마다 행이 하나씩 쌓인다.
 * 그래서 "노출 행 수 / 전체 행 수"가 곧 노출 확률이 되고, 아래 함수들은
 * 샘플이 1개인 과거 데이터와 여러 개인 새 데이터를 같은 방식으로 다룬다.
 */
type ResultRow = {
  provider: string;
  mentioned: boolean;
  rank?: number | null;
  competitors?: string[] | null;
  sources?: { url: string; title?: string | null }[] | null;
};

function bump(counts: ProviderCounts, provider: Provider) {
  counts[provider] = (counts[provider] ?? 0) + 1;
}

/** AI 전체 합계. 합계에서 빼 둔 AI(providers.ts의 inOverall: false)는 AI별 칸에만 남는다 */
function sumCounts(counts: ProviderCounts): number {
  return Object.entries(counts).reduce((sum, [p, n]) => sum + (countsInOverall(p) ? (n ?? 0) : 0), 0);
}

/** 'AI 전체' 수치에 넣는 결과만 */
export function overallRows<T extends { provider: string }>(rows: T[]): T[] {
  return rows.filter((r) => countsInOverall(r.provider));
}

export function rate(rows: { mentioned: boolean }[]): number | null {
  return rows.length === 0 ? null : Math.round((rows.filter((r) => r.mentioned).length / rows.length) * 100);
}

export function ratesByProvider(rows: ResultRow[]): Partial<Record<Provider, number>> {
  const grouped = new Map<Provider, ResultRow[]>();
  for (const r of rows) {
    if (!isProvider(r.provider)) continue;
    const list = grouped.get(r.provider) ?? [];
    list.push(r);
    grouped.set(r.provider, list);
  }

  const rates: Partial<Record<Provider, number>> = {};
  for (const [provider, list] of grouped) {
    const value = rate(list);
    if (value !== null) rates[provider] = value;
  }
  return rates;
}

/**
 * 경쟁 병원 언급 횟수. "서울이비인후과의원"과 "서울이비인후과"처럼 표기만 다른 이름은
 * 한 병원으로 합치고, 가장 많이 쓰인 표기를 대표 이름으로 보여준다.
 * 우리 병원의 다른 표기가 경쟁 병원으로 섞여 들어온 것도 걸러 낸다.
 */
export function competitorFrequency(
  rows: ResultRow[],
  client?: { name: string; aliases?: string[]; region?: string | null }
): CompetitorFrequencyEntry[] {
  const region = client?.region ?? null;
  const ours = client
    ? new Set(clientNameVariants(client.name, client.aliases ?? []).flatMap((v) => [nameKey(v), mergeKey(v, region)]))
    : new Set<string>();
  const groups = new Map<string, { counts: ProviderCounts; spellings: Map<string, number> }>();
  const answers: ProviderCounts = {};

  for (const r of rows) {
    if (!isProvider(r.provider)) continue;
    bump(answers, r.provider);
    const seenInAnswer = new Set<string>();
    for (const raw of r.competitors ?? []) {
      const name = raw.trim();
      const key = mergeKey(name, region);
      if (!key || ours.has(key) || ours.has(nameKey(name)) || seenInAnswer.has(key)) continue;
      seenInAnswer.add(key);
      const group = groups.get(key) ?? { counts: {}, spellings: new Map<string, number>() };
      bump(group.counts, r.provider);
      group.spellings.set(name, (group.spellings.get(name) ?? 0) + 1);
      groups.set(key, group);
    }
  }

  return Array.from(groups.values())
    .map(({ counts, spellings }) => {
      const ordered = [...spellings.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
      return { name: ordered[0], counts, total: sumCounts(counts), spellings: ordered, ...answerRates(counts, answers) };
    })
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.total - a.total);
}

/**
 * AI별 '답변 100번 중 몇 번'과 그 평균.
 * 순위를 횟수 합으로 매기면 답변이 많은 AI가 순위를 정해 버린다(2026-12-11 박진영병원: 최근 8주
 * ChatGPT 15건·Gemini 90건이라 안산21세기병원 87회 중 77회가 Gemini). AI마다 비율로 바꾼 뒤
 * 같은 무게로 평균 내야 "환자가 ChatGPT·Gemini 어느 쪽을 써도" 얼마나 보이는지가 된다.
 */
export function answerRates(
  counts: ProviderCounts,
  answers: ProviderCounts
): { rates: Partial<Record<Provider, number>>; rate: number | null } {
  const rates: Partial<Record<Provider, number>> = {};
  const inOverall: number[] = [];
  for (const [p, n] of Object.entries(answers)) {
    if (!isProvider(p) || !n) continue;
    const value = ((counts[p] ?? 0) / n) * 100;
    rates[p] = Math.round(value);
    if (countsInOverall(p)) inOverall.push(value);
  }
  const rate = inOverall.length ? Math.round(inOverall.reduce((a, b) => a + b, 0) / inOverall.length) : null;
  return { rates, rate };
}

/** 우리 병원도 경쟁 병원과 같은 식(AI별 비율의 평균)으로 */
export function selfAnswerRates(self: SelfExposure): { rates: Partial<Record<Provider, number>>; rate: number | null } {
  const counts: ProviderCounts = {};
  const answers: ProviderCounts = {};
  for (const [p, t] of Object.entries(self.byProvider)) {
    if (!isProvider(p) || !t) continue;
    counts[p] = t.count;
    answers[p] = t.total;
  }
  return answerRates(counts, answers);
}

/**
 * 노출 여부 외 지표.
 * - 점유율: 답변에 나온 병원 언급 전체(우리 + 경쟁) 중 우리 병원 비중
 * - 1순위 추천: 전체 답변 중 우리 병원이 가장 먼저 언급된 비율
 * - 홈페이지 인용: 출처가 붙은 답변 중 우리 홈페이지가 출처로 쓰인 비율
 * - 추천 답변 중 포함: 병원 이름이 하나라도 나온 답변 중 우리 병원이 들어간 비율.
 *   "디스크내장증"처럼 병원을 묻지 않는 질문엔 AI가 질환 설명만 하는데(박진영병원 답변의 약 14%),
 *   이건 경쟁에서 진 게 아니라 추천 자체가 없던 답이다. 둘을 나눠 봐야 무엇을 고칠지 보인다.
 */
export function visibilityMetrics(rows: ResultRow[], websiteUrl?: string | null): VisibilityMetrics {
  let ours = 0;
  let all = 0;
  let first = 0;
  let withSources = 0;
  let cited = 0;
  let recommending = 0;

  for (const r of overallRows(rows)) {
    const competitorCount = new Set((r.competitors ?? []).map(nameKey)).size;
    all += competitorCount + (r.mentioned ? 1 : 0);
    if (r.mentioned || competitorCount > 0) recommending += 1;
    if (r.mentioned) ours += 1;
    if (r.mentioned && r.rank === 1) first += 1;
    const sources = r.sources ?? [];
    if (sources.length > 0) {
      withSources += 1;
      if (citesDomain(sources, websiteUrl)) cited += 1;
    }
  }

  return {
    shareOfVoice: { count: ours, total: all },
    firstPlace: { count: first, total: overallRows(rows).length },
    ownCitation: { count: cited, total: withSources },
    inRecommendations: { count: ours, total: recommending },
  };
}

export function sourceFrequency(rows: ResultRow[], limit = 10): SourceFrequencyEntry[] {
  const frequency = new Map<string, ProviderCounts>();
  for (const r of rows) {
    if (!isProvider(r.provider)) continue;
    // 한 답변이 같은 도메인을 여러 번 인용해도 1회로 센다. Gemini 출처는 제목에서 도메인을 읽는다.
    const domains = new Set<string>();
    for (const source of r.sources ?? []) {
      const host = sourceHost(source);
      if (host) domains.add(host);
    }
    for (const domain of domains) {
      const counts = frequency.get(domain) ?? {};
      bump(counts, r.provider);
      frequency.set(domain, counts);
    }
  }

  return Array.from(frequency.entries())
    .map(([domain, counts]) => ({ domain, counts, total: sumCounts(counts) }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

export function selfExposure(rows: ResultRow[]): SelfExposure {
  const byProvider: Partial<Record<Provider, ExposureTally>> = {};
  for (const r of rows) {
    if (!isProvider(r.provider)) continue;
    const tally = byProvider[r.provider] ?? { count: 0, total: 0 };
    tally.total += 1;
    if (r.mentioned) tally.count += 1;
    byProvider[r.provider] = tally;
  }

  const overall = overallRows(rows);
  return {
    count: overall.filter((r) => r.mentioned).length,
    total: overall.length,
    byProvider,
  };
}

export const EMPTY_SELF_EXPOSURE: SelfExposure = { count: 0, total: 0, byProvider: {} };
