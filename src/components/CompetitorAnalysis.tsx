"use client";

import { useEffect, useState } from "react";
import type {
  ClientType,
  CompetitorFrequencyEntry,
  ProviderCounts,
  SelfExposure,
  SourceFrequencyEntry,
  ResultWithKeyword,
  VisibilityMetrics,
  ExposureTally,
  DemandSummary,
  ContentPlan,
  RegistryInfo,
} from "@/lib/types";
import { DiseaseTrendCard } from "./DiseaseTrendCard";
import { volumeLabel } from "@/lib/reportText";
import { MIN_RELIABLE_SAMPLES, percent, rangeText } from "@/lib/stats";
import { keywordTextOf } from "@/lib/types";
import { PROVIDER_META, SHOWN_PROVIDERS, providerKeys, type Provider } from "@/lib/providers";
import { api } from "@/lib/api";
import { basisLabel, type Basis } from "@/lib/basis";
import { selfAnswerRates } from "@/lib/aggregate";
import { stripMarkdown } from "@/lib/text";
import { IconAlertTriangle, IconBuilding, IconTrendingUp, IconLink } from "./icons";

/** AI별 횟수를 색 점과 함께 나란히 보여준다 */
function ProviderCountDots({ counts, providers }: { counts: ProviderCounts; providers: Provider[] }) {
  return (
    <>
      {providers.map((provider) => (
        <span key={provider} className="flex items-center gap-1" title={PROVIDER_META[provider].label}>
          <span className="w-2 h-2 rounded-full" style={{ background: PROVIDER_META[provider].color }} />
          {counts[provider] ?? 0}
        </span>
      ))}
    </>
  );
}

type Props = {
  clientId: string;
  clientName: string;
  clientType: ClientType;
  unexposed: ResultWithKeyword[];
  competitorFrequency: CompetitorFrequencyEntry[];
  sourceFrequency: SourceFrequencyEntry[];
  totalResults: number;
  selfExposure: SelfExposure;
  metrics?: VisibilityMetrics;
  demand?: DemandSummary;
  /** 대표 수치를 계산한 결과 범위(지금 측정 방식·최근 기간) */
  basis?: Basis | null;
  /** 우리 병원의 심평원 정보(의사 수 비교용) */
  selfRegistry?: RegistryInfo | null;
};

/** 검색 수요(네이버 월간 검색량)를 반영한 AI 추천 확률과 질문별 표 */
function DemandCard({ demand, clientName }: { demand: DemandSummary; clientName: string }) {
  const known = demand.items.filter((i) => i.volume !== null);
  return (
    <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4 mb-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <div className="text-sm font-medium text-gray-700">많이 찾는 질문 기준 AI 추천 확률</div>
          <p className="text-xs text-gray-400 mt-1">
            네이버에서 많이 검색되는 질문일수록 더 크게 쳐서 계산했습니다. 실제로 사람들이 많이 묻는 질문에서{" "}
            {clientName}이(가) 얼마나 추천되는지를 뜻합니다.
          </p>
        </div>
        <div className="text-right">
          <div className="text-2xl font-semibold text-blue-600">
            {demand.weightedRate === null ? "-" : `${demand.weightedRate}%`}
          </div>
          <div className="text-[11px] text-gray-400">질문 합계 월 {demand.totalVolume.toLocaleString()}회 검색</div>
        </div>
      </div>

      {!demand.configured && known.length === 0 ? (
        <div className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
          네이버 검색광고 API 키(NAVER_AD_API_KEY · NAVER_AD_SECRET_KEY · NAVER_AD_CUSTOMER_ID)를 Vercel 환경변수에
          넣으면 질문별 검색량이 표시됩니다.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-gray-400 border-b border-gray-100">
                <th className="text-left font-normal py-1.5">질문 (대표 검색어)</th>
                <th className="text-right font-normal py-1.5 px-2 whitespace-nowrap">월 검색량</th>
                <th className="text-right font-normal py-1.5 whitespace-nowrap">AI 추천 확률</th>
              </tr>
            </thead>
            <tbody>
              {demand.items.map((i) => {
                const big = (i.volume ?? 0) >= 100;
                const weak = i.rate !== null && i.rate < 30;
                return (
                  <tr key={i.keywordId} className="border-b border-gray-50">
                    <td className="py-1.5 pr-2">
                      <span className="text-gray-800">{i.text}</span>
                      {i.searchKeyword && i.searchKeyword !== i.text && (
                        <span className="text-gray-400"> ({i.searchKeyword})</span>
                      )}
                      {big && weak && (
                        <span className="ml-1.5 text-[10px] text-red-600 bg-red-50 rounded px-1.5 py-0.5">
                          수요 큼 · 추천 약함
                        </span>
                      )}
                    </td>
                    <td className="text-right py-1.5 px-2 whitespace-nowrap text-gray-700">
                      {i.volume === null ? (
                        <span className="text-gray-300">-</span>
                      ) : i.volumeNote ? (
                        <span className="text-gray-400">{i.volumeNote}</span>
                      ) : (
                        i.volume.toLocaleString()
                      )}
                    </td>
                    <td className="text-right py-1.5 whitespace-nowrap">
                      {i.rate === null ? (
                        <span className="text-gray-300">측정 전</span>
                      ) : (
                        <span className={weak ? "text-red-500" : "text-gray-800"}>
                          {i.rate}% <span className="text-gray-400">({i.hits}/{i.total})</span>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * "33%" — 오차는 숫자 옆 "±5%p" 대신 마우스를 올리면 "다시 재면 25~41%"로 보여 준다(전문용어라 읽히지 않았다).
 * 측정이 적으면 '측정 적음'을 붙인다.
 */
function RateWithMargin({ tally, className = "" }: { tally: ExposureTally; className?: string }) {
  const value = percent(tally.count, tally.total);
  if (value === null) return <span className={`text-gray-300 ${className}`}>-</span>;
  return (
    <span className={className} title={rangeText(tally.count, tally.total) ?? undefined}>
      {value}%
      {tally.total < MIN_RELIABLE_SAMPLES && (
        <span className="text-[11px] text-amber-600 font-normal"> 측정 적음·참고만</span>
      )}
    </span>
  );
}

function MetricTile({ title, hint, tally, unit }: { title: string; hint: string; tally: ExposureTally; unit: string }) {
  return (
    <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4" title={hint}>
      <div className="text-xs text-gray-500 mb-1">{title}</div>
      <RateWithMargin tally={tally} className="text-xl font-semibold text-gray-900" />
      <div className="text-[11px] text-gray-400 mt-1">
        {tally.count}/{tally.total}
        {unit}
      </div>
      <div className="text-[11px] text-gray-400 mt-1 leading-snug">{hint}</div>
    </div>
  );
}

function UnexposedCard({ result }: { result: ResultWithKeyword }) {
  const [note, setNote] = useState(result.analysis_note);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAnalyze() {
    setLoading(true);
    setError(null);
    try {
      const updated = await api.analyzeResult(result.id);
      setNote(updated.analysis_note);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="border border-gray-100 rounded-lg p-3">
      <div className="flex items-center justify-between gap-2 mb-2 text-sm">
        <div className="flex items-center gap-2">
          <span className="font-medium" style={{ color: PROVIDER_META[result.provider].color }}>
            {PROVIDER_META[result.provider].label}
          </span>
          <span className="text-gray-700">{keywordTextOf(result)}</span>
        </div>
        {!note && (
          <button
            className="text-xs px-2 py-1 rounded-lg border bg-white hover:bg-gray-50 disabled:opacity-50 shrink-0"
            disabled={loading}
            onClick={handleAnalyze}
          >
            {loading ? "분석 중..." : "분석"}
          </button>
        )}
      </div>

      {result.competitors.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {result.competitors.map((c) => (
            <span key={c} className="text-xs bg-red-50 text-red-500 rounded-full px-2 py-1">
              {c}
            </span>
          ))}
        </div>
      )}

      {error && <div className="text-xs text-red-500">{error}</div>}
      {note && <div className="text-xs text-gray-600 bg-gray-50 rounded-lg p-2 mt-1 whitespace-pre-wrap">{stripMarkdown(note)}</div>}
    </div>
  );
}

/** 콘텐츠 처방 요약. 자세한 페이지 설계서는 리포트 PDF에 들어간다 */
function ContentPlanCard({ clientId }: { clientId: string }) {
  const [state, setState] = useState<{ clientId: string; plan: ContentPlan | null; error: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getContentPlan(clientId)
      .then((plan) => {
        if (!cancelled) setState({ clientId, plan, error: null });
      })
      .catch((e: Error) => {
        if (!cancelled) setState({ clientId, plan: null, error: e.message });
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const loading = state?.clientId !== clientId;
  const plan = loading ? null : state?.plan ?? null;

  return (
    <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4">
      <div className="flex items-center justify-between mb-3">
        <span className="flex items-center gap-2 font-medium text-sm text-gray-700">
          <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <IconTrendingUp className="w-4 h-4" />
          </span>
          콘텐츠 처방
        </span>
        {plan?.generatedAt && (
          <span className="text-xs text-gray-400">
            {new Date(plan.generatedAt).toLocaleDateString("ko-KR")} 작성 · AI 추천은 최근 8주 기준
          </span>
        )}
      </div>

      {loading ? (
        <div className="text-sm text-gray-400 py-4 text-center">AI 답변과 인용 출처를 분석해 처방을 만드는 중... (처음엔 30초쯤 걸립니다)</div>
      ) : state?.error ? (
        <div className="text-xs text-red-500">{state.error}</div>
      ) : !plan || plan.items.length === 0 ? (
        <div className="text-sm text-gray-400 py-4 text-center">{plan?.note ?? "아직 측정 결과가 없습니다."}</div>
      ) : (
        <>
          {plan.locationCheck && plan.locationCheck.wrong > 0 && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-3 leading-relaxed">
              ⚠ AI 답변 {plan.locationCheck.wrong}개가 우리 병원 위치를 틀리게 말했어요 (예: {plan.locationCheck.claims[0]?.text}).
              {plan.locationCheck.actual?.dong && <> 실제: {plan.locationCheck.actual.dong}.</>} 자세한 내용과 바로잡는 법은 리포트에
              들어갑니다.
            </div>
          )}
          <ol className="space-y-3">
            {plan.items.map((item, i) => (
              <li key={item.keywordId} className="border-b border-gray-100 last:border-0 pb-3 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium text-gray-800">
                    {i + 1}. {item.question}
                  </span>
                  <span className="text-xs text-gray-400 whitespace-nowrap">
                    월 {volumeLabel(item)} · AI 추천 {percent(item.tally.count, item.tally.total)}% ({item.tally.count}/
                    {item.tally.total}회)
                  </span>
                </div>
                <div className="text-sm text-blue-700 mt-1">→ {item.headline}</div>
                {item.competitors.length > 0 && (
                  <div className="text-xs text-gray-400 mt-1">
                    AI가 대신 추천: {item.competitors.map((c) => c.name).join(", ")}
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="text-xs text-gray-400 mt-3">
            페이지 설계서(제목·첫 문단·FAQ·꼭 넣을 정보)와 AI가 근거로 읽은 페이지는 리포트 PDF에 들어갑니다.
          </div>
        </>
      )}
    </div>
  );
}

type SubTab = "frequency" | "disease" | "unexposed" | "insights";

const SUB_TABS: { key: SubTab; label: string; hospitalOnly?: boolean }[] = [
  { key: "frequency", label: "노출 빈도" },
  { key: "disease", label: "질환 추세", hospitalOnly: true },
  { key: "unexposed", label: "미노출" },
  { key: "insights", label: "인사이트" },
];

/** "의사 7 · 전문의 7 · 2010년 개설" (심평원 병원정보) */
function doctorLine(r: RegistryInfo | null | undefined): string | null {
  if (!r?.found || r.doctors === undefined || r.doctors === null) return null;
  const parts = [`의사 ${r.doctors}`];
  if (r.specialists !== null && r.specialists !== undefined) parts.push(`전문의 ${r.specialists}`);
  if (r.openedOn && /^\d{4}/.test(r.openedOn)) parts.push(`${r.openedOn.slice(0, 4)}년 개설`);
  return parts.join(" · ");
}

export function CompetitorAnalysis({
  clientId,
  clientName,
  clientType,
  unexposed,
  competitorFrequency,
  sourceFrequency,
  selfExposure,
  metrics,
  demand,
  basis,
  selfRegistry,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>("frequency");
  const competitorLabel = clientType === "hospital" ? "경쟁병원" : "경쟁업체";
  const entityLabel = clientType === "hospital" ? "병원" : "업체";

  // 실제로 측정한 AI만 (과거 데이터엔 ChatGPT·Gemini만 있을 수 있다)
  const measured = providerKeys(selfExposure.byProvider);
  const providers = measured.length ? measured : SHOWN_PROVIDERS;

  type RankedEntity = { name: string; count: number; isSelf: boolean };

  function rankedCandidates(provider: Provider): RankedEntity[] {
    const candidates: RankedEntity[] = [
      { name: clientName, count: selfExposure.byProvider[provider]?.count ?? 0, isSelf: true },
      ...competitorFrequency.map((c) => ({ name: c.name, count: c.counts[provider] ?? 0, isSelf: false })),
    ];
    return candidates.filter((c) => c.count > 0).sort((a, b) => b.count - a.count);
  }

  // 경쟁 병원 순위: 우리 병원도 같은 기준(AI별 비율의 평균)으로 한 줄 넣는다. 상위 10곳 밖이면 맨 아래에 붙인다.
  const selfRates = selfAnswerRates(selfExposure);
  const selfEntry: CompetitorFrequencyEntry = {
    name: clientName,
    counts: Object.fromEntries(Object.entries(selfExposure.byProvider).map(([p, t]) => [p, t?.count ?? 0])),
    total: selfExposure.count,
    rates: selfRates.rates,
    rate: selfRates.rate,
  };
  const ranked = [
    ...competitorFrequency.map((entry) => ({ entry, isSelf: false })),
    { entry: selfEntry, isSelf: true },
  ]
    .sort((a, b) => (b.entry.rate ?? -1) - (a.entry.rate ?? -1) || Number(b.isSelf) - Number(a.isSelf))
    .map((row, i) => ({ ...row, rank: i + 1 }));
  const rankingRows = [...ranked.slice(0, 10), ...ranked.slice(10).filter((r) => r.isSelf)];

  function selfRankByProvider(provider: Provider): number | null {
    const idx = rankedCandidates(provider).findIndex((c) => c.isSelf);
    return idx === -1 ? null : idx + 1;
  }

  return (
    <div>
      <div className="flex gap-1.5 mb-4">
        {SUB_TABS.filter((t) => !t.hospitalOnly || clientType === "hospital").map((t) => (
          <button
            key={t.key}
            className={`text-xs px-3 py-1.5 rounded-full transition-colors ${
              subTab === t.key ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
            onClick={() => setSubTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === "frequency" && demand && <DemandCard demand={demand} clientName={clientName} />}

      {subTab === "disease" && <DiseaseTrendCard clientId={clientId} clientName={clientName} />}

      {subTab === "frequency" && metrics && (
        <div className={`grid sm:grid-cols-2 ${metrics.inRecommendations ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-4 mb-6`}>
          {metrics.inRecommendations && (
            <MetricTile
              title={`${entityLabel} 추천 답변 중 우리가 들어간 비율`}
              hint={`AI가 ${entityLabel} 이름을 하나라도 댄 답변 중 ${clientName}이(가) 들어간 비율. 질환 설명만 한 답변은 빼고 봅니다`}
              tally={metrics.inRecommendations}
              unit="건 답변"
            />
          )}
          <MetricTile
            title={`언급된 ${entityLabel} 중 우리 비중`}
            hint={`답변에 나온 ${entityLabel} 이름을 모두 셌을 때 그중 ${clientName}이(가) 차지하는 비중 (점유율)`}
            tally={metrics.shareOfVoice}
            unit="회 언급"
          />
          <MetricTile
            title="가장 먼저 추천된 비율"
            hint={`전체 답변 중 ${clientName}이(가) 가장 먼저 언급된 비율`}
            tally={metrics.firstPlace}
            unit="건 답변"
          />
          <MetricTile
            title="우리 홈페이지가 출처로 쓰인 비율"
            hint="출처 링크가 붙은 답변 중 우리 홈페이지가 출처로 쓰인 비율 (인용률)"
            tally={metrics.ownCitation}
            unit="건 답변"
          />
        </div>
      )}

      {subTab === "frequency" && (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="flex items-center gap-2 font-medium text-sm text-gray-700">
                <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <IconBuilding className="w-4 h-4" />
                </span>
                {clientName} 노출 빈도
              </span>
              <span className="text-xs text-gray-400" title="측정 방식이 다른 예전 결과는 빼고, 최근 결과를 합쳐 계산합니다">
                {basisLabel(basis, selfExposure.total)}
              </span>
            </div>
            <div className="flex items-baseline gap-2 mb-3">
              <span className="text-xs text-gray-500">AI 추천 확률</span>
              {/* AI별 비율의 평균. 답변 수를 그냥 더하면 답변이 많은 AI 쪽으로 쏠린다(경쟁 순위·요약·리포트와 같은 기준) */}
              <span className="text-2xl font-semibold text-blue-600">{selfRates.rate ?? "-"}%</span>
              <span className="text-sm text-gray-400" title={`답변 ${selfExposure.total}건 중 ${selfExposure.count}건`}>
                (AI별 평균)
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
              {providers.map((provider) => {
                const tally = selfExposure.byProvider[provider] ?? { count: 0, total: 0 };
                const rank = selfRankByProvider(provider);
                return (
                  <span key={provider} title={PROVIDER_META[provider].note}>
                    {PROVIDER_META[provider].label} <RateWithMargin tally={tally} /> ({tally.count}/{tally.total}회)
                    {rank && <span className="text-blue-600 font-semibold"> · {rank}위</span>}
                  </span>
                );
              })}
            </div>
            <div className="mt-2 text-[11px] text-gray-400">
              로그인 안 한 환자가 실제 앱에서 보는 결과 기준입니다. ChatGPT 앱은 병원을 물으면 구글 지도 정보를 붙여 답해서,
              같은 방식으로 재현해 잽니다.
            </div>
          </div>

          <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4">
            <div className="flex items-center gap-2 font-medium text-sm text-gray-700 mb-3">
              <span className="w-7 h-7 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center shrink-0">
                <IconTrendingUp className="w-4 h-4" />
              </span>
              AI별 최다 노출 {entityLabel}
            </div>

            <div className="space-y-3">
              {providers.map((provider) => {
                const top = rankedCandidates(provider)[0] ?? null;
                return (
                  <div key={provider} className="flex items-center justify-between gap-3">
                    <span className="text-xs shrink-0" style={{ color: PROVIDER_META[provider].color }}>
                      {PROVIDER_META[provider].label}
                    </span>
                    {top ? (
                      <span className="text-sm truncate">
                        <span className={top.isSelf ? "text-blue-600 font-bold" : "text-black font-bold"}>
                          {top.name}
                        </span>{" "}
                        <span className="text-gray-400 font-normal">({top.count}회)</span>
                      </span>
                    ) : (
                      <span className="text-sm text-gray-300">데이터 없음</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4 md:col-span-2">
            <div className="flex items-center justify-between mb-3">
              <span className="flex items-center gap-2 font-medium text-sm text-gray-700">
                <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <IconTrendingUp className="w-4 h-4" />
                </span>
                {competitorLabel} 노출 빈도
              </span>
              {/* 순위에 쓰는 답변만 센다. totalResults는 숨긴 ChatGPT API 답변까지 들어가 179건처럼 부풀었다 */}
              <span className="text-xs text-gray-400">{basisLabel(basis, selfExposure.total)}</span>
            </div>
            {doctorLine(selfRegistry) && (
              <div className="text-xs text-gray-500 mb-2" title="건강보험심사평가원 병원정보 기준">
                비교: <b className="text-gray-700">{clientName}</b> {doctorLine(selfRegistry)}
                <span className="text-gray-400"> · 실제 ChatGPT 앱은 지도 카드에 전문의 수를 보여 줍니다</span>
              </div>
            )}

            <div className="text-[11px] text-gray-400 mb-2">
              AI 답변 100번 중 몇 번 이름이 나왔는지입니다. AI마다 답변 수가 달라서(
              {providers.map((p) => `${PROVIDER_META[p].label} ${selfExposure.byProvider[p]?.total ?? 0}건`).join(", ")}) 횟수 대신
              AI별 비율을 같은 무게로 평균 내 순위를 매깁니다.
            </div>
            {competitorFrequency.length === 0 ? (
              <div className="text-sm text-gray-400 py-8 text-center">데이터가 없습니다</div>
            ) : (
              <ol className="space-y-2 max-h-[28rem] overflow-y-auto pr-1">
                {rankingRows.map(({ entry: c, isSelf, rank }) => (
                  <li
                    key={isSelf ? "__self" : c.name}
                    className={`flex items-center gap-3 text-sm ${isSelf ? "bg-blue-50 rounded-lg -mx-2 px-2 py-1" : ""}`}
                  >
                    <span
                      className={`w-6 h-6 flex items-center justify-center rounded-full text-xs shrink-0 ${
                        isSelf ? "bg-blue-600 text-white ring-2 ring-blue-200" : "bg-gray-200 text-gray-700"
                      }`}
                    >
                      {rank}
                    </span>
                    <span className="flex-1 min-w-0 flex items-center gap-1.5">
                      <span
                        className={`truncate ${isSelf ? "text-blue-700 font-semibold" : "text-gray-700"}`}
                        title={(c.spellings ?? []).length > 1 ? `합친 표기: ${c.spellings!.join(" / ")}` : undefined}
                      >
                        {c.name}
                        {isSelf && " (우리)"}
                      </span>
                      {(c.spellings ?? []).length > 1 && (
                        <span className="text-[10px] text-gray-400 shrink-0">표기 {c.spellings!.length}개 합침</span>
                      )}
                      {c.registry &&
                        (c.registry.found ? (
                          <span
                            className="text-[10px] text-emerald-700 bg-emerald-50 rounded px-1.5 py-0.5 shrink-0"
                            title={[c.registry.officialName, c.registry.address].filter(Boolean).join(" · ")}
                          >
                            심평원 등록
                          </span>
                        ) : (
                          <span className="text-[10px] text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 shrink-0">
                            등록 정보 없음
                          </span>
                        ))}
                    </span>
                    <span className="flex items-center gap-3 text-xs text-gray-500 shrink-0">
                      {doctorLine(c.registry) && (
                        <span className="hidden sm:inline text-gray-400" title="건강보험심사평가원 병원정보 기준">
                          {doctorLine(c.registry)}
                        </span>
                      )}
                      <span className="hidden sm:inline text-gray-400">
                        {providers.map((p) => `${PROVIDER_META[p].label} ${c.rates?.[p] ?? 0}%`).join(" · ")}
                      </span>
                      <span
                        className={`w-12 text-right font-semibold ${isSelf ? "text-blue-700" : "text-gray-800"}`}
                        title={`총 ${c.total}회 언급`}
                      >
                        {c.rate ?? "-"}%
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}

      {subTab === "unexposed" && (
        <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <span className="flex items-center gap-2 font-medium text-sm text-gray-700">
              <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <IconAlertTriangle className="w-4 h-4" />
              </span>
              미노출 (최근 3회 실행)
            </span>
            <span className="text-xs text-gray-400">{unexposed.length}건</span>
          </div>

          {unexposed.length === 0 ? (
            <div className="text-sm text-gray-400 py-8 text-center">미노출 항목이 없습니다</div>
          ) : (
            <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
              {unexposed.map((r) => (
                <UnexposedCard key={r.id} result={r} />
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === "insights" && (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="flex items-center gap-2 font-medium text-sm text-gray-700">
                <span className="w-7 h-7 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                  <IconLink className="w-4 h-4" />
                </span>
                AI 인용 출처 TOP 10
              </span>
            </div>

            {sourceFrequency.length === 0 ? (
              <div className="text-sm text-gray-400 py-8 text-center">인용된 출처가 없습니다</div>
            ) : (
              <ol className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {sourceFrequency.map((s, i) => (
                  <li key={s.domain} className="flex items-center gap-3 text-sm">
                    <span className="w-6 h-6 flex items-center justify-center rounded-full bg-sky-600 text-white text-xs shrink-0">
                      {i + 1}
                    </span>
                    <a
                      href={`https://${s.domain}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 text-gray-700 truncate hover:text-blue-600 hover:underline"
                    >
                      {s.domain}
                    </a>
                    <span className="flex items-center gap-3 text-xs text-gray-500 shrink-0">
                      <ProviderCountDots counts={s.counts} providers={providers} />
                      <span className="text-gray-400">총 {s.total}회</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <ContentPlanCard clientId={clientId} />
        </div>
      )}
    </div>
  );
}
