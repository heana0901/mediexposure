import "server-only";

/**
 * 네이버 데이터랩 검색어 트렌드 — 월별 검색 '비율'(가장 많은 달 = 100).
 *
 * 검색광고 키워드 도구는 최근 30일 검색량 하나만 준다. 담당자가 "월 검색량을 월별로" 보고 싶어 해서
 * (2026-12-11), 데이터랩의 월별 비율을 최근 30일 검색량에 맞춰 늘려 '월별 추정 검색량'을 만든다.
 *   추정(월) = 최근 30일 검색량 × 그 달 비율 ÷ 지난달 비율
 * 데이터랩은 실제 횟수를 주지 않으므로 화면에 '추정'이라고 적는다.
 *
 * 키는 검색 API와 같은 NAVER_SEARCH_CLIENT_ID · NAVER_SEARCH_CLIENT_SECRET.
 * 애플리케이션에 '검색어 트렌드'(API HUB) 또는 '데이터랩(검색어트렌드)'(예전 개발자센터)가 등록돼 있어야 한다.
 * 하루 1,000회 한도라 같은 묶음은 12시간 동안 다시 묻지 않는다.
 */
const ENDPOINTS = [
  {
    name: "NAVER API HUB",
    // API HUB 에서는 서비스 이름이 'search-trend'다(datalab/v1 은 404, 2026-12-11 확인)
    url: "https://naverapihub.apigw.ntruss.com/search-trend/v1/search",
    headers: (id: string, secret: string) => ({ "X-NCP-APIGW-API-KEY-ID": id, "X-NCP-APIGW-API-KEY": secret }),
  },
  {
    name: "네이버 개발자센터",
    url: "https://openapi.naver.com/v1/datalab/search",
    headers: (id: string, secret: string) => ({ "X-Naver-Client-Id": id, "X-Naver-Client-Secret": secret }),
  },
];

/** API HUB 안내는 묶음당 5개(예전 개발자센터는 20개). 작은 쪽에 맞춘다 */
const MAX_KEYWORDS_PER_GROUP = 5;
const CACHE_MS = 12 * 60 * 60 * 1000;

export type TrendGroup = { name: string; keywords: string[] };
export type MonthRatio = { month: string; ratio: number };

const cache = new Map<string, { at: number; value: Map<string, MonthRatio[]> }>();

export function datalabConfigured(): boolean {
  return Boolean(process.env.NAVER_SEARCH_CLIENT_ID?.trim() && process.env.NAVER_SEARCH_CLIENT_SECRET?.trim());
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 이번 달은 아직 안 끝나 비율이 낮게 나오므로 지난달까지만 */
function range(months: number, now = new Date()): { startDate: string; endDate: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)); // 지난달 말일
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (months - 1), 1));
  const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return { startDate: fmt(start), endDate: fmt(end) };
}

async function request(body: object): Promise<{ title: string; data: { period: string; ratio: number }[] }[]> {
  const id = process.env.NAVER_SEARCH_CLIENT_ID!.trim();
  const secret = process.env.NAVER_SEARCH_CLIENT_SECRET!.trim();
  let firstError: Error | null = null;
  for (const endpoint of ENDPOINTS) {
    const res = await fetch(endpoint.url, {
      method: "POST",
      headers: { ...endpoint.headers(id, secret), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { results?: { title: string; data: { period: string; ratio: number }[] }[] };
      return json.results ?? [];
    }
    const text = await res.text().catch(() => "");
    const error = new Error(`${endpoint.name} 데이터랩 오류 (${res.status}) ${text.slice(0, 120)}`);
    firstError ??= error;
    // 인증·권한 거절(이 주소에 데이터랩이 없음)이면 다른 주소로 한 번 더, 그 밖의 오류는 바로 멈춘다
    if (![401, 403, 404].includes(res.status)) throw error;
  }
  throw firstError!;
}

/** 묶음별 월별 비율. 키는 group.name */
export async function fetchMonthlyTrend(groups: TrendGroup[], months = 24): Promise<Map<string, MonthRatio[]>> {
  const usable = groups
    .map((g) => ({ name: g.name, keywords: [...new Set(g.keywords.map((k) => k.trim()).filter(Boolean))].slice(0, MAX_KEYWORDS_PER_GROUP) }))
    .filter((g) => g.keywords.length > 0);
  const { startDate, endDate } = range(months);
  const key = JSON.stringify([startDate, usable]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  // 묶음마다 따로 묻는다. 한 요청에 여러 묶음을 넣으면 전체에서 가장 많은 달이 100이 되어,
  // 검색이 적은 검색어는 비율이 0.x 로 뭉개져 월별 추정이 거칠어진다(검색어별 그래프를 따로 보이면서 바꿈).
  const out = new Map<string, MonthRatio[]>();
  const answers = await Promise.all(
    usable.map((g) =>
      request({ startDate, endDate, timeUnit: "month", keywordGroups: [{ groupName: g.name, keywords: g.keywords }] })
    )
  );
  for (const results of answers) {
    for (const r of results) {
      out.set(
        r.title,
        r.data.map((d) => ({ month: d.period.slice(0, 7), ratio: d.ratio }))
      );
    }
  }
  cache.set(key, { at: Date.now(), value: out });
  return out;
}

/**
 * 비율을 최근 30일 검색량에 맞춰 횟수로 바꾼다. 기준은 마지막 달(지난달).
 * 기준 달 비율이 0이면(검색이 너무 적음) 바꿀 수 없어 null.
 */
export function toMonthlyCounts(ratios: MonthRatio[], recentVolume: number | null): { month: string; count: number }[] | null {
  if (!ratios.length || !recentVolume) return null;
  const ref = ratios[ratios.length - 1].ratio;
  if (!ref) return null;
  return ratios.map((r) => ({ month: r.month, count: Math.round((recentVolume * r.ratio) / ref) }));
}
