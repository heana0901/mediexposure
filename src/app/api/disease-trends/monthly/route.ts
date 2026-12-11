import { NextResponse } from "next/server";
import { assertClientAccess } from "@/lib/dal";
import { datalabConfigured, fetchMonthlyTrend, toMonthlyCounts } from "@/lib/naver/datalab";

/**
 * 연관 검색어 하나의 월별 검색량(네이버 데이터랩 비율 × 최근 30일 검색량).
 * 연관 검색어는 질환마다 15개까지라 처음부터 다 물으면 데이터랩 하루 한도(1,000회)를 금방 쓴다.
 * 그래서 화면에서 검색어를 눌렀을 때만 묻는다(2026-12 요청: "치질·치질수술도 그래프로").
 * GET ?clientId=&keyword=&volume=   (volume: 최근 30일 검색량, 월별 횟수로 바꾸는 기준)
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const clientId = params.get("clientId");
  const keyword = (params.get("keyword") ?? "").trim();
  const volume = Number(params.get("volume"));
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  if (!keyword || keyword.length > 40) return NextResponse.json({ error: "검색어가 올바르지 않습니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });
  if (!datalabConfigured()) {
    return NextResponse.json({ monthly: null, note: "네이버 검색 API 키가 없어 월별 검색량을 가져오지 못했습니다." });
  }
  try {
    const trend = await fetchMonthlyTrend([{ name: keyword, keywords: [keyword] }]);
    const monthly = toMonthlyCounts(trend.get(keyword) ?? [], Number.isFinite(volume) && volume > 0 ? volume : null);
    return NextResponse.json({ monthly, note: monthly ? null : "검색량이 적어 월별로 나눌 수 없습니다." });
  } catch (err) {
    console.error("[disease-trends/monthly] 데이터랩 실패", err);
    return NextResponse.json({ monthly: null, note: `월별 검색량을 가져오지 못했습니다: ${err instanceof Error ? err.message : err}` });
  }
}
