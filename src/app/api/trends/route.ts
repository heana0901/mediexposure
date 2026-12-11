import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";
import { overallRows, rate, ratesByProvider, selfExposure } from "@/lib/aggregate";
import { fetchClientResults } from "@/lib/clientResults";
import { PROVIDER_META, isProvider, type Provider } from "@/lib/providers";
import type { TrendPoint } from "@/lib/types";

type RunRow = {
  id: string;
  created_at: string;
  query_mode?: string | null;
  samples?: number | null;
  spread_visits?: number | null;
  completed_at?: string | null;
};
type ResultRow = {
  run_id: string;
  keyword_id: string | null;
  provider: string;
  mentioned: boolean;
  model: string | null;
};

const MODE_LABEL: Record<string, string> = { natural: "자연 질문", list: "형식 지시", unknown: "질문 방식 기록 전" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const clientId = searchParams.get("clientId");
  if (!clientId) {
    return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  }

  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();

  // * 로 읽으면 측정 조건 컬럼(016)이 있을 때만 query_mode·samples가 따라온다
  const runsQuery = await supabase
    .from("monitoring_runs")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at", { ascending: true });
  if (runsQuery.error) {
    return NextResponse.json({ error: runsQuery.error.message }, { status: 500 });
  }
  // 며칠에 나눠 묻는 중인 실행은 회차가 다 모이기 전이라 점으로 찍지 않는다(1회차만으로는 들쭉날쭉하다)
  const runs = ((runsQuery.data ?? []) as RunRow[]).filter((r) => !(r.spread_visits && !r.completed_at));

  if (runs.length === 0) {
    return NextResponse.json([]);
  }

  let results: ResultRow[];
  try {
    results = await fetchClientResults<ResultRow>(
      supabase,
      clientId,
      "id, run_id, keyword_id, provider, mentioned, model, created_at"
    );
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }

  const resultsByRun = new Map<string, ResultRow[]>();
  for (const r of results) {
    const list = resultsByRun.get(r.run_id) ?? [];
    list.push(r);
    resultsByRun.set(r.run_id, list);
  }

  // 측정 조건이 바뀐 실행을 찾는다. 한 AI가 그 회에만 빠진 건 조건 변경으로 보지 않도록
  // AI별 마지막 모델을 이어서 기억하고, 둘 다 측정한 AI끼리만 모델을 비교한다.
  const lastModel = new Map<Provider, string>();
  let lastMode: string | null = null;
  let lastSamples: number | null = null;
  let seenAny = false;

  const trends: TrendPoint[] = runs.map((run) => {
    const runResults = resultsByRun.get(run.id) ?? [];
    const tally = selfExposure(runResults);

    // 016 이전 실행은 질문 방식이 기록되지 않았다. 반복 횟수는 질문·AI별 답변 수로 알 수 있다.
    const mode = run.query_mode ?? "unknown";
    const perQuestion = new Map<string, number>();
    for (const r of runResults) {
      const key = `${r.keyword_id}|${r.provider}`;
      perQuestion.set(key, (perQuestion.get(key) ?? 0) + 1);
    }
    const samples = run.samples ?? Math.max(1, ...perQuestion.values());
    const models = new Map<Provider, string>();
    for (const r of runResults) if (isProvider(r.provider) && r.model) models.set(r.provider, r.model);

    let conditionChanged = false;
    if (runResults.length > 0) {
      if (seenAny) {
        conditionChanged =
          mode !== lastMode ||
          samples !== lastSamples ||
          [...models].some(([p, m]) => lastModel.has(p) && lastModel.get(p) !== m) ||
          // 처음 측정하는 AI가 생긴 회(예: 2026-12 지도 기반 AI 추가)도 조건 변경으로 표시한다
          [...models.keys()].some((p) => !lastModel.has(p));
      }
      seenAny = true;
      lastMode = mode;
      lastSamples = samples;
      for (const [p, m] of models) lastModel.set(p, m);
    }

    const condition = runResults.length
      ? [
          MODE_LABEL[mode] ?? mode,
          `질문당 ${samples}회`,
          [...models].map(([p, m]) => `${PROVIDER_META[p].label} ${m}`).join(", "),
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

    return {
      runId: run.id,
      createdAt: run.created_at,
      rates: ratesByProvider(runResults),
      counts: tally.byProvider,
      overallRate: rate(overallRows(runResults)),
      overall: { count: tally.count, total: tally.total },
      condition,
      conditionChanged,
    };
  });

  return NextResponse.json(trends);
}
