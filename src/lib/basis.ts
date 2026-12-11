/**
 * 대표 수치(AI 추천 확률·점유율·경쟁 병원 빈도·검색 수요 반영 확률)를 어떤 결과로 계산할지 정한다.
 *
 * 예전에는 첫 측정부터 지금까지의 결과를 전부 합쳤다. 그런데 그 안에는 지금과 측정 방식이 다른 결과가
 * 섞여 있었다(9월 '추천 목록 형식' 질문, 10월 gpt-5.4-mini). 2026-12 확인 결과 누적 수치가 지금 방식보다
 * ChatGPT를 15~29%p 낮게 보여 줬다(이음이비인후과 누적 10% ↔ 최근 4회 39%).
 * 그래서 대표 수치는 '지금 측정 방식'으로 잰 '최근 기간' 결과만 쓴다. 추이 그래프는 그대로 전체를 보여 준다.
 *
 * - 지금 측정 방식: AI별로 가장 최근에 쓴 모델, 그리고 가장 최근 실행의 질문 방식(자연 질문/목록 형식)
 * - 최근 기간: BASIS_WINDOW_DAYS(기본 56일). 2주 주기면 4회, 1주 주기면 8회 측정이 들어간다.
 *   한 번 측정은 질문당 3회뿐이라 들쭉날쭉하므로 몇 회를 합쳐야 숫자가 안정된다.
 * - 기간 안에 같은 방식 결과가 없으면(측정을 쉬었던 병원) 같은 방식의 마지막 4개 실행일을 쓴다.
 */

export const DEFAULT_BASIS_WINDOW_DAYS = 56;
const FALLBACK_RUN_DATES = 4;

export function basisWindowDays(): number {
  const raw = Number(process.env.BASIS_WINDOW_DAYS);
  return Number.isFinite(raw) && raw >= 7 ? Math.round(raw) : DEFAULT_BASIS_WINDOW_DAYS;
}

type BasisRow = { run_id: string; provider: string; model: string | null; created_at: string; sample_index?: number | null };
type BasisRun = { id: string; created_at: string; query_mode?: string | null; samples?: number | null };

export type Basis = {
  /** 집계에 넣은 가장 이른 실행 시각 (없으면 null) */
  since: string | null;
  /** 집계 기간(일) */
  windowDays: number;
  /** false면 기간 안에 측정이 없어 같은 방식의 마지막 실행들로 대신 집계했다 */
  withinWindow: boolean;
  /** 집계에 넣은 실행일 수 (같은 날 여러 번은 하루) */
  runDays: number;
  /** 측정 방식이 달라 뺀 결과 수 */
  excludedOtherMethod: number;
  /** AI별 기준 모델 */
  models: Record<string, string>;
};

export function currentBasisRows<T extends BasisRow>(
  rows: T[],
  runs: BasisRun[],
  { now = Date.now(), windowDays = basisWindowDays() }: { now?: number; windowDays?: number } = {}
): { rows: T[]; basis: Basis } {
  const runById = new Map(runs.map((r) => [r.id, r]));
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));

  // AI별 가장 최근 모델
  const models: Record<string, string> = {};
  for (const r of sorted) if (r.model) models[r.provider] = r.model;

  // 결과가 있는 가장 최근 실행의 질문 방식. 016 이전 실행은 방식 기록이 없다(null).
  const latestRun = [...sorted].reverse().map((r) => runById.get(r.run_id)).find(Boolean);
  const mode = latestRun?.query_mode ?? null;

  const sameMethod = sorted.filter((r) => {
    // 예전 MONITOR_MAX_SAMPLES(결과가 갈린 질문만 4·5회째 더 묻기, 2026-12 폐지)로 생긴 추가 답변은 뺀다.
    // 갈린 질문만 더 들어가 있어 합계가 50% 쪽으로 쏠린다. 2026-12-11 확인: 박진영병원 Gemini 대표 수치 46%가
    // 같은 날 실제 Gemini 앱(15번 중 5번)·같은 조건 실험(15번 중 2번)보다 높게 나온 원인 중 하나였다.
    const planned = runById.get(r.run_id)?.samples;
    if (planned && typeof r.sample_index === "number" && r.sample_index >= planned) return false;
    if (r.model && models[r.provider] && r.model !== models[r.provider]) return false;
    if (mode !== null && (runById.get(r.run_id)?.query_mode ?? null) !== mode) return false;
    return true;
  });

  const cutoff = new Date(now - windowDays * 24 * 60 * 60 * 1000).toISOString();
  let picked = sameMethod.filter((r) => r.created_at >= cutoff);
  const withinWindow = picked.length > 0;
  if (!withinWindow && sameMethod.length > 0) {
    const dates = [...new Set(sameMethod.map((r) => r.created_at.slice(0, 10)))].sort().slice(-FALLBACK_RUN_DATES);
    const keep = new Set(dates);
    picked = sameMethod.filter((r) => keep.has(r.created_at.slice(0, 10)));
  }

  return {
    rows: picked,
    basis: {
      since: picked[0]?.created_at ?? null,
      windowDays,
      withinWindow,
      runDays: new Set(picked.map((r) => r.created_at.slice(0, 10))).size,
      excludedOtherMethod: rows.length - sameMethod.length,
      models,
    },
  };
}

/**
 * 화면·리포트에 붙이는 한 줄: "최근 8주 · 4회 측정 · AI 답변 38건".
 * '지금 측정 방식 기준'은 마케터가 읽기 어려워 뺐다(2026-12). 그 설명은 화면의 마우스 올림 안내에 있다.
 */
export function basisLabel(basis: Basis | null | undefined, total: number): string {
  if (!basis || !basis.since) return `AI 답변 ${total}건 기준`;
  if (!basis.withinWindow) return `최근 ${basis.runDays}회 측정 · AI 답변 ${total}건`;
  const weeks = Math.round(basis.windowDays / 7);
  return `최근 ${weeks}주 · ${basis.runDays}회 측정 · AI 답변 ${total}건`;
}
