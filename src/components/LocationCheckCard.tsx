"use client";

import { useState } from "react";
import type { LocationCheck } from "@/lib/types";

/**
 * AI가 말한 우리 병원 위치 확인. 예전엔 리포트 PDF에만 있어 화면에서는 볼 수 없었다
 * (2026-12 마케터 관점 점검: 박진영병원 답변 8개가 '원곡동'이라 했는데 실제는 고잔동).
 * 환자가 엉뚱한 동네로 알고 찾아가는 문제라, 틀린 게 있으면 AI 노출현황 위쪽에 펼쳐 보여 준다.
 */
const VERDICT = {
  wrong: { label: "틀림", className: "text-red-600" },
  unsure: { label: "확인 필요", className: "text-amber-600" },
  correct: { label: "맞음", className: "text-emerald-600" },
} as const;

export function LocationCheckCard({ check }: { check: LocationCheck | null }) {
  const [open, setOpen] = useState(true);
  if (!check || check.claims.length === 0) return null;

  const actual = check.actual ? [check.actual.gu, check.actual.dong].filter(Boolean).join(" ") : null;

  if (check.wrong === 0) {
    return (
      <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 px-4 py-2 text-xs text-emerald-700">
        AI가 말한 병원 위치 확인: 위치를 말한 답변 {check.mentions}개 모두 틀린 곳은 없습니다
        {actual && <span className="text-emerald-600/70"> (실제 {actual})</span>}
      </div>
    );
  }

  const claims = [...check.claims].sort(
    (a, b) => Number(b.verdict === "wrong") - Number(a.verdict === "wrong") || b.count - a.count
  );

  return (
    <div className="rounded-xl border border-red-100 bg-white shadow-sm overflow-hidden">
      <button
        className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-red-50 text-left"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="text-sm font-medium text-red-700">
          ⚠ AI 답변 {check.wrong}개가 병원 위치를 틀리게 말합니다
          <span className="font-normal text-red-600/80"> (위치를 말한 답변 {check.mentions}개 중)</span>
        </span>
        <span className="text-xs text-red-600">{open ? "접기" : "자세히"}</span>
      </button>

      {open && (
        <div className="px-4 py-3 space-y-3">
          {check.actual && (
            <div className="text-sm text-gray-700">
              실제 위치: <b>{actual}</b> <span className="text-xs text-gray-400">({check.actual.roadAddress})</span>
            </div>
          )}

          <ul className="divide-y divide-gray-100 text-sm">
            {claims.map((c) => (
              <li key={c.text} className="py-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-gray-800">
                    「{c.text}」 <b className={`text-xs ${VERDICT[c.verdict].className}`}>{VERDICT[c.verdict].label}</b>
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    {c.reason}
                    {c.example.question && <> · 질문: {c.example.question}</>}
                    {c.providers.length > 0 && <> · {c.providers.join("·")}</>}
                  </div>
                </div>
                <span className="text-xs text-gray-500 whitespace-nowrap">답변 {c.count}개</span>
              </li>
            ))}
          </ul>

          <div className="text-xs text-gray-600 leading-relaxed bg-gray-50 rounded-lg px-3 py-2">
            <b className="text-gray-800">바로잡는 법</b>
            <br />· 홈페이지 모든 페이지 아래쪽에 주소를 이미지가 아닌 글자로 넣고, 가까운 역·동네를 함께 적습니다 (예: &quot;
            {check.actual?.dong ?? "OO동"} · OO역 도보 N분&quot;)
            <br />· 네이버 플레이스·구글 비즈니스 프로필·블로그의 주소 표기를 똑같이 맞춥니다
            <br />· 홈페이지 개발자에게: 병원 구조화 데이터(MedicalClinic)에 주소와 좌표를 넣어 달라고 요청합니다
          </div>
          <div className="text-[11px] text-gray-400">최근 3회 측정의 AI 답변에서 병원 이름 옆에 붙은 위치를 네이버 플레이스와 비교했습니다.</div>
        </div>
      )}
    </div>
  );
}
