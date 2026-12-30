"use client";

import type { Client } from "@/lib/types";
import { IconEye, IconBarChart, IconTrendingUp, IconCreditCard, IconUsers, IconGlobe, IconActivity, IconBuilding } from "./icons";

export type Tab = "status" | "competitors" | "trends" | "brand" | "hira" | "siteaudit" | "usage" | "accounts";

type Props = {
  clients: Client[];
  selectedClientId: string | null;
  onSelectClient: (id: string) => void;
  onOpenCreateForm: () => void;
  onOpenEditForm: () => void;
  onRunMonitoring: () => void;
  isRunning: boolean;
  canRun: boolean;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  username: string | null;
  isAdmin: boolean;
  onLogout: () => void;
};

const NAV_ITEMS: { key: Tab; label: string; Icon: (props: { className?: string }) => React.ReactElement; adminOnly?: boolean }[] = [
  { key: "status", label: "AI노출현황", Icon: IconEye },
  { key: "competitors", label: "경쟁분석", Icon: IconBarChart },
  { key: "trends", label: "추이 분석", Icon: IconTrendingUp },
  // 병원 이름으로 물었을 때 AI가 뭐라고 답하는지(2026-12-30)
  { key: "brand", label: "AI 평판", Icon: IconBuilding },
  // 심평원 질병 통계는 경쟁분석 안의 작은 탭이라 찾기 어려웠다(2026-12 사용자 요청으로 메뉴 한 칸으로 뺌)
  { key: "hira", label: "심평원 분석", Icon: IconActivity },
  { key: "siteaudit", label: "홈페이지 분석", Icon: IconGlobe },
  { key: "usage", label: "비용 현황", Icon: IconCreditCard, adminOnly: true },
  { key: "accounts", label: "계정 관리", Icon: IconUsers, adminOnly: true },
];

export function Sidebar({
  clients,
  selectedClientId,
  onSelectClient,
  onOpenCreateForm,
  onOpenEditForm,
  onRunMonitoring,
  isRunning,
  canRun,
  tab,
  onTabChange,
  username,
  isAdmin,
  onLogout,
}: Props) {
  const selectedClient = clients.find((c) => c.id === selectedClientId) ?? null;

  return (
    // 2026-12 디자인 정리: 그라데이션·큰 그림자를 빼고 흰 바탕에 회색 선택 표시로 단순하게
    <aside className="w-64 shrink-0 bg-white border-r border-gray-200/60 flex flex-col h-full text-gray-600">
      <div className="px-5 pt-6 pb-5">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 shrink-0 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-[11px]">
            AI
          </div>
          <div className="font-bold text-[15px] text-gray-900">AI analytics</div>
        </div>
      </div>

      <div className="px-4 pb-5 space-y-3">
        {isAdmin && (
          <button
            className="w-full text-sm px-3 py-2 rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 active:scale-[0.98] transition-[transform,background-color]"
            onClick={onOpenCreateForm}
          >
            + 클라이언트 추가
          </button>
        )}

        <select
          className="w-full rounded-xl px-3 py-2 text-sm font-semibold bg-gray-50 border border-gray-200 text-gray-900 outline-none focus:border-blue-300 focus:ring-2 focus:ring-blue-100 transition-colors"
          value={selectedClientId ?? ""}
          onChange={(e) => onSelectClient(e.target.value)}
        >
          <option value="" disabled>
            클라이언트 선택
          </option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        {selectedClient && (
          <>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
              {selectedClient.department && <span>{selectedClient.department}</span>}
              {selectedClient.director_name && (
                <span>
                  {selectedClient.client_type === "hospital"
                    ? `${selectedClient.director_name} 원장`
                    : `대표 ${selectedClient.director_name}`}
                </span>
              )}
              {selectedClient.client_type === "hospital" && selectedClient.is_specialist !== null && (
                <span>{selectedClient.is_specialist ? "전문의" : "전문의 아님"}</span>
              )}
              {selectedClient.region && <span className="w-full">{selectedClient.region}</span>}
            </div>

            <div className="flex gap-3 text-xs">
              <button className="text-gray-500 hover:text-blue-600 transition-colors" onClick={onOpenEditForm}>
                정보 수정
              </button>
            </div>
          </>
        )}

        <button
          className="w-full flex items-center justify-center gap-2 bg-blue-600 text-white text-sm font-semibold px-4 py-2.5 rounded-xl hover:bg-blue-700 active:scale-[0.98] disabled:active:scale-100 transition-[transform,background-color] disabled:opacity-40"
          disabled={!canRun || isRunning}
          onClick={onRunMonitoring}
        >
          {isRunning ? "모니터링 실행 중..." : "▶ 모니터링 실행"}
        </button>
      </div>

      <nav className="flex-1 px-3 pt-2 pb-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map(({ key, label, Icon }) => (
          <button
            key={key}
            className={`w-full flex items-center gap-3 text-sm px-3 py-2.5 rounded-xl text-left transition-colors ${
              tab === key ? "bg-gray-100 text-gray-900 font-semibold" : "text-gray-500 hover:bg-gray-50 hover:text-gray-800"
            }`}
            onClick={() => onTabChange(key)}
          >
            <span className={tab === key ? "text-blue-600" : "text-gray-400"}>
              <Icon />
            </span>
            {label}
          </button>
        ))}
      </nav>

      {username && (
        <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between">
          <span className="text-xs text-gray-500">
            {username}
            {isAdmin && <span className="ml-1 text-gray-400">(관리자)</span>}
          </span>
          <button className="text-xs text-gray-400 hover:text-gray-900 transition-colors" onClick={onLogout}>
            로그아웃
          </button>
        </div>
      )}
    </aside>
  );
}
