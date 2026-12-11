"use client";

import { useState } from "react";
import type { ExposureTally, TrendPoint } from "@/lib/types";
import { PROVIDER_META, SHOWN_PROVIDERS, type Provider } from "@/lib/providers";
import { percent, rangeText, significantChange } from "@/lib/stats";
import { CardTitle } from "./ui";
import { IconTrendingUp, IconBarChart } from "./icons";

type Props = {
  data: TrendPoint[];
};

/*
 * 2026-12 디자인 정리(2차): 꺾은선 + 점 → 부드러운 곡선 + 옅은 면 채우기, 마우스를 올리면 그래프 위에 값 상자.
 * 그래프를 위로, 월별 표를 아래로(가장 먼저 보고 싶은 건 흐름이라).
 */

const WIDTH = 720;
const HEIGHT = 280;
const PADDING = { top: 20, right: 20, bottom: 32, left: 40 };

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

function addTally(a: ExposureTally | undefined, b: ExposureTally | undefined): ExposureTally {
  return { count: (a?.count ?? 0) + (b?.count ?? 0), total: (a?.total ?? 0) + (b?.total ?? 0) };
}

/** 한 번이라도 측정한 AI만 표준 순서대로 */
function providersInTrend(data: TrendPoint[]): Provider[] {
  return SHOWN_PROVIDERS.filter((p) => data.some((d) => d.rates[p] !== undefined));
}

function rateOf(point: TrendPoint, provider: Provider): number | null {
  return point.rates[provider] ?? null;
}

/** 월별로 노출/측정 횟수를 합쳐 비율을 낸다(실행마다 측정 횟수가 달라 단순 평균보다 정확하다) */
function computeMonthlyTable(data: TrendPoint[], providers: Provider[]) {
  const groups = new Map<string, TrendPoint[]>();
  for (const point of data) {
    const key = point.createdAt.slice(0, 7); // YYYY-MM
    const list = groups.get(key) ?? [];
    list.push(point);
    groups.set(key, list);
  }

  const years =
    data.length > 0
      ? Array.from(new Set(data.map((p) => Number(p.createdAt.slice(0, 4))))).sort()
      : [new Date().getFullYear()];

  return years.map((year) => ({
    year,
    months: Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const key = `${year}-${String(month).padStart(2, "0")}`;
      const points = groups.get(key) ?? [];
      const tallies = Object.fromEntries(
        providers.map((p) => [p, points.reduce<ExposureTally>((acc, point) => addTally(acc, point.counts?.[p]), { count: 0, total: 0 })])
      ) as Record<Provider, ExposureTally>;
      // 이 달 안에 측정 방식(모델·질문 방식·반복 횟수)이 바뀐 실행이 있었는지
      const changed = points.some((p) => p.conditionChanged);
      return { month, tallies, changed };
    }),
  }));
}

/** 직전 달(측정이 있는 달)보다 의미 있게 오르거나 내렸으면 화살표 */
function changeMark(prev: ExposureTally | null, cur: ExposureTally) {
  if (!prev || prev.total === 0 || cur.total === 0) return null;
  const change = significantChange(prev.count, prev.total, cur.count, cur.total);
  if (change === 1) return <span className="text-emerald-600 text-[10px] ml-0.5">▲</span>;
  if (change === -1) return <span className="text-red-500 text-[10px] ml-0.5">▼</span>;
  return null;
}

type Pt = { x: number; y: number };

/** 값이 빈(측정 안 한) 회차에서 선을 끊는다 */
function segmentsOf(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): Pt[][] {
  const segments: Pt[][] = [];
  let current: Pt[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }
    current.push({ x: x(i), y: y(v) });
  });
  if (current.length) segments.push(current);
  return segments;
}

/**
 * 점들을 지나는 부드러운 곡선(Catmull-Rom → 베지어). 곡선이 0% 아래·100% 위로 튀지 않게
 * 조절점의 높이를 그래프 안쪽으로 묶는다(측정값은 0~100이라 밖으로 나가면 없는 값처럼 보인다).
 */
function smoothPath(pts: Pt[], minY: number, maxY: number) {
  if (pts.length === 1) return `M${pts[0].x},${pts[0].y}`;
  const clamp = (v: number) => Math.min(maxY, Math.max(minY, v));
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: clamp(p1.y + (p2.y - p0.y) / 6) };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: clamp(p2.y - (p3.y - p1.y) / 6) };
    d += ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
  }
  return d;
}

export function TrendChart({ data }: Props) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="card flex flex-col items-center justify-center py-20 text-gray-400">
        <div className="font-medium text-gray-600">아직 모니터링 실행 기록이 없습니다</div>
        <div className="text-sm">모니터링을 실행해보세요</div>
      </div>
    );
  }

  const providers = providersInTrend(data);
  const monthlyTable = computeMonthlyTable(data, providers);

  const monthlySummary = (
    <div className="card p-5">
      <CardTitle
        icon={<IconBarChart className="w-4 h-4" />}
        title="월별 AI 추천 확률"
        help="그 달의 측정을 모두 합쳐 낸 비율입니다. ▲▼는 우연으로 보기 어려운 변화(95% 기준)만 표시합니다. 주황 *는 측정 방식이 바뀐 달이라 앞달과 비교하지 않습니다. 칸에 마우스를 올리면 횟수와 다시 쟀을 때 나올 수 있는 범위가 보입니다."
      />
      <div className="space-y-4">
        {monthlyTable.map(({ year, months }) => (
          <div key={year} className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr>
                  <th className="text-left text-xs font-semibold text-gray-500 py-2 pr-3 whitespace-nowrap">{year}년</th>
                  {months.map((m) => (
                    <th key={m.month} className="text-center text-xs font-normal text-gray-400 py-2 px-1.5 whitespace-nowrap">
                      {m.month}월
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {providers.map((provider) => {
                  let prev: ExposureTally | null = null;
                  // 직전 값 이후 측정 방식이 바뀌었으면 ▲▼를 달지 않는다.
                  // 10월 ChatGPT 11%▼는 실제 하락이 아니라 gpt-5.4-mini로 바꾼 탓이었다.
                  let changedSincePrev = false;
                  return (
                    <tr key={provider}>
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        <span className="flex items-center gap-1.5 text-xs text-gray-600">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: PROVIDER_META[provider].color }} />
                          {PROVIDER_META[provider].label}
                        </span>
                      </td>
                      {months.map((m) => {
                        const tally = m.tallies[provider];
                        const value = percent(tally.count, tally.total);
                        if (m.changed) changedSincePrev = true;
                        const methodBreak = value !== null && prev !== null && changedSincePrev;
                        const mark =
                          value === null ? null : methodBreak ? (
                            <span className="text-amber-500 text-[10px] ml-0.5" title="측정 방식이 바뀐 달이라 앞달과 비교하지 않습니다">
                              *
                            </span>
                          ) : (
                            changeMark(prev, tally)
                          );
                        if (value !== null) {
                          prev = tally;
                          changedSincePrev = false;
                        }
                        return (
                          <td
                            key={m.month}
                            className="text-center py-1 px-1 whitespace-nowrap"
                            title={value === null ? undefined : `${tally.count}/${tally.total}회 · ${rangeText(tally.count, tally.total) ?? ""}`}
                          >
                            {value === null ? (
                              <span className="text-gray-200">·</span>
                            ) : (
                              <span className="inline-block min-w-[3.25rem] rounded-lg bg-gray-50 px-1.5 py-1 text-[13px] font-semibold text-gray-800 tabular-nums">
                                {value}%{mark}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );

  if (data.length < 2) {
    return (
      <div className="space-y-4">
        <div className="card flex flex-col items-center justify-center py-16 text-gray-400">
          <div className="font-medium text-gray-600">추이 그래프를 보려면 2회 이상의 실행 기록이 필요합니다</div>
          <div className="text-sm">모니터링을 몇 차례 더 실행해보세요</div>
        </div>
        {monthlySummary}
      </div>
    );
  }

  const innerWidth = WIDTH - PADDING.left - PADDING.right;
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const baseY = HEIGHT - PADDING.bottom;

  const x = (i: number) => PADDING.left + (innerWidth * i) / (data.length - 1);
  const y = (v: number) => PADDING.top + innerHeight * (1 - v / 100);

  const yTicks = [0, 25, 50, 75, 100];
  const xTickEvery = Math.max(1, Math.ceil(data.length / 7));
  const slot = innerWidth / (data.length - 1);

  // 마지막 측정값(오른쪽 위 큰 숫자)
  const last = data[data.length - 1];
  const hover = hoverIndex !== null ? data[hoverIndex] : null;
  const tipLeft = hoverIndex !== null ? (x(hoverIndex) / WIDTH) * 100 : 0;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <CardTitle
          icon={<IconTrendingUp className="w-4 h-4" />}
          title="AI 추천 확률 추이"
          help="한 번 측정은 묻는 횟수가 적어 오르내림이 큽니다. 한 점보다 몇 번의 흐름을 보세요. 주황 점선은 측정 방법(질문 방식·AI 버전·반복 횟수)이 바뀐 때라, 그 앞뒤 숫자는 그대로 비교하기 어렵습니다."
          right={
            <span className="flex flex-wrap items-center gap-3 text-xs text-gray-600">
              {providers.map((provider) => (
                <span key={provider} className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: PROVIDER_META[provider].color }} />
                  {PROVIDER_META[provider].label}
                  {rateOf(last, provider) !== null && <b className="text-gray-900">{rateOf(last, provider)}%</b>}
                </span>
              ))}
              {data.some((d) => d.conditionChanged) && (
                <span className="flex items-center gap-1.5 text-gray-400" title="질문 방식·모델·반복 횟수가 바뀐 시점">
                  <span className="h-3 border-l-2 border-dashed border-amber-400" />
                  측정 방식 변경
                </span>
              )}
            </span>
          }
        />

        <div className="relative">
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="w-full h-auto"
            role="img"
            aria-label="AI 추천 확률 추이 그래프"
            onMouseLeave={() => setHoverIndex(null)}
          >
            <defs>
              {providers.map((provider) => (
                <linearGradient key={provider} id={`trend-fill-${provider}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={PROVIDER_META[provider].color} stopOpacity={0.22} />
                  <stop offset="100%" stopColor={PROVIDER_META[provider].color} stopOpacity={0} />
                </linearGradient>
              ))}
            </defs>

            {yTicks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PADDING.left}
                  x2={WIDTH - PADDING.right}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke="#eef0f3"
                  strokeWidth={1}
                  strokeDasharray={tick === 0 ? undefined : "3 4"}
                />
                <text x={PADDING.left - 10} y={y(tick)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="#9ca3af">
                  {tick}%
                </text>
              </g>
            ))}

            {data.map((d, i) =>
              i % xTickEvery === 0 || i === data.length - 1 ? (
                <text key={d.runId} x={x(i)} y={HEIGHT - 8} textAnchor="middle" fontSize={11} fill="#9ca3af">
                  {formatDate(d.createdAt)}
                </text>
              ) : null
            )}

            {data.map((d, i) =>
              d.conditionChanged ? (
                <line
                  key={`cond-${d.runId}`}
                  x1={x(i)}
                  x2={x(i)}
                  y1={PADDING.top}
                  y2={baseY}
                  stroke="#fbbf24"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  pointerEvents="none"
                />
              ) : null
            )}

            {/* 면(옅게) 먼저, 선은 그 위에 */}
            {providers.map((provider) =>
              segmentsOf(
                data.map((d) => rateOf(d, provider)),
                x,
                y
              ).map((pts, i) =>
                pts.length > 1 ? (
                  <path
                    key={`${provider}-area-${i}`}
                    d={`${smoothPath(pts, PADDING.top, baseY)} L${pts[pts.length - 1].x},${baseY} L${pts[0].x},${baseY} Z`}
                    fill={`url(#trend-fill-${provider})`}
                    pointerEvents="none"
                  />
                ) : null
              )
            )}
            {providers.map((provider) =>
              segmentsOf(
                data.map((d) => rateOf(d, provider)),
                x,
                y
              ).map((pts, i) => (
                <path
                  key={`${provider}-line-${i}`}
                  d={smoothPath(pts, PADDING.top, baseY)}
                  fill="none"
                  stroke={PROVIDER_META[provider].color}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              ))
            )}

            {hoverIndex !== null && (
              <line
                x1={x(hoverIndex)}
                x2={x(hoverIndex)}
                y1={PADDING.top}
                y2={baseY}
                stroke="#cbd5e1"
                strokeWidth={1}
                pointerEvents="none"
              />
            )}

            {/* 점은 마우스를 올린 회차와 마지막 회차만 */}
            {providers.map((provider) =>
              data.map((d, i) => {
                const value = rateOf(d, provider);
                if (value === null || (i !== hoverIndex && i !== data.length - 1)) return null;
                return (
                  <circle
                    key={`${provider}-${d.runId}`}
                    cx={x(i)}
                    cy={y(value)}
                    r={i === hoverIndex ? 5 : 4}
                    fill="#fff"
                    stroke={PROVIDER_META[provider].color}
                    strokeWidth={2.5}
                    pointerEvents="none"
                  />
                );
              })
            )}

            {data.map((d, i) => (
              <rect
                key={`hit-${d.runId}`}
                x={x(i) - slot / 2}
                y={PADDING.top}
                width={slot}
                height={innerHeight}
                fill="transparent"
                onMouseEnter={() => setHoverIndex(i)}
              />
            ))}
          </svg>

          {hover && (
            <div
              className="absolute top-0 pointer-events-none rounded-xl bg-gray-900/90 text-white text-xs px-3 py-2 shadow-lg whitespace-nowrap"
              style={{
                left: `${tipLeft}%`,
                transform: `translateX(${tipLeft > 70 ? "-105%" : tipLeft < 30 ? "5%" : "-50%"})`,
              }}
            >
              <div className="font-semibold mb-1">{formatDate(hover.createdAt)}</div>
              {providers.map((provider) => {
                const value = rateOf(hover, provider);
                const tally = hover.counts?.[provider];
                return value === null ? null : (
                  <div key={provider} className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ background: PROVIDER_META[provider].color }} />
                    {PROVIDER_META[provider].label} <b>{value}%</b>
                    {tally && (
                      <span className="text-gray-400">
                        ({tally.count}/{tally.total}회)
                      </span>
                    )}
                  </div>
                );
              })}
              {hover.condition && <div className="text-[11px] text-gray-400 mt-1">측정 조건: {hover.condition}</div>}
            </div>
          )}
        </div>
      </div>

      {monthlySummary}
    </div>
  );
}
