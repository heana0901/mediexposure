"use client";

import type { ClientSummary } from "@/lib/types";
import { selfAnswerRates } from "@/lib/aggregate";
import { PROVIDER_META, SHOWN_PROVIDERS } from "@/lib/providers";

/**
 * AI 노출현황 맨 위 요약: 지금 얼마나 보이는지 · 지난달보다 나아졌는지 · 경쟁 병원 중 몇 위인지 · 먼저 할 일.
 * 예전엔 들어오자마자 질문 설정 목록부터 보여서, 결과를 보려면 한참 내려가야 했다(2026-12 마케터 관점 점검).
 * 숫자는 모두 최근 8주·지금 측정 방식 기준이고, AI별 비율을 같은 무게로 평균한다(경쟁분석·리포트와 같은 값).
 */
function Tile({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white shadow-sm px-4 py-3">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1">{children}</div>
      {sub && <div className="text-[11px] text-gray-400 mt-1 leading-relaxed">{sub}</div>}
    </div>
  );
}

export function SummaryCard({
  summary,
  clientName,
  onOpenCompetitors,
}: {
  summary: ClientSummary | null;
  clientName: string;
  onOpenCompetitors?: () => void;
}) {
  if (!summary) {
    return <div className="rounded-xl border border-gray-100 bg-white shadow-sm px-4 py-6 text-sm text-gray-400 text-center">요약을 불러오는 중...</div>;
  }
  if (summary.overall.total === 0) return null;

  const self = selfAnswerRates({ count: summary.overall.count, total: summary.overall.total, byProvider: summary.byProvider });
  const providers = SHOWN_PROVIDERS.filter((p) => summary.byProvider[p]?.total);
  const weeks = Math.round(summary.windowDays / 7);
  const diff = summary.change ? summary.change.now - summary.change.before : null;
  const onlySome = summary.change && summary.change.providers.length < providers.length;

  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <Tile
        label={`AI 추천 확률 · 최근 ${weeks}주`}
        sub={providers
          .map((p) => {
            const t = summary.byProvider[p]!;
            return `${PROVIDER_META[p].label} ${Math.round((t.count / t.total) * 100)}%`;
          })
          .join(" · ")}
      >
        <span className="text-2xl font-semibold text-blue-600">{self.rate ?? "-"}%</span>
        <span className="text-xs text-gray-400"> {summary.runDays}회 측정</span>
      </Tile>

      <Tile
        label="지난 4주 대비"
        sub={
          summary.change
            ? `${summary.change.before}% → ${summary.change.now}%${
                onlySome ? ` · ${summary.change.providers.map((p) => PROVIDER_META[p].label).join("·")}만 비교(나머지는 새로 재기 시작)` : ""
              }`
            : "비교할 이전 측정이 아직 없습니다"
        }
      >
        {diff === null ? (
          <span className="text-2xl font-semibold text-gray-300">-</span>
        ) : (
          <span className={`text-2xl font-semibold ${diff > 0 ? "text-emerald-600" : diff < 0 ? "text-red-600" : "text-gray-600"}`}>
            {diff > 0 ? "▲" : diff < 0 ? "▼" : ""}
            {Math.abs(diff)}%p
          </span>
        )}
      </Tile>

      <Tile
        label="경쟁 병원 중 순위"
        sub={
          summary.rank?.leader
            ? `1위 ${summary.rank.leader.name} ${summary.rank.leader.rate ?? "-"}% · ${clientName} ${summary.rank.selfRate ?? "-"}%`
            : summary.rank
              ? `AI가 가장 많이 추천하는 곳이 ${clientName}입니다`
              : undefined
        }
      >
        {summary.rank ? (
          <button className="text-left" onClick={onOpenCompetitors} title="경쟁분석에서 전체 순위 보기">
            <span className="text-2xl font-semibold text-gray-900">{summary.rank.position}위</span>
            <span className="text-xs text-gray-400"> / {summary.rank.of}곳</span>
          </button>
        ) : (
          <span className="text-2xl font-semibold text-gray-300">-</span>
        )}
      </Tile>

      <Tile
        label="먼저 할 일"
        sub={summary.action?.detail ?? (summary.action?.kind === "content" ? "자세한 페이지 설계는 경쟁분석 > 인사이트" : undefined)}
      >
        {summary.action ? (
          <div className={`text-sm font-medium leading-snug ${summary.action.kind === "location" ? "text-red-700" : "text-gray-800"}`}>
            {summary.action.title}
          </div>
        ) : (
          <div className="text-sm text-gray-400">지금은 따로 할 일이 없습니다</div>
        )}
      </Tile>
    </div>
  );
}
