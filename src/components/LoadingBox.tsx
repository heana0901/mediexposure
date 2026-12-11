/** 데이터를 불러오는 동안 '없음' 대신 보여 주는 자리 표시 */
export function LoadingBox({ label = "불러오는 중입니다", compact = false }: { label?: string; compact?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`border border-gray-100 rounded-xl bg-white shadow-sm flex flex-col items-center justify-center text-gray-400 ${
        compact ? "py-6" : "py-20"
      }`}
    >
      <span className="w-6 h-6 rounded-full border-2 border-gray-200 border-t-blue-500 animate-spin mb-3" aria-hidden />
      <div className="text-sm">{label}</div>
    </div>
  );
}
