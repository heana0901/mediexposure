"use client";

import { useCallback, useEffect, useState } from "react";
import type { DiseaseTrendSummary } from "@/lib/types";
import { api } from "@/lib/api";
import { IconTrendingUp } from "./icons";
import { CardTitle } from "./ui";

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "-" : n.toLocaleString("ko-KR"));

/** 추정치는 끝자리까지 쓰면 정확한 값처럼 보여서 100명(1,000명 미만은 10명) 단위로 끊는다 */
const roundEstimate = (n: number) => (n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);

/** 막대 위에 붙이는 짧은 수: 483,623 → 48.4만 */
const short = (n: number) => (n >= 10_000 ? `${(n / 10_000).toFixed(n >= 1_000_000 ? 0 : 1)}만` : n.toLocaleString("ko-KR"));

type BarPoint = { label: string; value: number };

/**
 * 막대그래프(연도별 환자 수, 월별 검색량). 화면 폭에 맞춰 늘어나고 마지막 막대를 진하게 칠한다.
 * 예전엔 표 한 줄 안의 작은 꺾은선이라 가로로 길게 밀어야 보였다(2026-12 요청으로 카드형으로 바꿈).
 * 막대가 많으면(월별 24개) 글자가 겹치므로 아래 이름은 labelEvery 칸마다, 위 숫자는 가장 큰 달·마지막 달만 쓴다.
 */
function BarChart({
  points,
  label,
  color = { strong: "#2563eb", soft: "#bfdbfe", text: "#1e3a8a" },
  labelEvery = 1,
}: {
  points: BarPoint[];
  label: string;
  color?: { strong: string; soft: string; text: string };
  labelEvery?: number;
}) {
  if (points.length === 0) return <div className="text-xs text-gray-400 py-8 text-center">통계가 아직 없습니다.</div>;
  // 카드 폭 전체를 쓰므로 가로로 길게: 640×220이면 넓은 화면에서 그래프가 지나치게 높아진다
  const W = 1100;
  const H = 200;
  const top = 24;
  const bottom = 24;
  const max = Math.max(...points.map((p) => p.value)) || 1;
  const maxIndex = points.findIndex((p) => p.value === max);
  const dense = points.length > 12;
  const slot = W / points.length;
  const barW = Math.min(56, slot * (dense ? 0.7 : 0.6));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={label}>
      <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} stroke="#e5e7eb" />
      {points.map((p, i) => {
        const h = ((H - top - bottom) * p.value) / max;
        const x = slot * i + (slot - barW) / 2;
        const last = i === points.length - 1;
        const showValue = !dense || last || i === maxIndex;
        const showLabel = last || (points.length - 1 - i) % labelEvery === 0;
        return (
          <g key={p.label}>
            <title>{`${p.label}: ${p.value.toLocaleString("ko-KR")}`}</title>
            <rect x={x} y={H - bottom - h} width={barW} height={h} rx={dense ? 3 : 6} fill={last ? color.strong : color.soft} />
            {showValue && (
              <text x={x + barW / 2} y={H - bottom - h - 6} textAnchor="middle" fontSize="13" fill={last ? color.text : "#6b7280"}>
                {short(p.value)}
              </text>
            )}
            {showLabel && (
              <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize="12" fill="#9ca3af">
                {p.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

type TrendItem = DiseaseTrendSummary["items"][number];
const compact = (s: string) => s.replace(/\s+/g, "");

/**
 * 월별 검색량 그래프 목록. 지역을 뺀 질환 검색어가 있으면 그것으로, 없으면(문장형 질문·예전 응답) 질문 그대로.
 * from: 지역을 떼어 낸 원래 질문(그대로면 없음)
 */
function searchCharts(item: TrendItem) {
  if (item.searchTerms?.length) {
    return item.searchTerms.map((t) => {
      const changed = t.questions.filter((q) => compact(q) !== compact(t.term));
      return { key: t.term, label: t.term, volume: t.volume, monthly: t.monthly, from: changed.join(", ") || null };
    });
  }
  return (item.keywordSearch ?? []).map((ks) => ({ key: ks.id, label: ks.text, volume: ks.volume, monthly: ks.monthly, from: null }));
}

/** 질문에서 떼어 낸 지역("덕양구 항문가려움" → "덕양구"). 새 측정 질문에 같은 지역을 붙이려고 쓴다 */
function placePrefix(item: TrendItem): string | null {
  for (const t of item.searchTerms ?? []) {
    for (const q of t.questions) {
      const at = q.lastIndexOf(t.term);
      const head = at > 0 && at + t.term.length === q.length ? q.slice(0, at).trim() : "";
      if (head) return head;
    }
  }
  return null;
}

type Priority = {
  item: TrendItem;
  /** 이 질환을 찾는 네이버 월 검색량: 질환 검색어 + 같은 질환 연관 검색어(겹치지 않음) */
  demand: number | null;
  /** AI가 우리를 추천하지 않은 비율만큼의 검색 수요(추정) */
  missed: number | null;
  /** 검색이 가장 많은 달(1~12). 월별 자료가 1년치 이상일 때만 */
  peakMonth: number | null;
  action: { text: string; tone: "red" | "amber" | "green" | "gray" };
};

/**
 * 질환별 우선순위: 검색 수요 × AI가 우리를 추천하지 않는 비율 = '놓치는 수요'가 큰 순.
 * 병원장·마케터는 그래프보다 "어떤 질환부터 손볼지" 한 줄을 원한다(2026-12 요청).
 * AI 추천률은 지역 질문 기준이고 수요는 질환 전체라 정확한 값이 아니므로 화면에 '추정'으로 적는다.
 * 아직 측정 결과가 없는 질환은 판단할 수 없어 맨 뒤로 보낸다.
 */
function diseasePriorities(items: TrendItem[]): Priority[] {
  return items
    .map((item) => {
      const termSum = (item.searchTerms ?? []).reduce((s, t) => s + (t.volume ?? 0), 0);
      const relatedSum = (item.related ?? []).reduce((s, r) => s + r.volume, 0);
      const demand = termSum + relatedSum || item.volume || null;
      const missed = demand !== null && item.rate !== null ? Math.round((demand * (100 - item.rate)) / 100) : null;

      const byMonth = new Array(12).fill(0);
      let months = 0;
      for (const t of item.searchTerms ?? []) {
        for (const m of t.monthly ?? []) byMonth[Number(m.month.slice(5, 7)) - 1] += m.count;
        months = Math.max(months, t.monthly?.length ?? 0);
      }
      const peak = byMonth.indexOf(Math.max(...byMonth));
      const peakMonth = months >= 12 && byMonth[peak] > 0 ? peak + 1 : null;

      const growing = (item.change?.pct ?? 0) > 0;
      const action: Priority["action"] =
        item.rate === null
          ? { text: "AI 측정 결과가 쌓이면 판단", tone: "gray" }
          : item.rate < 30
            ? { text: growing ? "환자도 늘고 있어 가장 먼저 보강" : "AI 추천이 낮아 먼저 보강", tone: "red" }
            : item.rate < 60
              ? { text: "보강하면 효과가 큼", tone: "amber" }
              : { text: "잘 되고 있음 · 유지", tone: "green" };
      return { item, demand, missed, peakMonth, action };
    })
    .sort((a, b) => (b.missed ?? -1) - (a.missed ?? -1) || (b.demand ?? 0) - (a.demand ?? 0));
}

const TONE = {
  red: "text-rose-700 bg-rose-50",
  amber: "text-amber-800 bg-amber-50",
  green: "text-emerald-700 bg-emerald-50",
  gray: "text-gray-500 bg-gray-100",
};

/** 카드 맨 위 '무엇부터 손볼지' 칸 */
function PriorityBox({ items, clientName }: { items: TrendItem[]; clientName: string }) {
  const list = diseasePriorities(items);
  const top = list.find((p) => p.missed !== null);
  return (
    <div className="rounded-2xl bg-white ring-1 ring-gray-200 p-4 mb-4">
      <div className="text-xs font-semibold text-gray-600 mb-1">
        무엇부터 손볼까
        <span
          className="font-normal text-gray-400"
          title="놓치는 검색 = 이 질환의 네이버 월 검색량(질환 검색어 + 같은 질환 연관 검색어) × AI가 우리 병원을 추천하지 않은 비율. AI 추천률은 측정 질문 기준이라 정확한 값이 아닌 추정입니다."
        >
          {" "}
          ⓘ
        </span>
      </div>
      {top ? (
        <div className="text-[15px] text-gray-900 leading-relaxed mb-3">
          지금 가장 먼저 손볼 질환은 <b>{top.item.name}</b>입니다. 한 달 약 <b>{fmt(top.demand)}회</b> 검색되는데 AI가{" "}
          {clientName}을(를) 추천하는 비율은 <b>{top.item.rate}%</b>라, 약 <b className="text-rose-700">{fmt(top.missed)}회</b>의
          검색 수요를 놓치고 있습니다(추정).
          {top.peakMonth && (
            <>
              {" "}
              이 질환은 <b>{top.peakMonth}월</b>에 검색이 가장 많으니 <b>{top.peakMonth === 1 ? 12 : top.peakMonth - 1}월</b>부터
              콘텐츠를 준비하세요.
            </>
          )}
        </div>
      ) : (
        <div className="text-sm text-gray-500 mb-3">AI 측정 결과가 쌓이면 질환별 우선순위를 알려 드립니다.</div>
      )}
      {list.length > 1 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-gray-400 text-left">
                <th className="font-normal py-1 pr-2">순위</th>
                <th className="font-normal py-1 pr-2">질환</th>
                <th className="font-normal py-1 pr-2 text-right">월 검색</th>
                <th className="font-normal py-1 pr-2 text-right">AI 추천</th>
                <th className="font-normal py-1 pr-2 text-right">환자 추세</th>
                <th className="font-normal py-1 pr-2 text-right">놓치는 검색(추정)</th>
                <th className="font-normal py-1 pr-2">검색 많은 달</th>
                <th className="font-normal py-1">할 일</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={p.item.code} className="border-t border-gray-100">
                  <td className="py-1.5 pr-2 text-gray-400 tabular-nums">{i + 1}</td>
                  <td className="py-1.5 pr-2 font-semibold text-gray-800">{p.item.name}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{fmt(p.demand)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{p.item.rate === null ? "-" : `${p.item.rate}%`}</td>
                  <td className="py-1.5 pr-2 text-right">{p.item.change ? <Pct pct={p.item.change.pct} /> : "-"}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums font-semibold text-rose-700">{fmt(p.missed)}</td>
                  <td className="py-1.5 pr-2 text-gray-600">{p.peakMonth ? `${p.peakMonth}월` : "-"}</td>
                  <td className="py-1.5">
                    <span className={`rounded px-1.5 py-0.5 ${TONE[p.action.tone]}`}>{p.action.text}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length === 1 && (
        <div className="text-xs">
          <span className={`rounded px-1.5 py-0.5 ${TONE[list[0].action.tone]}`}>{list[0].action.text}</span>
        </div>
      )}
    </div>
  );
}

/** 월 검색량 칸: 질환 검색어 + (지역이 붙어 따로 센) 질문 */
function volumeRows(item: TrendItem): { label: string; volume: number | null; question: boolean }[] {
  const terms = item.searchTerms ?? [];
  const termKeys = new Set(terms.map((t) => compact(t.term)));
  return [
    ...terms.map((t) => ({ label: t.term, volume: t.volume, question: false })),
    ...(item.keywordSearch ?? [])
      .filter((ks) => !termKeys.has(compact(ks.text)))
      .map((ks) => ({ label: ks.text, volume: ks.volume, question: true })),
  ];
}

type Monthly = { monthly: { month: string; count: number }[] | null; note: string | null };

/**
 * 연관 검색어 칩. 누르면 그 검색어의 월별 검색량 그래프가 아래에 열린다(여러 개 동시에 가능).
 * 월별 값은 누를 때만 가져온다: 처음부터 다 물으면 데이터랩 하루 한도를 금방 쓴다(api/disease-trends/monthly).
 */
function RelatedKeywords({
  clientId,
  related,
  place,
  onAddKeyword,
}: {
  clientId: string;
  related: NonNullable<TrendItem["related"]>;
  /** 측정 질문에 붙일 지역(예: 덕양구) */
  place: string | null;
  onAddKeyword?: (text: string) => Promise<void>;
}) {
  const [open, setOpen] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Record<string, Monthly | "loading">>({});
  const [added, setAdded] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState<string | null>(null);

  /**
   * 검색이 많은 연관 검색어를 AI 측정 질문으로 올린다(2026-12 요청: 월 10회짜리 질문만 재고 있었다).
   * 질환 이름만 물으면 AI는 병원 대신 질환 설명을 하므로, 기존 질문의 지역을 붙여 "덕양구 치질"처럼 제안한다.
   * 질문이 늘면 측정 때 AI에 묻는 횟수도 늘어서, 바로 넣지 않고 문구를 확인·수정받는다.
   */
  const addQuestion = async (keyword: string) => {
    if (!onAddKeyword) return;
    const input = window.prompt(
      `「${keyword}」을(를) AI 측정 질문으로 추가합니다.\n` +
        "AI가 병원을 추천하게 하려면 지역을 붙이는 게 좋습니다. 문구를 고칠 수 있습니다.\n" +
        "(질문이 늘면 다음 측정부터 AI에 묻는 횟수도 늘어납니다)",
      place ? `${place} ${keyword}` : keyword
    );
    const text = input?.trim();
    if (!text) return;
    setAdding(keyword);
    try {
      await onAddKeyword(text);
      setAdded((m) => ({ ...m, [keyword]: text }));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(null);
    }
  };

  const toggle = (keyword: string, volume: number) => {
    if (open.includes(keyword)) {
      setOpen(open.filter((k) => k !== keyword));
      return;
    }
    setOpen([...open, keyword]);
    if (loaded[keyword]) return;
    setLoaded((m) => ({ ...m, [keyword]: "loading" }));
    api
      .getKeywordMonthly(clientId, keyword, volume)
      .then((res) => setLoaded((m) => ({ ...m, [keyword]: res })))
      .catch((e: Error) => setLoaded((m) => ({ ...m, [keyword]: { monthly: null, note: e.message } })));
  };

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {related.map((r) => {
          const on = open.includes(r.keyword);
          return (
            <button
              key={r.keyword}
              type="button"
              title="눌러서 월별 검색량 그래프 보기"
              onClick={() => toggle(r.keyword, r.volume)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs ring-1 transition-colors ${
                on
                  ? "bg-emerald-50 text-emerald-900 ring-emerald-300"
                  : r.regional
                    ? "bg-sky-50 text-sky-900 ring-transparent hover:ring-sky-200"
                    : "bg-gray-50 text-gray-700 ring-transparent hover:ring-gray-300"
              }`}
            >
              {r.keyword}
              <b className="tabular-nums">
                {r.approx ? "<" : ""}
                {fmt(r.volume)}
              </b>
              {r.regional && <span className="text-[10px] text-sky-600">지역</span>}
              {r.monitored && <span className="text-[10px] text-emerald-600">측정 중</span>}
            </button>
          );
        })}
      </div>
      {open.length === 0 && (
        <div className="text-[11px] text-gray-400 mt-2">
          검색어를 누르면 월별 검색량 그래프가 열리고, 거기서 AI 측정 질문으로 추가할 수 있습니다.
        </div>
      )}
      {open.map((keyword) => {
        const res = loaded[keyword];
        const monitored = related.find((r) => r.keyword === keyword)?.monitored;
        return (
          <div key={keyword} className="mt-3 border-t border-gray-100 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <div className="text-xs text-gray-500">
                <b className="text-gray-700">「{keyword}」</b> 월별 검색량(네이버, 추정)
              </div>
              {added[keyword] ? (
                <span className="text-[11px] text-emerald-700">「{added[keyword]}」 측정 질문에 추가됨 · 다음 측정부터 반영</span>
              ) : monitored ? (
                <span className="text-[11px] text-emerald-700">이미 측정 중</span>
              ) : (
                onAddKeyword && (
                  <button
                    type="button"
                    disabled={adding === keyword}
                    onClick={() => addQuestion(keyword)}
                    className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg px-2 py-1 disabled:opacity-50"
                  >
                    {adding === keyword ? "추가하는 중..." : "+ AI 측정 질문으로 추가"}
                  </button>
                )
              )}
            </div>
            {!res || res === "loading" ? (
              <div className="text-xs text-gray-400 py-8 text-center">불러오는 중...</div>
            ) : res.monthly?.length ? (
              <BarChart
                label={`${keyword} 월별 검색량`}
                labelEvery={3}
                color={{ strong: "#059669", soft: "#a7f3d0", text: "#064e3b" }}
                points={res.monthly.map((m) => ({ label: m.month.slice(2).replace("-", "."), value: m.count }))}
              />
            ) : (
              <div className="text-xs text-gray-400 py-8 text-center">{res.note ?? "월별 검색량이 없습니다."}</div>
            )}
          </div>
        );
      })}
    </>
  );
}

/** 그래프 아래 숫자 칸 하나 */
function Stat({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white px-3 py-2.5">
      <div className="text-[11px] text-gray-400">{label}</div>
      <div className="text-base font-bold text-gray-900 mt-0.5 tabular-nums">{children}</div>
      {sub && <div className="text-[11px] text-gray-400 mt-0.5">{sub}</div>}
    </div>
  );
}

function Pct({ pct }: { pct: number }) {
  return (
    <span className={pct > 0 ? "text-red-600" : pct < 0 ? "text-blue-600" : "text-gray-500"}>
      {pct > 0 ? "▲" : pct < 0 ? "▼" : ""}
      {Math.abs(pct)}%
    </span>
  );
}

/** 이 질환 환자가 어디서 치료받는지. 우리와 같은 종별을 굵게 */
function GradeLine({ shares, ownGrade }: { shares: Record<string, number> | null; ownGrade: string | null }) {
  if (!shares) return <span className="text-gray-400">-</span>;
  const order = ["의원급", "병원급", "종합병원", "상급종합병원"];
  return (
    <span>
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
export function DiseaseTrendCard({
  clientId,
  clientName,
  onAddKeyword,
}: {
  clientId: string;
  clientName: string;
  onAddKeyword?: (text: string) => Promise<void>;
}) {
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
  const regionLabel = data?.region ?? "전국";

  return (
    <div className="card p-5">
      <CardTitle
        icon={<IconTrendingUp className="w-4 h-4" />}
        title="질환 추세 대비 AI 노출"
        help="건강보험심사평가원 질병통계(연 단위) · 네이버 월간 검색량 · AI 추천(대표 수치 기준)을 질환별로 나란히 봅니다."
      />

      {loading ? (
        <div className="text-sm text-gray-400 py-6 text-center">
          심평원 질병 통계를 불러오는 중... (처음엔 질문마다 질병을 정하고 2019년부터 통계를 모아 1분쯤 걸립니다)
        </div>
      ) : state?.error ? (
        <div className="text-xs text-red-500">{state.error}</div>
      ) : !data ? null : (
        <>
          {data.warning && (
            <div className="text-xs text-amber-800 bg-amber-50 rounded-xl px-3 py-2 mb-3 flex items-center justify-between gap-2">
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

          {/* 예전의 '환자↑·AI 추천 낮음' 안내를 넓혀, 놓치는 검색 수요 순으로 무엇부터 할지 보여 준다 */}
          {data.items.length > 0 && <PriorityBox items={data.items} clientName={clientName} />}

          {data.items.length === 0 ? (
            <div className="text-sm text-gray-400 py-4 text-center">
              {data.pending.length ? "질문마다 질병을 정하는 중입니다." : "질환으로 볼 수 있는 질문이 아직 없습니다."}
            </div>
          ) : (
            <div className="space-y-4">
              {data.items.map((item) => {
                const points = item.years
                  .map((y) => ({ year: y.year, value: data.region ? y.region : y.national }))
                  .filter((p): p is { year: number; value: number } => p.value !== null);
                const prev = points.at(-2);
                const last = points.at(-1);
                const yoy = prev && last && prev.value ? Math.round(((last.value - prev.value) / prev.value) * 100) : null;
                return (
                  <div
                    key={item.code}
                    className={`rounded-2xl p-5 ${item.growingButLow ? "bg-rose-50/70 ring-1 ring-rose-100" : "bg-gray-50"}`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                      <div>
                        <span className="text-[15px] font-bold text-gray-900">{item.name}</span>{" "}
                        <span className="text-xs text-gray-400">{item.code}</span>
                        {item.growingButLow && (
                          <span className="ml-2 text-[11px] text-rose-700 bg-rose-100 rounded px-1.5 py-0.5">
                            환자↑ · AI 추천 낮음
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-400">
                        관련 질문:{" "}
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
                    </div>

                    {/* 연간 환자 수(심평원)와 월별 검색량(네이버)은 기준·단위가 달라 한 줄에 나란히 두면 같은 지표처럼 보인다.
                        그래서 줄을 나눠 위아래로 둔다(2026-12 요청) */}
                    <div className="space-y-3">
                      <div className="rounded-xl bg-white p-3">
                        <div className="text-xs font-semibold text-gray-600 mb-1">{regionLabel} 연간 환자 수</div>
                        <BarChart
                          label="연도별 환자 수"
                          points={points.map((p) => ({ label: String(p.year), value: p.value }))}
                        />
                        {/* 시·군·구 환자 수는 공개되지 않아 시·도 환자 수 × 인구 비율로 어림한다(lib/disease/population.ts).
                            실제 집계로 오해하지 않게 '추정' 표시와 계산 방법을 함께 적는다 */}
                        {data.region && item.regionLatest !== null && (data.localAreas ?? []).length > 0 && (
                          <div
                            className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-gray-700"
                            title={`${regionLabel} 환자 수 × 인구 비율(${data.populationBasis ?? "주민등록인구"})로 어림한 값입니다. 심평원은 시·군·구 환자 수를 공개하지 않습니다. 환자가 진료받은 병원 위치 기준이라, 서울 등 다른 곳 병원으로 가는 환자가 많으면 실제와 차이가 납니다.`}
                          >
                            <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 rounded px-1.5 py-0.5">추정</span>
                            {data.localAreas!.map((a) => (
                              <span key={a.name}>
                                {a.name.split(" ").pop()} <b className="tabular-nums">약 {fmt(roundEstimate(item.regionLatest! * a.share))}명</b>
                                <span className="text-gray-400"> ({(a.share * 100).toFixed(1)}%)</span>
                              </span>
                            ))}
                            <span className="text-gray-400">· 인구 비율로 계산</span>
                          </div>
                        )}
                      </div>
                      {/* 질환 검색어마다 따로. 질문의 지역명은 떼고 본다("덕양구 항문가려움" → "항문가려움"):
                          지역 질문은 월 10회 남짓이라 질환 수요가 안 보였다(2026-12). 문장형이라 못 떼면 질문 그대로 */}
                      {searchCharts(item).map((s) => (
                        <div key={s.key} className="rounded-xl bg-white p-3">
                          <div className="text-xs text-gray-500 mb-1">
                            <b className="text-gray-700">「{s.label}」</b> 월별 검색량(네이버, 추정)
                            <span
                              className="text-gray-400"
                              title="네이버 데이터랩의 월별 검색 비율을 최근 30일 검색량에 맞춰 바꾼 값입니다. 실제 횟수와 조금 다를 수 있습니다."
                            >
                              {" "}
                              ⓘ
                            </span>
                            {s.from && <div className="text-[11px] text-gray-400 mt-0.5">질문 「{s.from}」에서 지역을 뺀 검색어</div>}
                          </div>
                          {s.monthly?.length ? (
                            <BarChart
                              label={`${s.label} 월별 검색량`}
                              labelEvery={3}
                              color={{ strong: "#059669", soft: "#a7f3d0", text: "#064e3b" }}
                              points={s.monthly.map((m) => ({ label: m.month.slice(2).replace("-", "."), value: m.count }))}
                            />
                          ) : (
                            <div className="text-xs text-gray-400 py-8 text-center">
                              {s.volume === null
                                ? "검색량 정보가 없습니다."
                                : (data.searchTrendNote ?? "검색량이 적어 월별로 나눌 수 없습니다.")}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* 같은 질환을 찾는 다른 검색어(네이버 연관 검색어 중 AI가 이 질환으로 분류한 것) */}
                    {(item.related?.length ?? 0) > 0 ? (
                      <div className="rounded-xl bg-white p-3 mt-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                          <div className="text-xs font-semibold text-gray-600">
                            네이버 연관 검색어 · 같은 질환
                            <span
                              className="font-normal text-gray-400"
                              title="네이버 검색광고 키워드 도구의 연관 검색어 중 이 질환(증상·치료·수술 포함)을 찾는 검색어만 AI로 골랐습니다. 숫자는 최근 30일 검색량입니다."
                            >
                              {" "}
                              ⓘ
                            </span>
                          </div>
                          <div className="text-[11px] text-gray-400">
                            합계 월 {fmt(item.related!.reduce((s, r) => s + r.volume, 0))}회 · 지역 검색어{" "}
                            {fmt(item.related!.filter((r) => r.regional).reduce((s, r) => s + r.volume, 0))}회
                          </div>
                        </div>
                        <RelatedKeywords
                          clientId={clientId}
                          related={item.related!}
                          place={placePrefix(item) ?? data.localAreas?.at(-1)?.name.split(" ").pop() ?? null}
                          onAddKeyword={onAddKeyword}
                        />
                      </div>
                    ) : (
                      data.relatedNote && <div className="text-[11px] text-gray-400 mt-2">{data.relatedNote}</div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mt-3">
                      <Stat label={`${regionLabel} 환자 수`} sub={item.latestYear ? `${item.latestYear}년` : undefined}>
                        {fmt(data.region ? item.regionLatest : item.nationalLatest)}명
                      </Stat>
                      <Stat label="전년 대비" sub={prev && last ? `${prev.year} → ${last.year}` : undefined}>
                        {yoy === null ? "-" : <Pct pct={yoy} />}
                      </Stat>
                      <Stat
                        label={item.change ? `${item.change.from}년 대비` : "장기 변화"}
                        sub={item.change ? `${item.change.from} → ${item.change.to}` : undefined}
                      >
                        {item.change ? <Pct pct={item.change.pct} /> : "-"}
                      </Stat>
                      <Stat label="월 검색량(네이버, 최근 30일)">
                        {(() => {
                          // 질환 검색어(지역 뺀 것)와 지역이 붙은 질문을 나란히. 성격이 달라 합계는 내지 않는다
                          const rows = volumeRows(item);
                          if (rows.length === 0) return "-";
                          if (rows.length === 1) return rows[0].volume === null ? "-" : `${fmt(rows[0].volume)}회`;
                          return (
                            <span className="block space-y-0.5">
                              {rows.map((r) => (
                                <span key={r.label} className="flex justify-between gap-2 text-xs font-normal">
                                  <span className={`truncate ${r.question ? "text-gray-400" : "text-gray-600"}`}>{r.label}</span>
                                  <span className={r.question ? "text-gray-500" : "font-semibold"}>
                                    {r.volume === null ? "-" : `${fmt(r.volume)}회`}
                                  </span>
                                </span>
                              ))}
                            </span>
                          );
                        })()}
                      </Stat>
                      <Stat label="AI 추천" sub={item.rate === null ? undefined : `${item.hits}/${item.total}회`}>
                        {item.rate === null ? (
                          "-"
                        ) : (
                          <span className={item.rate < 50 ? "text-red-600" : undefined}>{item.rate}%</span>
                        )}
                      </Stat>
                      <Stat label="환자층(전국)">
                        {item.femalePct === null && !item.topAge ? (
                          "-"
                        ) : (
                          <span className="font-normal text-xs">
                            {item.femalePct !== null && `여성 ${item.femalePct}%`}
                            {item.topAge && ` · ${item.topAge} 최다`}
                          </span>
                        )}
                      </Stat>
                    </div>
                    {item.gradeShares && (
                      <div className="text-xs text-gray-500 mt-2">
                        치료받는 곳(전국): <GradeLine shares={item.gradeShares} ownGrade={data.ownGrade} />
                      </div>
                    )}
                  </div>
                );
              })}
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
