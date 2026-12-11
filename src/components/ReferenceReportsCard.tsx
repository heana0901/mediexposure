"use client";

import { useEffect, useState } from "react";
import type { ReferenceReport } from "@/lib/types";
import { api } from "@/lib/api";
import { isProvider, PROVIDER_META, PROVIDERS } from "@/lib/providers";

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "-" : `${v}%`);
const ratio = (t: { count: number; total: number } | null | undefined) =>
  t && t.total > 0 ? `${Math.round((t.count / t.total) * 100)}% (${t.count}/${t.total}회)` : "-";
const md = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}`;
};
const label = (p: string) => (isProvider(p) ? PROVIDER_META[p].label : p);

/**
 * 예전 측정 리포트(메일에 남은 요약). 측정 방식이 지금과 달라 위 그래프와 섞지 않고 따로 보여준다.
 * 없으면 아무것도 그리지 않는다.
 */
export function ReferenceReportsCard({ clientId }: { clientId: string }) {
  const [state, setState] = useState<{ clientId: string; reports: ReferenceReport[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getReferenceReports(clientId)
      .then(({ reports }) => !cancelled && setState({ clientId, reports }))
      .catch(() => !cancelled && setState({ clientId, reports: [] }));
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const reports = state?.clientId === clientId ? state.reports : [];
  if (reports.length === 0) return null;

  return (
    <div className="mt-6 border border-dashed border-gray-300 rounded-xl bg-gray-50/60 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <span className="font-medium text-sm text-gray-700">예전 측정 (참고용)</span>
        <span className="text-xs text-gray-400">위 그래프·대표 수치에는 넣지 않았습니다</span>
      </div>
      <div className="text-xs text-gray-500 mb-4 leading-relaxed">
        2026-09-03 이전 측정 결과는 데이터에서 지워져, 당시 메일로 보낸 리포트의 요약 수치만 옮겨 두었습니다. 질문 방식과 AI 모델이
        지금과 달라 지금 수치와 바로 비교하지 말고 흐름만 참고하세요.
      </div>

      {reports.map((r) => {
        // jsonb는 키 순서를 지키지 않으므로(gemini가 먼저 옴) 화면 순서는 PROVIDERS 기준으로 맞춘다
        const stored = Object.keys(r.by_provider ?? {});
        const providers = [
          ...PROVIDERS.filter((p) => stored.includes(p)),
          ...stored.filter((p) => !isProvider(p)),
        ] as string[];
        return (
          <div key={r.id} className="bg-white border border-gray-100 rounded-lg p-3 mb-3 last:mb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-gray-800">
                {md(r.period_start)} ~ {md(r.period_end)}
                <span className="ml-2 font-semibold text-gray-900">{ratio(r.overall)}</span>
              </span>
              <span className="text-xs text-gray-500">
                {providers.map((p, i) => (
                  <span key={p}>
                    {i > 0 && " · "}
                    {label(p)} {ratio(r.by_provider?.[p])}
                  </span>
                ))}
              </span>
            </div>
            {r.method_note && <div className="text-[11px] text-gray-400 mt-1">{r.method_note}</div>}

            <div className="grid md:grid-cols-2 gap-4 mt-3">
              {r.daily && r.daily.length > 0 && (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-gray-400 border-b border-gray-100">
                      <th className="text-left font-normal py-1">날짜</th>
                      {providers.map((p) => (
                        <th key={p} className="text-right font-normal py-1">
                          {label(p)}
                        </th>
                      ))}
                      <th className="text-right font-normal py-1">전체</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.daily.map((d) => (
                      <tr key={d.date} className="border-b border-gray-50">
                        <td className="py-1 text-gray-500">{md(d.date)}</td>
                        {providers.map((p) => (
                          <td
                            key={p}
                            className="py-1 text-right"
                            style={{ color: isProvider(p) ? PROVIDER_META[p].color : undefined }}
                          >
                            {pct(d.rates[p])}
                          </td>
                        ))}
                        <td className="py-1 text-right font-semibold text-gray-800">{pct(d.overall)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {r.competitors && r.competitors.length > 0 && (
                <div>
                  <div className="text-xs text-gray-400 mb-1">당시 경쟁병원 TOP {r.competitors.length}</div>
                  <ol className="text-xs text-gray-700 space-y-1">
                    {r.competitors.map((c, i) => (
                      <li key={c.name} className="flex justify-between gap-2">
                        <span>
                          {i + 1}. {c.name}
                        </span>
                        <span className="text-gray-400 whitespace-nowrap">
                          {providers.map((p) => c.counts[p] ?? 0).join(" / ")} · 총 {c.total}회
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>

            {r.note && <div className="text-xs text-gray-500 mt-3 leading-relaxed">{r.note}</div>}
            <div className="text-[11px] text-gray-400 mt-2">출처: {r.source}</div>
          </div>
        );
      })}
    </div>
  );
}
