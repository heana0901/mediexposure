"use client";

import type { ReactNode } from "react";
import { IconHelp } from "./icons";

/**
 * 카드 머리: 아이콘 + 굵은 제목 + (있으면) 오른쪽 '?' 도움말.
 * 2026-12 디자인 정리: 긴 회색 설명을 카드마다 늘어놓던 것을 '?'에 마우스를 올리면 보이게 바꿨다.
 */
export function CardTitle({
  icon,
  title,
  help,
  right,
}: {
  icon?: ReactNode;
  title: ReactNode;
  help?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <span className="flex items-center gap-2 text-[15px] font-bold text-gray-900">
        {icon && <span className="text-blue-600 shrink-0">{icon}</span>}
        {title}
      </span>
      <span className="flex items-center gap-2 text-xs text-gray-400">
        {right}
        {help && (
          <span title={help} className="cursor-help" aria-label={help}>
            <IconHelp className="w-4 h-4" />
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * 화면 안의 작은 탭(경쟁분석의 노출 빈도·질환 추세…, 홈페이지 분석의 SEO·AEO…).
 * 회색 바탕 위에 고른 칸만 흰색으로 띄운다. 예전 파란 알약 버튼은 사이드바 메뉴와 겹쳐 보여 바꿨다.
 */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { key: T; label: ReactNode }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl bg-gray-200/60 p-1">
      {items.map((item) => (
        <button
          key={item.key}
          onClick={() => onChange(item.key)}
          className={`text-[13px] px-3.5 py-1.5 rounded-lg transition-colors ${
            value === item.key ? "bg-white text-gray-900 font-semibold shadow-sm" : "text-gray-500 hover:text-gray-800"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** 큰 숫자 칸: 작은 제목 · 큰 숫자 · 아래 보조 줄. 긴 설명은 '?'(help)로 */
export function StatTile({
  label,
  value,
  sub,
  help,
  tone = "normal",
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  help?: string;
  tone?: "normal" | "blue" | "red";
}) {
  const color = tone === "blue" ? "text-blue-600" : tone === "red" ? "text-red-500" : "text-gray-900";
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-2 text-[13px] text-gray-500">
        <span className="leading-snug">{label}</span>
        {help && (
          <span title={help} className="cursor-help text-gray-300 shrink-0" aria-label={help}>
            <IconHelp className="w-4 h-4" />
          </span>
        )}
      </div>
      <div className={`text-[28px] font-bold tabular-nums leading-tight mt-2 ${color}`}>{value}</div>
      {sub && <div className="text-xs text-gray-400 mt-1.5">{sub}</div>}
    </div>
  );
}

/**
 * 가로 막대 한 줄: 이름 · 막대 · 오른쪽 값. 목록을 글자 대신 막대로 보여 한눈에 견주게 한다.
 * tone: normal(청록) · self(우리 병원, 파랑) · weak(약함, 빨강)
 */
export function BarRow({
  rank,
  label,
  sub,
  value,
  percent,
  tone = "normal",
  title,
}: {
  rank?: number;
  label: ReactNode;
  sub?: ReactNode;
  value: ReactNode;
  percent: number;
  tone?: "normal" | "self" | "weak";
  title?: string;
}) {
  const barColor = tone === "self" ? "bg-blue-500" : tone === "weak" ? "bg-red-400" : "bg-teal-400";
  return (
    <div
      className={`flex items-center gap-3 py-2 ${tone === "self" ? "bg-blue-50 rounded-xl -mx-2 px-2" : ""}`}
      title={title}
    >
      {rank !== undefined && (
        <span className={`w-5 text-center text-xs shrink-0 ${tone === "self" ? "text-blue-600 font-bold" : "text-gray-400"}`}>
          {rank}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-[13px]">
          <span className={`truncate ${tone === "self" ? "font-bold text-blue-700" : "text-gray-800"}`}>{label}</span>
          {sub && <span className="text-[11px] text-gray-400 whitespace-nowrap">{sub}</span>}
        </div>
        <div className="h-1.5 rounded-full bg-gray-100 mt-1.5">
          <div className={`h-1.5 rounded-full ${barColor}`} style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
        </div>
      </div>
      <span
        className={`w-12 text-right text-[13px] tabular-nums shrink-0 ${
          tone === "self" ? "font-bold text-blue-700" : tone === "weak" ? "font-semibold text-red-600" : "font-semibold text-gray-800"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
