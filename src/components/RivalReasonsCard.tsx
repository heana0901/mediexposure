"use client";

import { useEffect, useState } from "react";
import type { ExposureTally, RivalReasons } from "@/lib/types";
import { api } from "@/lib/api";
import { providerLabel } from "@/lib/providers";
import { CardTitle } from "./ui";
import { IconHelp } from "./icons";
import { LoadingBox } from "./LoadingBox";

/**
 * 왜 경쟁 병원이 더 추천되나 (경쟁분석 > 인사이트 맨 위). 계산은 lib/rivalReasons.ts.
 * 2026-12-31 "왜 다른 병원이 더 많이 추천되는지, 어떻게 해야 하는지"를 박진영병원 답변을 직접 읽어 답한 것을
 * 다른 병원도 볼 수 있게 화면으로 옮겼다. 순위표는 '누가' 더 추천되는지만 보여 줘서 '왜'와 '할 일'이 빠져 있었다.
 */
const pct = (t: ExposureTally) => (t.total ? Math.round((t.count / t.total) * 100) : 0);

function RateBar({ label, tally, tone }: { label: string; tally: ExposureTally; tone: "good" | "bad" }) {
  return (
    <div className="flex items-center gap-3 text-[13px]">
      <span className="w-28 shrink-0 text-gray-600">{label}</span>
      <div className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
        <div className={`h-full rounded-full ${tone === "good" ? "bg-blue-500" : "bg-red-400"}`} style={{ width: `${Math.max(pct(tally), 2)}%` }} />
      </div>
      <span className="w-28 shrink-0 text-right tabular-nums text-gray-800">
        <b>{pct(tally)}%</b> <span className="text-xs text-gray-400">({tally.total}개 중 {tally.count})</span>
      </span>
    </div>
  );
}

export function RivalReasonsCard({ clientId, entityLabel }: { clientId: string; entityLabel: string }) {
  const [state, setState] = useState<{ clientId: string; data: RivalReasons | null; error: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getRivalReasons(clientId)
      .then((data) => !cancelled && setState({ clientId, data, error: null }))
      .catch((err) => !cancelled && setState({ clientId, data: null, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const current = state?.clientId === clientId ? state : null;
  if (!current) return <LoadingBox compact label="답변을 읽어 이유를 세는 중입니다" />;
  if (current.error) return <div className="rounded-2xl bg-red-50 px-5 py-3 text-sm text-red-700">{current.error}</div>;
  const data = current.data;
  if (!data || data.answers === 0 || (data.findings.length === 0 && data.intros.length === 0)) return null;

  const rivals = data.intros.filter((i) => !i.isSelf);
  const me = data.intros.find((i) => i.isSelf);

  return (
    <div className="card p-5">
      <CardTitle
        icon={<IconHelp className="w-4 h-4" />}
        title={`왜 경쟁 ${entityLabel}이 더 추천되나`}
        help="AI에게 이유를 묻지 않고, 최근 측정 답변의 글과 출처를 직접 세어 찾았습니다. 같은 답변이면 늘 같은 결과가 나옵니다"
        right={<span>답변 {data.answers}개 기준</span>}
      />

      {data.findings.length > 0 ? (
        <ul className="space-y-1.5 text-[13px] text-gray-800 leading-relaxed">
          {data.findings.map((line) => (
            <li key={line} className="flex gap-2">
              <span className="text-gray-300">•</span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-[13px] text-gray-500">답변에서 뚜렷한 차이를 찾지 못했습니다. 측정이 더 쌓이면 다시 확인하세요.</div>
      )}

      {data.actions.length > 0 && (
        <div className="mt-4 rounded-xl bg-blue-50 px-4 py-3">
          <div className="text-xs font-bold text-blue-800 mb-1.5">더 추천받으려면</div>
          <ol className="space-y-1.5 text-[13px] text-blue-900 leading-relaxed list-decimal pl-4">
            {data.actions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </div>
      )}

      <div className="mt-5 grid lg:grid-cols-2 gap-x-8 gap-y-5 items-start">
        <div>
          <div className="text-xs font-semibold text-gray-500 mb-2">우리 홈페이지를 읽은 답변 · 안 읽은 답변에서 추천된 비율</div>
          {data.citation.length === 0 ? (
            <div className="text-xs text-gray-400 leading-relaxed">
              비교할 만큼 답변이 없습니다. 우리 홈페이지가 출처로 쓰인 답변과 쓰이지 않은 답변이 AI별로 3개 이상씩 있어야 합니다.
            </div>
          ) : (
            <div className="space-y-3">
              {data.citation.map((c) => (
                <div key={c.provider}>
                  <div className="text-[13px] font-semibold text-gray-900 mb-1">
                    {providerLabel(c.provider)}
                    {c.uncertain && <span className="ml-1.5 text-[11px] font-normal text-amber-600">답변 수가 적어 우연일 수 있음</span>}
                  </div>
                  <div className="space-y-1">
                    <RateBar label="홈페이지를 읽음" tally={c.cited} tone="good" />
                    <RateBar label="읽지 않음" tally={c.uncited} tone="bad" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {data.missSources.length > 0 && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-gray-500 mb-1.5">우리가 빠진 답변 {data.missAnswers}개에서 AI가 읽은 사이트</div>
              <div className="flex flex-wrap gap-1.5">
                {data.missSources.map((s) => (
                  <a
                    key={s.host}
                    href={`https://${s.host}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg bg-gray-100 px-2 py-1 text-xs text-gray-700 hover:bg-gray-200"
                  >
                    {s.host} <span className="text-gray-400">{s.count}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        <div>
          <div className="text-xs font-semibold text-gray-500 mb-2">AI가 {entityLabel}마다 붙이는 소개말</div>
          <ul className="space-y-3">
            {[...(me ? [me] : []), ...rivals].map((i) => (
              <li key={i.name} className={i.isSelf ? "rounded-xl bg-blue-50 -mx-2 px-2 py-2" : ""}>
                <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                  <b className={i.isSelf ? "text-blue-700" : "text-gray-900"}>{i.name}</b>
                  <span className="text-[11px] text-gray-400">
                    소개 {i.mentions}번{i.grouped > 0 && ` · 그중 ${i.grouped}번은 다른 ${entityLabel}과 한 줄에 묶임`}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {i.terms.length === 0 ? (
                    <span className="text-xs text-gray-400">되풀이해 붙는 말이 없습니다</span>
                  ) : (
                    i.terms.map((t) => (
                      <span
                        key={t.term}
                        title={t.sharedWith.length ? `${t.sharedWith.join(", ")}에도 똑같이 붙는 말` : undefined}
                        className={`rounded-lg px-2 py-0.5 text-xs ${
                          t.sharedWith.length ? "bg-gray-100 text-gray-500" : i.isSelf ? "bg-blue-100 text-blue-800" : "bg-teal-50 text-teal-800"
                        }`}
                      >
                        {t.term} <span className="opacity-60">{Math.round((t.count / i.mentions) * 100)}%</span>
                        {t.sharedWith.length > 0 && <span className="opacity-70"> · 겹침</span>}
                      </span>
                    ))
                  )}
                </div>
                {i.quote && <div className="mt-1 text-[11px] text-gray-500 leading-relaxed">“{i.quote}”</div>}
              </li>
            ))}
          </ul>
          <div className="mt-2 text-[11px] text-gray-400 leading-relaxed">
            %는 그 {entityLabel}을 소개한 문장 중 이 말이 들어간 비율입니다. 회색 &lsquo;겹침&rsquo;은 다른 {entityLabel}에도 절반 넘게 붙는 말입니다. 소개말은 AI가 한 말이며 사실인지는 확인하지 않았습니다.
          </div>
        </div>
      </div>
    </div>
  );
}
