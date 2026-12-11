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
