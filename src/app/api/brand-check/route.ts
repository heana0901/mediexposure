import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";
import { latestBrandCheck, runBrandCheck } from "@/lib/brandCheck";

/** 질문 6개 × AI 2곳을 묻고 답변마다 분석까지 한다. 보통 1분 안쪽이지만 느린 날을 대비해 넉넉히 */
export const maxDuration = 180;

/** 병원 계정은 하루 1번, 관리자는 버튼을 연달아 누른 경우만 막는다(AI 호출 비용, /api/monitor와 같은 규칙) */
const CLIENT_USER_MIN_GAP_MS = 24 * 60 * 60 * 1000;
const ADMIN_MIN_GAP_MS = 2 * 60 * 1000;

/** 가장 최근 AI 평판 확인 결과 */
export async function GET(request: Request) {
  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  try {
    return NextResponse.json(await latestBrandCheck(getSupabaseServerClient(), clientId));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

/** 지금 물어보기: 병원 이름 질문을 AI에 묻고 결과를 저장한다 */
export async function POST(request: Request) {
  const { clientId } = await request.json().catch(() => ({ clientId: null }));
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();
  const { data: client } = await supabase.from("clients").select("*").eq("id", clientId).maybeSingle();
  if (!client) return NextResponse.json({ error: "클라이언트를 찾을 수 없습니다." }, { status: 404 });

  try {
    // 저장할 곳이 없으면 묻지 않는다(AI 비용만 쓰고 결과를 잃는다)
    const state = await latestBrandCheck(supabase, clientId);
    if (!state.ready) {
      return NextResponse.json(
        { error: "저장 표가 아직 없습니다. Supabase에서 024_brand_checks.sql을 먼저 실행해야 합니다." },
        { status: 409 }
      );
    }
    const sinceLast = state.latest ? Date.now() - Date.parse(state.latest.createdAt) : Infinity;
    const minGap = access.session.isAdmin ? ADMIN_MIN_GAP_MS : CLIENT_USER_MIN_GAP_MS;
    if (sinceLast < minGap) {
      return NextResponse.json(
        { error: access.session.isAdmin ? "방금 확인했습니다. 잠시 뒤에 다시 눌러 주세요." : "AI 평판 확인은 하루에 한 번 할 수 있습니다." },
        { status: 429 }
      );
    }
    const latest = await runBrandCheck(supabase, client);
    return NextResponse.json({ ready: true, latest });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
