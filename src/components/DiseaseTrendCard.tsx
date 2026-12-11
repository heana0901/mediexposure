"use client";

import { useCallback, useEffect, useState } from "react";
import type { DiseaseTrendItem, DiseaseTrendSummary } from "@/lib/types";
import { api } from "@/lib/api";
import { IconTrendingUp } from "./icons";

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "-" : n.toLocaleString("ko-KR"));

/** 연도별 환자 수 작은 꺾은선 */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 64;
  const h = 18;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`)
    .join(" ");
  return (
    <svg width={w} height={h} className="inline-block align-middle" aria-hidden>
      <polyline points={points} fill="none" stroke="#2563eb" strokeWidth="1.5" />
    </svg>
  );
}

function ChangeBadge({ change }: { change: DiseaseTrendItem["change"] }) {
  if (!change) return <span className="text-gray-400">-</span>;
  const up = change.pct > 0;
  return (
    <span className={up ? "text-red-600" : change.pct < 0 ? "text-blue-600" : "text-gray-500"}>
      {up ? "▲" : change.pct < 0 ? "▼" : ""}
      {Math.abs(change.pct)}%
      <span className="text-gray-400 text-[11px]">
        {" "}
        ({change.from}→{change.to})
      </span>
    </span>
  );
}

/** 이 질환 환자가 어디서 치료받는지. 우리와 같은 종별을 굵게 */
function GradeLine({ shares, ownGrade }: { shares: Record<string, number> | null; ownGrade: string | null }) {
  if (!shares) return <span className="text-gray-400">-</span>;
  const order = ["의원급", "병원급", "종합병원", "상급종합병원"];
  return (
    <span className="whitespace-nowrap">
      {order
        .filter((g) => shares[g] !== undefined)
        .map((g, i) => (
          <span key={g} className={g === ownGrade ? "font-semibold text-gray-900" : "text-gray-500"}>
            {i > 0 && " · "}
            {g.replace("상급종합병원", "상급종합").replace("종합병원", "종합")} {shares[g]}%
          </span>
        ))}
    </span>
  );
}

/**
 * 질환 환자 수 추이(건강보험심사평가원) 대비 검색량·AI 추천.
 * "환자는 늘어나는데 AI가 우리를 덜 추천하는 질환"을 먼저 손보도록 짚어 준다.
 */
export function DiseaseTrendCard({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [state, setState] = useState<{ clientId: string; data: DiseaseTrendSummary | null; error: string | null } | null>(
    null
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getDiseaseTrends(clientId)
      .then((data) => !cancelled && setState({ clientId, data, error: null }))
      .catch((e: Error) => !cancelled && setState({ clientId, data: null, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [clientId, reloadKey]);

  const editCode = useCallback(
    async (keywordId: string, text: string, current: string) => {
      const input = window.prompt(
        `「${text}」의 질병코드(KCD 3단, 예: M51 허리디스크, I83 하지정맥류, K64 치핵)\n비우면 '질환 아님'으로 둡니다.`,
        current
      );
      if (input === null) return;
      setSaving(keywordId);
      try {
        await api.setDiseaseCode(clientId, keywordId, input);
        setState(null);
        setReloadKey((k) => k + 1);
      } catch (e) {
        window.alert(e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(null);
      }
    },
    [clientId]
  );

  const loading = state?.clientId !== clientId;
  const data = loading ? null : (state?.data ?? null);
  const flagged = data?.items.filter((i) => i.growingButLow) ?? [];
  const regionLabel = data?.region ?? "전국";

  return (
    <div className="border border-gray-100 rounded-xl bg-white shadow-sm p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <span className="flex items-center gap-2 font-medium text-sm text-gray-700">
          <span className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <IconTrendingUp className="w-4 h-4" />
          </span>
          질환 추세 대비 AI 노출
        </span>
        <span className="text-xs text-gray-400">건강보험심사평가원 질병통계(연 단위) · 네이버 월간 검색량 · AI 추천(대표 수치 기준)</span>
      </div>

      {loading ? (
        <div className="text-sm text-gray-400 py-6 text-center">
          심평원 질병 통계를 불러오는 중... (처음엔 질문마다 질병을 정하고 2019년부터 통계를 모아 1분쯤 걸립니다)
        </div>
      ) : state?.error ? (
        <div className="text-xs text-red-500">{state.error}</div>
      ) : !data ? null : (
        <>
          {data.warning && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mb-3 flex items-center justify-between gap-2">
              <span>{data.warning}</span>
              <button
                className="shrink-0 text-amber-900 underline"
                onClick={() => {
                  setState(null);
                  setReloadKey((k) => k + 1);
                }}
              >
                다시 불러오기
              </button>
            </div>
          )}

          {flagged.length > 0 && (
            <div className="text-sm text-rose-800 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 mb-3 leading-relaxed">
              환자는 늘고 있는데 AI가 {clientName}을(를) 덜 추천하는 질환:{" "}
              <b>{flagged.map((f) => f.name).join(", ")}</b>. 이 질환 질문부터 콘텐츠를 보강하면 효과가 큽니다.
            </div>
          )}

          {data.items.length === 0 ? (
            <div className="text-sm text-gray-400 py-4 text-center">
              {data.pending.length ? "질문마다 질병을 정하는 중입니다." : "질환으로 볼 수 있는 질문이 아직 없습니다."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              {/* 좁은 화면에서 칸이 한 글자씩 접히지 않게, 줄이지 말고 가로로 밀어 보게 한다 */}
              <table className="w-full min-w-[820px] text-xs">
                <thead>
                  <tr className="text-gray-400 border-b border-gray-100 whitespace-nowrap">
                    <th className="text-left font-normal py-2 pr-3">질환</th>
                    <th className="text-right font-normal py-2 px-2">{regionLabel} 환자 수</th>
                    <th className="text-left font-normal py-2 px-2">추이</th>
                    <th className="text-right font-normal py-2 px-2">변화</th>
                    <th className="text-right font-normal py-2 px-2">월 검색량</th>
                    <th className="text-right font-normal py-2 px-2">AI 추천</th>
                    <th className="text-left font-normal py-2 px-2" title="전국 기준. 우리 병원과 같은 종별을 굵게 표시">
                      치료받는 곳(전국)
                    </th>
                    <th className="text-left font-normal py-2 pl-2">환자층(전국)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => {
                    const series = item.years
                      .map((y) => (data.region ? y.region : y.national))
                      .filter((v): v is number => v !== null);
                    return (
                      <tr
                        key={item.code}
                        className={`border-b border-gray-50 align-top ${item.growingButLow ? "bg-rose-50/50" : ""}`}
                      >
                        <td className="py-2 pr-3 min-w-[160px]">
                          <div className="font-medium text-gray-800">
                            {item.name} <span className="text-gray-400 font-normal">{item.code}</span>
                          </div>
                          <div className="text-gray-400 mt-0.5">
                            {item.keywords.map((k, i) => (
                              <span key={k.id}>
                                {i > 0 && ", "}
                                <button
                                  className="hover:underline disabled:opacity-50"
                                  title="질병코드 바꾸기"
                                  disabled={saving === k.id}
                                  onClick={() => editCode(k.id, k.text, item.code)}
                                >
                                  {k.text}
                                </button>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right text-gray-800 whitespace-nowrap">
                          {fmt(data.region ? item.regionLatest : item.nationalLatest)}명
                          {item.latestYear && <div className="text-gray-400 text-[11px]">{item.latestYear}년</div>}
                        </td>
                        <td className="py-2 px-2">
                          <Sparkline values={series} />
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap">
                          <ChangeBadge change={item.change} />
                        </td>
                        <td className="py-2 px-2 text-right text-gray-700 whitespace-nowrap">
                          {item.volume === null ? "-" : `${fmt(item.volume)}회`}
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap">
                          {item.rate === null ? (
                            <span className="text-gray-400">-</span>
                          ) : (
                            <span className={item.rate < 50 ? "text-red-600 font-semibold" : "text-gray-800 font-semibold"}>
                              {item.rate}%<span className="text-gray-400 font-normal"> ({item.hits}/{item.total})</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <GradeLine shares={item.gradeShares} ownGrade={data.ownGrade} />
                        </td>
                        <td className="py-2 pl-2 text-gray-600 whitespace-nowrap">
                          {item.femalePct !== null && `여성 ${item.femalePct}%`}
                          {item.topAge && ` · ${item.topAge} 최다`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {(data.nonDisease.length > 0 || data.pending.length > 0) && (
            <div className="text-xs text-gray-400 mt-3 leading-relaxed">
              {data.nonDisease.length > 0 && (
                <div>
                  질환이 아닌 질문(진료과·시술명이라 뺌):{" "}
                  {data.nonDisease.map((k, i) => (
                    <span key={k.id}>
                      {i > 0 && ", "}
                      <button
                        className="hover:underline disabled:opacity-50"
                        title="질병코드 지정하기"
                        disabled={saving === k.id}
                        onClick={() => editCode(k.id, k.text, "")}
                      >
                        {k.text}
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {data.pending.length > 0 && <div>질병을 아직 정하지 못한 질문: {data.pending.map((k) => k.text).join(", ")}</div>}
            </div>
          )}

          <div className="text-[11px] text-gray-400 mt-3 leading-relaxed">
            환자 수는 건강보험 청구 기준 연간 환자 수이고, 지역은 환자가 진료받은 의료기관이 있는 시·도입니다(월별·시군구별은
            공개되지 않음). 질문 이름을 누르면 질병코드를 바꿀 수 있습니다.
            {data.ownGrade && <> 치료받는 곳의 굵은 글씨는 {clientName}과 같은 종별({data.ownGrade})입니다.</>}
          </div>
        </>
      )}
    </div>
  );
}
