import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";
import { AGGREGATE_COLUMNS, fetchClientResults, type AggregateRow } from "@/lib/clientResults";
import { currentBasisRows } from "@/lib/basis";
import { answerRates, competitorFrequency, selfAnswerRates, selfExposure } from "@/lib/aggregate";
import { changeBreakdown } from "@/lib/changeBreakdown";
import { getContentPlan } from "@/lib/contentPlan";
import { countsInOverall, isProvider, type Provider } from "@/lib/providers";
import type { ClientSummary, ExposureTally, ProviderCounts } from "@/lib/types";

/**
 * AI 노출현황 맨 위 요약 카드.
 * 2026-12 마케터 관점 점검에서 "첫 화면이 질문 설정부터 나와 지금 어떤지 알 수 없다"는 문제로 만들었다.
 * 무거운 일(네이버 갱신·심평원 확인·처방 새로 만들기)은 하지 않는다. 처방은 저장된 것만 읽는다.
 */
const HALF_MS = 28 * 24 * 60 * 60 * 1000;

// '왜 변했나' 칸에 쓰는 두 칸을 더 읽는다: 질문 문구 사본(지운 질문도 이름이 남는다)·검색 여부
const SUMMARY_COLUMNS = `${AGGREGATE_COLUMNS}, keyword_text, searched`;
type SummaryRow = AggregateRow & { keyword_text: string | null; searched: boolean | null };

function tallyByProvider(rows: { provider: string; mentioned: boolean }[]) {
  const counts: ProviderCounts = {};
  const answers: ProviderCounts = {};
  for (const r of rows) {
    if (!isProvider(r.provider)) continue;
    answers[r.provider] = (answers[r.provider] ?? 0) + 1;
    if (r.mentioned) counts[r.provider] = (counts[r.provider] ?? 0) + 1;
  }
  return { counts, answers };
}

export async function GET(request: Request) {
  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();
  const [{ data: client }, results, { data: runs }] = await Promise.all([
    supabase.from("clients").select("*").eq("id", clientId).maybeSingle(),
    fetchClientResults<SummaryRow>(supabase, clientId, SUMMARY_COLUMNS).catch(() => [] as SummaryRow[]),
    supabase.from("monitoring_runs").select("*").eq("client_id", clientId),
  ]);
  if (!client) return NextResponse.json({ error: "클라이언트를 찾을 수 없습니다." }, { status: 404 });

  const { rows, basis } = currentBasisRows(results, runs ?? []);
  const self = selfExposure(rows);

  // 최근 4주 ↔ 그 전 4주: 두 기간 모두 잰 AI만, AI별 비율을 같은 무게로 평균
  let change: ClientSummary["change"] = null;
  let changeDetail: ClientSummary["changeDetail"] = null;
  const cut = new Date(Date.now() - HALF_MS).toISOString();
  const now = tallyByProvider(rows.filter((r) => r.created_at >= cut));
  const before = tallyByProvider(rows.filter((r) => r.created_at < cut));
  const shared = (Object.keys(now.answers) as Provider[]).filter((p) => countsInOverall(p) && before.answers[p]);
  if (shared.length) {
    const pick = (t: { counts: ProviderCounts; answers: ProviderCounts }) =>
      answerRates(
        Object.fromEntries(shared.map((p) => [p, t.counts[p] ?? 0])),
        Object.fromEntries(shared.map((p) => [p, t.answers[p] ?? 0]))
      ).rate;
    const a = pick(now);
    const b = pick(before);
    if (a !== null && b !== null) {
      change = { now: a, before: b, providers: shared };
      // 설명 칸 계산이 실패해도 요약 카드(숫자)는 그대로 나와야 한다
      try {
        changeDetail = changeBreakdown(rows, {
          cut,
          providers: shared,
          client: {
            name: client.name,
            aliases: Array.isArray(client.aliases) ? client.aliases : [],
            region: client.region,
            website_url: client.website_url,
          },
        });
      } catch (error) {
        console.error("[summary] changeBreakdown 실패", error);
      }
    }
  }

  // 경쟁 병원 사이 우리 순위
  const aliases: string[] = Array.isArray(client.aliases) ? client.aliases : [];
  const rivals = competitorFrequency(rows, { name: client.name, aliases, region: client.region });
  const selfRate = selfAnswerRates(self).rate;
  let rank: ClientSummary["rank"] = null;
  let ranking: ClientSummary["ranking"] = [];
  if (rows.length) {
    const ahead = rivals.filter((c) => (c.rate ?? -1) > (selfRate ?? -1)).length;
    const leader = rivals[0] && (rivals[0].rate ?? -1) > (selfRate ?? -1) ? { name: rivals[0].name, rate: rivals[0].rate ?? null } : null;
    rank = { position: ahead + 1, of: rivals.length + 1, selfRate, leader };
    // 같은 비율이면 우리 병원을 앞에(경쟁분석 화면 순위표와 같은 규칙)
    const all = [
      ...rivals.slice(0, ahead).map((c) => ({ name: c.name, rate: c.rate ?? null, isSelf: false })),
      { name: client.name, rate: selfRate, isSelf: true },
      ...rivals.slice(ahead).map((c) => ({ name: c.name, rate: c.rate ?? null, isSelf: false })),
    ].map((r, i) => ({ ...r, position: i + 1 }));
    ranking = [...all.slice(0, 5), ...all.slice(5).filter((r) => r.isSelf)];
  }

  // 질문별 최근 8주
  const keywords: Record<string, ExposureTally> = {};
  for (const r of rows) {
    if (!r.keyword_id || !countsInOverall(r.provider)) continue;
    const t = (keywords[r.keyword_id] ??= { count: 0, total: 0 });
    t.total += 1;
    if (r.mentioned) t.count += 1;
  }

  // 먼저 할 일: 위치 오류가 있으면 그것부터(환자가 엉뚱한 곳으로 찾아간다), 없으면 처방 1번
  let action: ClientSummary["action"] = null;
  const plan = await getContentPlan(supabase, client, { generate: false }).catch(() => null);
  if (plan?.locationCheck && plan.locationCheck.wrong > 0) {
    const actual = [plan.locationCheck.actual?.gu, plan.locationCheck.actual?.dong].filter(Boolean).join(" ");
    action = {
      kind: "location",
      title: `AI 답변 ${plan.locationCheck.wrong}개가 병원 위치를 틀리게 말합니다`,
      detail: [plan.locationCheck.claims[0]?.text && `예: ${plan.locationCheck.claims[0].text}`, actual && `실제: ${actual}`]
        .filter(Boolean)
        .join(" · "),
    };
  } else if (plan?.items[0]) {
    action = { kind: "content", title: `「${plan.items[0].question}」 ${plan.items[0].headline}`, detail: null };
  }

  const body: ClientSummary = {
    runDays: basis.runDays,
    windowDays: basis.windowDays,
    overall: { count: self.count, total: self.total },
    byProvider: self.byProvider,
    change,
    changeDetail,
    rank,
    ranking,
    keywords,
    action,
    locationCheck: plan?.locationCheck ?? null,
  };
  return NextResponse.json(body);
}
