import "server-only";
import { getSupabaseServerClient } from "./supabase";
import { getRecentRunIds, dedupeUnexposed } from "./recentUnexposed";
import {
  competitorFrequency,
  EMPTY_SELF_EXPOSURE,
  overallRows,
  rate,
  ratesByProvider,
  selfExposure as tallySelf,
  visibilityMetrics,
} from "./aggregate";
import { fetchAllPages, fetchClientResults } from "./clientResults";
import { countsInOverall, isProvider, isShown, providerLabel, providersIn, type Provider } from "./providers";
import type { CompetitorFrequencyEntry, ResultWithKeyword, SelfExposure, VisibilityMetrics } from "./types";
import { selectActiveKeywords } from "./keywords";
import { demandSummary } from "./naver/demand";
import { getContentPlan } from "./contentPlan";
import { buildFixItems } from "./siteFixGuide";
import { isLegacySite, type SiteComparisonResult, type SiteDiagnosis } from "./diagnose-shared";
import type { ContentPlan, ExposureTally, LocationCheck } from "./types";
import { parseReportSections, type ReportSection } from "./reportSections";
import { currentBasisRows, type Basis } from "./basis";
import { readDiseaseStats } from "./disease/data";
import { buildDiseaseTrend } from "./disease/summary";
import type { DiseaseTrendSummary } from "./types";

export type ClientReportData = {
  client: {
    id: string;
    name: string;
    client_type: "hospital" | "business";
    region: string | null;
    department: string | null;
    director_name: string | null;
    contact_email: string | null;
  };
  /** 리포트에 넣을 항목 (병원별 설정) */
  sections: ReportSection[];
  /** 리포트 표에 열로 그릴 AI (실제로 측정한 AI만) */
  providers: Provider[];
  selfExposure: SelfExposure;
  /** 대표 수치(selfExposure·competitorTop5·metrics·demand)를 계산한 결과 범위 */
  basis: Basis | null;
  competitorTop5: CompetitorFrequencyEntry[];
  unexposedCount: number;
  weeklyTrend: { createdAt: string; rates: Partial<Record<Provider, number>>; overallRate: number | null }[];
  metrics: VisibilityMetrics;
  /** 검색 수요(네이버 월간 검색량) 반영 AI 추천 확률. 검색량을 모르면 null */
  demand: { weightedRate: number; totalVolume: number } | null;
  /** 리포트 하단에 적는 측정 방법 한 줄 (최근 실행 기준) */
  method: string | null;
  /** 질문별 현황 (AI 추천은 최근 8주 기준, 네이버 순위는 최근 실행): 검색량·AI 추천 횟수·대신 추천된 곳·네이버 순위 */
  questions: ReportQuestion[];
  /** 콘텐츠 처방 (최근 실행 기준) */
  contentPlan: ContentPlan | null;
  /** AI가 잘못 알고 있는 우리 병원 위치 (AI 노출현황에 들어간다) */
  locationCheck: LocationCheck | null;
  /** 가장 최근 홈페이지 분석 점수와 먼저 고칠 항목 */
  siteAudit: ReportSiteAudit | null;
  /**
   * 질환 환자 수 추이(심평원) 대비 AI 추천. 대시보드 '질환 추세'에서 저장해 둔 통계만 읽는다
   * (리포트 발송이 느린 심평원 서버를 기다리지 않게). 아직 없으면 null.
   */
  diseaseTrend: DiseaseTrendSummary | null;
};

export type ReportQuestion = {
  text: string;
  volume: number | null;
  volumeNote: string | null;
  tally: ExposureTally;
  rivals: string[];
  /** 네이버 순위 (플레이스·블로그·웹문서). 기록이 없으면 null */
  naver: { local: number | null; blog: number | null; web: number | null } | null;
};

export type ReportSiteAudit = {
  url: string;
  score: number;
  grade: string;
  auditedAt: string;
  previousScore: number | null;
  fixes: { name: string; status: string; gain: number; why: string }[];
};

const MODE_LABEL: Record<string, string> = {
  natural: "환자가 검색창에 치는 문장 그대로",
  list: "추천 목록 형식으로",
};

/** 홈페이지 분석 기록 중 가장 최근 것과 그 직전 점수 */
async function latestSiteAudit(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  client: { id: string; name: string; region?: string | null; department?: string | null; aliases?: unknown; naver_blog_url?: string | null; website_url?: string | null }
): Promise<ReportSiteAudit | null> {
  const { data } = await supabase
    .from("site_audits")
    .select("result, created_at")
    .eq("client_id", client.id)
    .order("created_at", { ascending: false })
    .limit(10);
  const audits = (data ?? [])
    .map((row) => ({ site: (row.result as SiteComparisonResult)?.sites?.[0], createdAt: row.created_at as string }))
    .filter((a): a is { site: SiteDiagnosis; createdAt: string } => Boolean(a.site) && !isLegacySite(a.site!) && !a.site!.error);
  const [latest, previous] = audits;
  if (!latest) return null;

  const fixes = buildFixItems(latest.site, {
    hospitalName: client.name,
    siteUrl: latest.site.finalUrl || latest.site.url,
    region: client.region,
    department: client.department,
    aliases: Array.isArray(client.aliases) ? client.aliases : [],
    naverBlogUrl: client.naver_blog_url ?? null,
    isClinic: /의원$/.test(client.name),
  });
  return {
    url: latest.site.finalUrl || latest.site.url,
    score: latest.site.score,
    grade: latest.site.grade,
    auditedAt: latest.createdAt,
    previousScore: previous?.site.score ?? null,
    fixes: fixes.slice(0, 4).map((f) => ({ name: f.check.name, status: f.check.status, gain: f.gain, why: f.why || f.check.detail })),
  };
}

/**
 * 질문별 현황: 검색량 많은 순.
 * AI 추천 횟수는 대표 수치와 같은 기준(최근 8주·지금 측정 방식)으로 센다. 예전엔 최근 3회 실행만 세서
 * 같은 질문이 화면·리포트마다 다른 숫자로 보였다(2026-12-11 안산정형외과: 43% · 8/22회 · 67%).
 * 네이버 순위만 최근 실행에서 가져온다.
 */
async function questionSummary(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  client: { name: string; aliases?: unknown; region?: string | null },
  keywords: { id: string; text: string; search_volume?: number | null; search_volume_note?: string | null }[],
  basisRows: { keyword_id: string | null; provider: string; mentioned: boolean; competitors?: string[] | null }[],
  recentRunIds: Set<string>
): Promise<ReportQuestion[]> {
  const naverByKeyword = new Map<string, ReportQuestion["naver"]>();
  if (recentRunIds.size) {
    const { data } = await supabase
      .from("naver_results")
      .select("keyword_id, local_rank, blog_rank, web_rank, created_at")
      .in("run_id", [...recentRunIds])
      .order("created_at", { ascending: false });
    for (const r of data ?? []) {
      if (!r.keyword_id || naverByKeyword.has(r.keyword_id)) continue;
      naverByKeyword.set(r.keyword_id, { local: r.local_rank, blog: r.blog_rank, web: r.web_rank });
    }
  }
  const aliases = Array.isArray(client.aliases) ? (client.aliases as string[]) : [];

  return keywords
    .map((k) => {
      const rows = basisRows.filter((r) => r.keyword_id === k.id && countsInOverall(r.provider));
      return {
        text: k.text,
        volume: k.search_volume ?? null,
        volumeNote: k.search_volume_note ?? null,
        tally: { count: rows.filter((r) => r.mentioned).length, total: rows.length },
        rivals: competitorFrequency(
          rows.filter((r) => !r.mentioned),
          { name: client.name, aliases, region: client.region }
        )
          .slice(0, 2)
          .map((c) => c.name),
        naver: naverByKeyword.get(k.id) ?? null,
      };
    })
    .filter((q) => q.tally.total > 0)
    .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1));
}

/**
 * 리포트에 들어갈 내용. 병원별로 고른 항목(sections)만 채운다.
 * generatePlan: 콘텐츠 처방이 최근 실행보다 오래됐으면 새로 만든다. 자동 실행 중 발송처럼
 * 시간이 빠듯할 때는 false로 저장된 처방만 쓴다 (처방은 실행 직후에 이미 만들어 둔다).
 */
export async function getClientReportData(
  clientId: string,
  { generatePlan = true }: { generatePlan?: boolean } = {}
): Promise<ClientReportData> {
  const supabase = getSupabaseServerClient();

  const { data: client, error: clientError } = await supabase
    .from("clients")
    .select("*")
    .eq("id", clientId)
    .single();
  if (clientError || !client) throw new Error(clientError?.message ?? "클라이언트를 찾을 수 없습니다.");

  const sections = parseReportSections(client.report_sections);
  const wants = (section: ReportSection) => sections.includes(section);
  const allResults = await fetchClientResults(supabase, clientId);

  if (allResults.length === 0) {
    return {
      client,
      sections,
      providers: [],
      selfExposure: EMPTY_SELF_EXPOSURE,
      basis: null,
      competitorTop5: [],
      unexposedCount: 0,
      weeklyTrend: [],
      metrics: visibilityMetrics([], client.website_url),
      demand: null,
      method: null,
      questions: [],
      contentPlan: null,
      locationCheck: null,
      siteAudit: wants("site") ? await latestSiteAudit(supabase, client) : null,
      diseaseTrend: null,
    };
  }

  const recentRunIds = await getRecentRunIds(supabase, clientId, 3);
  const recentResults = recentRunIds.size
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
  const unexposedAll = dedupeUnexposed(recentResults, recentRunIds).filter((r) => isProvider(r.provider));

  const runsQuery = await supabase
    .from("monitoring_runs")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at", { ascending: true });
  const runs = (runsQuery.data ?? []) as { id: string; created_at: string; query_mode?: string | null; samples?: number | null }[];

  // 같은 날짜에 여러 번 실행됐으면 그날의 결과를 모두 합쳐서 하나로 집계한다
  const runDateById = new Map((runs ?? []).map((r) => [r.id, r.created_at.slice(0, 10)]));
  const resultsByDate = new Map<string, typeof allResults>();
  for (const result of allResults) {
    const dateKey = runDateById.get(result.run_id);
    if (!dateKey) continue;
    const list = resultsByDate.get(dateKey) ?? [];
    list.push(result);
    resultsByDate.set(dateKey, list);
  }
  const sortedDates = Array.from(resultsByDate.keys()).sort();

  const weeklyTrend = sortedDates.slice(-7).map((dateKey) => {
    const forDate = resultsByDate.get(dateKey) ?? [];
    // '전체'는 합계용 AI만(숨긴 ChatGPT API 측정은 빠진다, 이유는 providers.ts)
    return { createdAt: dateKey, rates: ratesByProvider(forDate), overallRate: rate(overallRows(forDate)) };
  });

  const aliases: string[] = Array.isArray(client.aliases) ? client.aliases : [];

  // 측정 방법: 가장 최근 실행의 질문 방식·반복 횟수·AI 모델
  const latestRun = [...runs].reverse().find((r) => allResults.some((x) => x.run_id === r.id));
  let method: string | null = null;
  if (latestRun) {
    const latestRows = allResults.filter((r) => r.run_id === latestRun.id);
    const models = new Map<string, string>();
    for (const r of latestRows) if (isShown(r.provider) && r.model) models.set(r.provider, r.model);
    const mode = MODE_LABEL[latestRun.query_mode ?? "list"];
    const samples = latestRun.samples ?? 1;
    // 'ChatGPT' 칸은 ChatGPT를 직접 부른 값이 아니다(providers.ts). 받는 사람이 오해하지 않게 어떻게 쟀는지 그대로 적는다.
    const names = [...models].map(([p, m]) =>
      p === "gemini_maps" ? `ChatGPT(실제 앱 기준: 앱처럼 구글 지도 정보로 답하게 ${m}로 재현)` : `${providerLabel(p)}(${m})`
    );
    method = `측정 방법: ${names.join(" · ")}에 ${mode} 질문을 ${samples}회씩 묻고, 답변 원문에 병원 이름이 실제로 있을 때만 노출로 집계했습니다. 로그인하지 않은 환자가 보는 화면을 기준으로 합니다.`;
  }

  // 대표 수치는 지금 측정 방식으로 잰 최근 결과만 쓴다(이유는 lib/basis.ts). 추이(weeklyTrend)는 전체 그대로.
  const { rows: basisResults, basis } = currentBasisRows(allResults, runs);

  const { data: activeKeywords } = await selectActiveKeywords(supabase, clientId);
  const demandData = demandSummary((activeKeywords ?? []) as Parameters<typeof demandSummary>[0], basisResults);

  const [questions, contentPlan, siteAudit] = await Promise.all([
    wants("exposure")
      ? questionSummary(
          supabase,
          client,
          (activeKeywords ?? []) as Parameters<typeof questionSummary>[2],
          basisResults,
          recentRunIds
        )
      : [],
    // 처방과 위치 확인은 실행마다 함께 만들어 저장한다
    wants("competitors") || wants("exposure")
      ? getContentPlan(supabase, client, { generate: generatePlan }).catch((err) => {
          console.error("[report] 콘텐츠 처방 실패", err);
          return null;
        })
      : null,
    wants("site") ? latestSiteAudit(supabase, client) : null,
  ]);

  let diseaseTrend: DiseaseTrendSummary | null = null;
  if (wants("exposure") && client.client_type !== "business") {
    const kws = (activeKeywords ?? []) as { id: string; text: string; disease_code?: string | null; disease_name?: string | null }[];
    const codes = [...new Set(kws.map((k) => k.disease_code).filter((c): c is string => Boolean(c)))];
    const stats = await readDiseaseStats(supabase, codes);
    if (stats.some((s) => s.total !== null)) {
      diseaseTrend = buildDiseaseTrend({
        keywords: kws,
        stats,
        demandItems: demandData.items,
        region: client.region,
        clinicType: null,
        configured: true,
        warning: null,
      });
    }
  }

  return {
    client,
    sections,
    demand:
      demandData.weightedRate === null
        ? null
        : { weightedRate: demandData.weightedRate, totalVolume: demandData.totalVolume },
    providers: providersIn(basisResults),
    selfExposure: tallySelf(basisResults),
    basis,
    competitorTop5: competitorFrequency(basisResults, { name: client.name, aliases, region: client.region }).slice(0, 5),
    metrics: visibilityMetrics(basisResults, client.website_url),
    method,
    unexposedCount: unexposedAll.length,
    weeklyTrend,
    questions,
    contentPlan: wants("competitors") ? contentPlan : null,
    locationCheck: wants("exposure") ? (contentPlan?.locationCheck ?? null) : null,
    siteAudit,
    diseaseTrend,
  };
}
