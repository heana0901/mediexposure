import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";
import { getRecentRunIds, dedupeUnexposed } from "@/lib/recentUnexposed";
import {
  competitorFrequency,
  EMPTY_SELF_EXPOSURE,
  selfExposure,
  sourceFrequency,
  visibilityMetrics,
} from "@/lib/aggregate";
import { fetchAllPages, fetchClientResults } from "@/lib/clientResults";
import { verifyHospitals } from "@/lib/hospitalRegistry";
import { nameKey } from "@/lib/nameMatch";
import { selectActiveKeywords } from "@/lib/keywords";
import { demandSummary, ensureSearchKeywords, refreshSearchVolumes } from "@/lib/naver/demand";
import { currentBasisRows } from "@/lib/basis";
import type { ResultWithKeyword } from "@/lib/types";

/** 실존 확인은 화면에 보이는 상위 병원만 한다 */
const VERIFY_TOP = 10;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const clientId = searchParams.get("clientId");
  if (!clientId) {
    return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  }

  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();

  const { data: client } = await supabase.from("clients").select("*").eq("id", clientId).maybeSingle();
  const aliases: string[] = Array.isArray(client?.aliases) ? client.aliases : [];

  let everyResult;
  try {
    everyResult = await fetchClientResults(supabase, clientId);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }

  // 대표 수치는 지금 측정 방식으로 잰 최근 결과만 쓴다(이유는 lib/basis.ts)
  const { data: runRows } = await supabase
    .from("monitoring_runs")
    .select("*")
    .eq("client_id", clientId);
  const { rows: allResults, basis } = currentBasisRows(everyResult, runRows ?? []);

  // 검색 수요: 검색어·검색량이 아직 없는 질문만 채운다(키가 없으면 검색량은 건너뜀)
  const { data: activeKeywords } = await selectActiveKeywords(supabase, clientId);
  const keywordRows = (activeKeywords ?? []) as Parameters<typeof demandSummary>[0];
  try {
    await ensureSearchKeywords(supabase, keywordRows);
    await refreshSearchVolumes(supabase, keywordRows);
  } catch (err) {
    console.error("[competitors] 검색 수요 갱신 실패", err);
  }
  const demand = demandSummary(keywordRows, allResults);

  if (allResults.length === 0) {
    return NextResponse.json({
      demand,
      unexposed: [],
      competitorFrequency: [],
      sourceFrequency: [],
      totalResults: 0,
      selfExposure: EMPTY_SELF_EXPOSURE,
      metrics: visibilityMetrics([], client?.website_url),
      basis,
    });
  }

  // 미노출 카드는 최근 실행분만 원문과 함께 읽는다
  const recentRunIds = await getRecentRunIds(supabase, clientId, 3);
  let recentResults: ResultWithKeyword[] = [];
  try {
    recentResults = recentRunIds.size
      ? await fetchAllPages<ResultWithKeyword>((from, to) =>
          supabase
            .from("monitoring_results")
            .select("*, keywords(text)")
            .in("run_id", [...recentRunIds])
            .not("keyword_id", "is", null)
            .order("id", { ascending: true })
            .range(from, to)
        )
      : [];
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }

  const competitors = competitorFrequency(
    allResults,
    client ? { name: client.name, aliases, region: client.region } : undefined
  );

  // 건강보험심사평가원 병원정보로 실존 여부 확인 (HIRA_SERVICE_KEY가 있을 때만)
  // 우리 병원도 함께 조회해 의사 수를 경쟁 병원과 나란히 보여 준다
  const top = competitors.slice(0, VERIFY_TOP);
  const registry = await verifyHospitals(
    supabase,
    [...(client?.name ? [client.name] : []), ...top.map((c) => c.name)],
    client?.region
  ).catch(() => new Map());
  const annotated = competitors.map((c) => {
    const match = registry.get(nameKey(c.name));
    return match ? { ...c, registry: match } : c;
  });
  const selfRegistry = client?.name ? (registry.get(nameKey(client.name)) ?? null) : null;

  return NextResponse.json({
    unexposed: dedupeUnexposed(recentResults, recentRunIds),
    competitorFrequency: annotated,
    selfRegistry,
    sourceFrequency: sourceFrequency(allResults),
    totalResults: allResults.length,
    selfExposure: selfExposure(allResults),
    metrics: visibilityMetrics(allResults, client?.website_url),
    demand,
    basis,
  });
}
