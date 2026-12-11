"use client";

import type { ReactNode } from "react";
import type { ClientSummary, Keyword } from "@/lib/types";
import { selfAnswerRates } from "@/lib/aggregate";
import { PROVIDER_META, SHOWN_PROVIDERS } from "@/lib/providers";
import { volumeLabel } from "@/lib/reportText";
import { BarRow, CardTitle } from "./ui";
import { IconMapPin, IconSearch, IconTrophy } from "./icons";

/**
 * AI 노출현황 맨 위 요약: 지금 얼마나 보이는지 · 지난달보다 나아졌는지 · 경쟁 병원 중 몇 위인지 · 먼저 할 일,
 * 그 아래 질문별 추천 확률과 경쟁 병원 순위를 막대로.
 * 예전엔 들어오자마자 질문 설정 목록부터 보여서, 결과를 보려면 한참 내려가야 했다(2026-12 마케터 관점 점검).
 * 2026-12 디자인 정리: 숫자 하나를 크게, 목록은 글 대신 막대로.
 * 숫자는 모두 최근 8주·지금 측정 방식 기준이고, AI별 비율을 같은 무게로 평균한다(경쟁분석·리포트와 같은 값).
 */
function Tile({ label, help, children, className = "" }: { label: string; help?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`card px-5 py-4 ${className}`} title={help}>
      <div className="text-[13px] font-medium text-gray-500">{label}</div>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function MiniBar({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px] text-gray-500">
      <span className="w-14 shrink-0 truncate">{label}</span>
      <div className="flex-1 h-1.5 rounded-full bg-gray-100">
        <div className="h-1.5 rounded-full" style={{ width: `${value}%`, background: color }} />
      </div>
      <span className="w-8 text-right tabular-nums text-gray-700 font-medium">{value}%</span>
    </div>
  );
}

const pct = (count: number, total: number) => (total ? Math.round((count / total) * 100) : 0);

export function SummaryCard({
  summary,
  clientName,
  keywords = [],
  onOpenCompetitors,
}: {
  summary: ClientSummary | null;
  clientName: string;
  keywords?: Keyword[];
  onOpenCompetitors?: () => void;
}) {
  if (!summary) {
    return (
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card h-[132px] animate-pulse" />
        ))}
      </div>
    );
  }
  if (summary.overall.total === 0) return null;

  const self = selfAnswerRates({ count: summary.overall.count, total: summary.overall.total, byProvider: summary.byProvider });
  const providers = SHOWN_PROVIDERS.filter((p) => summary.byProvider[p]?.total);
  const weeks = Math.round(summary.windowDays / 7);
  const diff = summary.change ? summary.change.now - summary.change.before : null;
  const onlySome = summary.change && summary.change.providers.length < providers.length;

  // 질문별: 검색량 많은 순. 최근 8주에 잰 질문만
  const questions = keywords
    .map((k) => ({ k, t: summary.keywords[k.id] }))
    .filter((q) => q.t && q.t.total > 0)
    .sort((a, b) => (b.k.search_volume ?? -1) - (a.k.search_volume ?? -1));

  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile label={`AI 추천 확률 · 최근 ${weeks}주`} help={`${summary.runDays}회 측정. AI마다 '답변 100번 중 몇 번'을 구해 같은 무게로 평균했습니다`}>
          <div className="text-[32px] leading-none font-bold text-gray-900 tabular-nums">
            {self.rate ?? "-"}
            <span className="text-lg font-semibold text-gray-500 ml-0.5">%</span>
          </div>
          <div className="mt-3 space-y-1">
            {providers.map((p) => {
              const t = summary.byProvider[p]!;
              return <MiniBar key={p} label={PROVIDER_META[p].label} value={pct(t.count, t.total)} color={PROVIDER_META[p].color} />;
            })}
          </div>
        </Tile>

        <Tile
          label="지난 4주 대비"
          help={
            onlySome && summary.change
              ? `${summary.change.providers.map((p) => PROVIDER_META[p].label).join("·")}만 비교했습니다. 나머지 AI는 최근에 재기 시작해 이전 기록이 없습니다`
              : undefined
          }
        >
          {diff === null || !summary.change ? (
            <>
              <div className="text-[32px] leading-none font-bold text-gray-300">-</div>
              <div className="text-[11px] text-gray-400 mt-3">비교할 이전 측정이 아직 없어요</div>
            </>
          ) : (
            <>
              <div
                className={`text-[32px] leading-none font-bold tabular-nums ${
                  diff > 0 ? "text-emerald-600" : diff < 0 ? "text-red-500" : "text-gray-700"
                }`}
              >
                {diff > 0 ? "+" : diff < 0 ? "−" : ""}
                {Math.abs(diff)}
                <span className="text-lg font-semibold ml-0.5">%p</span>
              </div>
              <div className="mt-3 space-y-1">
                <MiniBar label="그 전 4주" value={summary.change.before} color="#cbd5e1" />
                <MiniBar label="최근 4주" value={summary.change.now} color={diff < 0 ? "#f87171" : "#34d399"} />
              </div>
              {onlySome && (
                <div className="text-[11px] text-gray-400 mt-1.5">
                  {summary.change.providers.map((p) => PROVIDER_META[p].label).join("·")}만 비교
                </div>
              )}
            </>
          )}
        </Tile>

        <Tile label="경쟁 병원 중 순위">
          {summary.rank ? (
            <button className="text-left w-full" onClick={onOpenCompetitors} title="경쟁분석에서 전체 순위 보기">
              <div className="text-[32px] leading-none font-bold text-gray-900 tabular-nums">
                {summary.rank.position}
                <span className="text-lg font-semibold text-gray-500 ml-0.5">위</span>
                <span className="text-sm font-medium text-gray-400 ml-1.5">/ {summary.rank.of}곳</span>
              </div>
              <div className="text-[11px] text-gray-500 mt-3 leading-relaxed">
                {summary.rank.leader ? (
                  <>
                    1위 <b className="text-gray-700">{summary.rank.leader.name}</b> {summary.rank.leader.rate ?? "-"}%
                  </>
                ) : (
                  <>AI가 가장 많이 추천하는 곳이 {clientName}입니다</>
                )}
              </div>
            </button>
          ) : (
            <div className="text-[32px] leading-none font-bold text-gray-300">-</div>
          )}
        </Tile>

        <Tile label="먼저 할 일" className={summary.action?.kind === "location" ? "bg-red-50!" : ""}>
          {summary.action ? (
            <>
              <div
                className={`flex items-start gap-1.5 text-sm font-semibold leading-snug ${
                  summary.action.kind === "location" ? "text-red-700" : "text-gray-900"
                }`}
              >
                {summary.action.kind === "location" && <IconMapPin className="w-4 h-4 shrink-0 mt-0.5" />}
                {summary.action.title}
              </div>
              <div className={`text-[11px] mt-2 leading-relaxed ${summary.action.kind === "location" ? "text-red-600/80" : "text-gray-400"}`}>
                {summary.action.detail ?? (summary.action.kind === "content" ? "자세한 페이지 설계는 경쟁분석 > 인사이트" : null)}
              </div>
            </>
          ) : (
            <div className="text-sm text-gray-400">지금은 따로 할 일이 없어요</div>
          )}
        </Tile>
      </div>

      {(questions.length > 0 || summary.ranking.length > 0) && (
        <div className="grid lg:grid-cols-2 gap-4">
          {questions.length > 0 && (
            <div className="card px-5 py-4">
              <CardTitle
                icon={<IconSearch className="w-4 h-4" />}
                title="질문별 AI 추천 확률"
                right={`최근 ${weeks}주`}
                help="검색량 많은 질문부터. 빨간 막대는 추천 확률이 40% 아래인 질문입니다"
              />
              {questions.map(({ k, t }) => {
                const rate = pct(t.count, t.total);
                return (
                  <BarRow
                    key={k.id}
                    label={k.text}
                    sub={k.search_volume != null ? `월 ${volumeLabel({ volume: k.search_volume, volumeNote: k.search_volume_note })}` : undefined}
                    value={`${rate}%`}
                    percent={rate}
                    tone={rate < 40 ? "weak" : "normal"}
                    title={`${t.count}/${t.total}회 추천`}
                  />
                );
              })}
            </div>
          )}

          {summary.ranking.length > 0 && (
            <div className="card px-5 py-4">
              <CardTitle
                icon={<IconTrophy className="w-4 h-4" />}
                title="경쟁 병원 순위"
                right={
                  onOpenCompetitors && (
                    <button className="text-blue-600 hover:underline" onClick={onOpenCompetitors}>
                      전체 보기
                    </button>
                  )
                }
                help="AI 답변 100번 중 몇 번 이름이 나왔는지를 AI별로 구해 평균한 값입니다"
              />
              {summary.ranking.map((r) => (
                <BarRow
                  key={`${r.position}-${r.name}`}
                  rank={r.position}
                  label={r.isSelf ? `${r.name} (우리)` : r.name}
                  value={`${r.rate ?? "-"}%`}
                  percent={r.rate ?? 0}
                  tone={r.isSelf ? "self" : "normal"}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
