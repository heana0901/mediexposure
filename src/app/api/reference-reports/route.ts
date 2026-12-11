import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";

/**
 * 예전 측정 리포트 요약(참고용). 읽기만 한다. 넣는 건 Supabase SQL Editor에서(메일에서 옮긴 수치라 화면 입력은 두지 않음).
 * 023 마이그레이션 전이면 빈 목록.
 */
export async function GET(request: Request) {
  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("reference_reports")
    .select("id, period_start, period_end, source, method_note, overall, by_provider, daily, competitors, note")
    .eq("client_id", clientId)
    .order("period_start", { ascending: true });
  if (error) return NextResponse.json({ reports: [] });
  return NextResponse.json({ reports: data ?? [] });
}
