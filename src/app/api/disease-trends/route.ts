import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";
import { selectActiveKeywords } from "@/lib/keywords";
import { fetchClientResults } from "@/lib/clientResults";
import { currentBasisRows } from "@/lib/basis";
import { demandSummary } from "@/lib/naver/demand";
import { verifyHospitals } from "@/lib/hospitalRegistry";
import { nameKey } from "@/lib/nameMatch";
import {
  diseaseConfigured,
  ensureDiseaseCodes,
  ensureDiseaseStats,
  lookupDiseaseCode,
  readDiseaseStats,
} from "@/lib/disease/data";
import { buildDiseaseTrend } from "@/lib/disease/summary";
import { HiraError } from "@/lib/hira/client";
import { datalabConfigured, fetchMonthlyTrend, toMonthlyCounts } from "@/lib/naver/datalab";
import { toAdKeyword } from "@/lib/naver/searchAd";
import { diseaseSearchDemand, diseaseTerm } from "@/lib/disease/searchTerms";

/**
 * 질문별 '질환 환자 수 추이(심평원) 대비 검색량·AI 노출'.
 * 처음 열 때는 질문마다 질병코드를 정하고 2019년~작년 통계를 가져오느라 1분 안팎 걸릴 수 있다.
 * 한 번 가져온 해는 저장해 두므로 그다음부터는 바로 뜬다.
 * 경쟁분석 화면과 따로 부르는 이유: 이 느린 첫 조회가 경쟁분석까지 붙잡지 않게 하려고.
 */
export const maxDuration = 300;
/** 함수 시간 한도 전에 하던 것까지 저장하고 돌려준다 */
const BUDGET_MS = 200_000;

export async function GET(request: Request) {
  const startedAt = Date.now();
  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();
  const { data: client } = await supabase.from("clients").select("*").eq("id", clientId).maybeSingle();
  if (!client) return NextResponse.json({ error: "병원을 찾을 수 없습니다." }, { status: 404 });

  const { data: keywordRows, error: kwError } = await selectActiveKeywords(supabase, clientId);
  if (kwError) return NextResponse.json({ error: kwError.message }, { status: 500 });
  const keywords = (keywordRows ?? []) as {
    id: string;
    text: string;
    disease_code?: string | null;
    disease_name?: string | null;
  }[];

  const configured = diseaseConfigured();
  let warning: string | null = null;
  if (keywords.length && !("disease_code" in keywords[0])) {
    warning = "질환 통계를 쓰려면 022 마이그레이션을 실행하세요.";
  } else if (!configured) {
    warning = "심평원 질병정보서비스 키(HIRA_DISEASE_KEY)가 없어 환자 수를 가져오지 못했습니다.";
  } else {
    try {
      await ensureDiseaseCodes(supabase, keywords);
      const codes = [...new Set(keywords.map((k) => k.disease_code).filter((c): c is string => Boolean(c)))];
      const filled = await ensureDiseaseStats(supabase, codes, { deadline: startedAt + BUDGET_MS });
      warning = filled.warning;
    } catch (err) {
      warning =
        err instanceof HiraError && err.kind === "key"
          ? "심평원 질병정보서비스 키(HIRA_DISEASE_KEY)를 확인하세요. 이 서비스에 등록되지 않은 키입니다."
          : `질환 통계를 일부 가져오지 못했습니다: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const codes = [...new Set(keywords.map((k) => k.disease_code).filter((c): c is string => Boolean(c)))];
  const stats = await readDiseaseStats(supabase, codes);

  // AI 추천은 대표 수치와 같은 기준(지금 측정 방식 + 최근 8주)으로 센다
  let demandItems: { keywordId: string; volume: number | null; hits: number; total: number }[] = [];
  try {
    const results = await fetchClientResults(supabase, clientId);
    const { data: runs } = await supabase.from("monitoring_runs").select("*").eq("client_id", clientId);
    const { rows } = currentBasisRows(results, runs ?? []);
    demandItems = demandSummary(keywords as Parameters<typeof demandSummary>[0], rows).items;
  } catch (err) {
    console.error("[disease-trends] AI 결과 읽기 실패", err);
  }

  // 우리 병원 종별(병원급·의원급)을 알아야 "같은 종별에서 치료받는 비중"을 짚어 줄 수 있다
  const registry = await verifyHospitals(supabase, [client.name], client.region).catch(() => new Map());
  const self = registry.get(nameKey(client.name));

  const summary = buildDiseaseTrend({
    keywords,
    stats,
    demandItems,
    region: client.region,
    clinicType: self?.clinicType ?? null,
    configured,
    warning,
  });

  // 검색어별 검색량. 성격이 다른 검색어(지역 병원 찾기 / 전국 질환 정보)를 합치지 않고 따로 보여 준다.
  const volumeById = new Map(demandItems.map((d) => [d.keywordId, d.volume]));
  for (const item of summary.items) {
    item.keywordSearch = item.keywords.map((k) => ({ id: k.id, text: k.text, volume: volumeById.get(k.id) ?? null, monthly: null }));
  }

  // 질환 검색 수요: 질문에서 지역을 뺀 검색어("덕양구 항문가려움" → "항문가려움")와 같은 질환 연관 검색어.
  // 지역 질문은 검색량이 너무 적어 질환 수요를 볼 수 없다(lib/disease/searchTerms.ts).
  // "덕양구 치질"을 재고 있으면 연관 검색어 "치질"도 측정 중으로 본다(지역을 붙여 측정 질문으로 올리므로)
  const monitored = new Set(
    keywords.flatMap((k) => {
      const term = diseaseTerm(k.text, client.region);
      return term ? [toAdKeyword(k.text), toAdKeyword(term)] : [toAdKeyword(k.text)];
    })
  );
  for (const item of summary.items) {
    const byTerm = new Map<string, string[]>();
    for (const k of item.keywords) {
      const term = diseaseTerm(k.text, client.region);
      if (term) byTerm.set(term, [...(byTerm.get(term) ?? []), k.text]);
    }
    item.searchTerms = [...byTerm.entries()].map(([term, questions]) => ({ term, volume: null, approx: false, monthly: null, questions }));
  }
  const demand = await diseaseSearchDemand(
    summary.items.map((i) => ({ code: i.code, name: i.name, terms: (i.searchTerms ?? []).map((t) => t.term) }))
  );
  for (const item of summary.items) {
    const d = demand.byCode.get(item.code);
    if (!d) continue;
    for (const t of item.searchTerms ?? []) {
      const hit = d.terms.find((x) => x.term === t.term);
      if (hit) Object.assign(t, { volume: hit.volume, approx: hit.approx });
    }
    item.related = d.related.map((r) => ({ ...r, monitored: monitored.has(r.keyword) }));
  }

  // 월별 검색량: 지역을 뺀 질환 검색어마다 데이터랩에 묻는다(이유는 lib/naver/datalab.ts)
  let searchTrendNote: string | null = null;
  if (summary.items.length) {
    if (!datalabConfigured()) {
      searchTrendNote = "네이버 검색 API 키가 없어 월별 검색량을 가져오지 못했습니다.";
    } else {
      try {
        const rows = summary.items.flatMap((item) => item.searchTerms ?? []);
        const trend = await fetchMonthlyTrend(rows.map((r) => ({ name: r.term, keywords: [r.term] })));
        for (const r of rows) r.monthly = toMonthlyCounts(trend.get(r.term) ?? [], r.volume);
      } catch (err) {
        console.error("[disease-trends] 데이터랩 실패", err);
        const msg = err instanceof Error ? err.message : String(err);
        searchTrendNote = /\((401|403)\)|024/.test(msg)
          ? "월별 검색량을 보려면 네이버 클라우드 콘솔 > NAVER API HUB 애플리케이션에 '검색어 트렌드'를 추가해야 합니다."
          : `월별 검색량을 가져오지 못했습니다: ${msg}`;
      }
    }
  }

  return NextResponse.json({ ...summary, searchTrendNote, relatedNote: demand.note });
}

/** 질문의 질병코드를 사람이 고친다. body: { keywordId, code } (code가 비면 '질환 아님') */
export async function PATCH(request: Request) {
  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const body = await request.json().catch(() => ({}));
  const keywordId = typeof body.keywordId === "string" ? body.keywordId : "";
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!keywordId) return NextResponse.json({ error: "keywordId가 필요합니다." }, { status: 400 });
  if (code && !/^[A-Z]\d{2}$/.test(code)) {
    return NextResponse.json({ error: "질병코드는 영문 1자 + 숫자 2자입니다(예: M51)." }, { status: 400 });
  }

  let name: string | null = null;
  if (code) {
    try {
      const found = await lookupDiseaseCode(code);
      if (!found) return NextResponse.json({ error: `${code}는 심평원 질병코드에 없습니다.` }, { status: 400 });
      name = found.name;
    } catch (err) {
      return NextResponse.json(
        { error: `심평원에서 코드를 확인하지 못했습니다. 잠시 뒤 다시 해 주세요. (${err instanceof Error ? err.message : err})` },
        { status: 502 }
      );
    }
  }

  const supabase = getSupabaseServerClient();
  const { error } = await supabase
    .from("keywords")
    .update({ disease_code: code, disease_name: name })
    .eq("id", keywordId)
    .eq("client_id", clientId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, code, name });
}
