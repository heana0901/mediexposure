import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { runMonitoringForClient } from "@/lib/runMonitoringForClient";
import { assertClientAccess } from "@/lib/dal";

/**
 * AI 여러 곳에 질문마다 여러 번 묻기 때문에 시간이 걸린다.
 * Vercel(Fluid compute) 기본 한도인 300초까지 허용하고, 새 호출은 그보다 일찍 끊어
 * 이미 받은 답변은 반드시 저장되게 한다.
 */
export const maxDuration = 300;
/** 새 AI 호출을 시작하지 않는 시점 */
const CALL_BUDGET_MS = 170_000;
/** 답을 기다리던 호출도 끊는 시점. 그 뒤 저장·네이버 기록까지 300초 안에 마친다 */
const ABORT_MS = 255_000;
/** 병원 계정이 직접 실행할 수 있는 간격(마지막 실행으로부터). 자동 측정도 마지막 실행으로 친다 */
const CLIENT_USER_MIN_GAP_MS = 24 * 60 * 60 * 1000;
/** 관리자도 이 안에 다시 누르면 막는다(실행 한 번이 최대 5분 걸려 두 번 누르는 일이 있었다) */
const ADMIN_MIN_GAP_MS = 5 * 60 * 1000;

export async function POST(request: Request) {
  const startedAt = Date.now();
  const { clientId } = await request.json();
  if (!clientId) {
    return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  }

  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();

  const { data: client, error: clientError } = await supabase
    .from("clients")
    .select("*")
    .eq("id", clientId)
    .single();

  if (clientError || !client) {
    return NextResponse.json({ error: "클라이언트를 찾을 수 없습니다." }, { status: 404 });
  }

  // 한 번 실행에 ChatGPT만 수 달러가 든다. 병원 계정은 하루 1번까지, 관리자도 버튼을 연달아 누른 경우는 막는다.
  const { data: lastRun } = await supabase
    .from("monitoring_runs")
    .select("created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const sinceLast = lastRun ? Date.now() - Date.parse(lastRun.created_at) : Infinity;
  const minGap = access.session.isAdmin ? ADMIN_MIN_GAP_MS : CLIENT_USER_MIN_GAP_MS;
  if (sinceLast < minGap) {
    const wait = Math.ceil((minGap - sinceLast) / 60_000);
    const hours = Math.floor(wait / 60);
    const label = hours > 0 ? `약 ${hours}시간 ${wait % 60}분` : `${wait}분`;
    return NextResponse.json(
      {
        error: access.session.isAdmin
          ? `방금 측정을 시작했습니다. ${label} 뒤에 다시 실행할 수 있습니다.`
          : `모니터링은 하루 1번까지 실행할 수 있습니다. ${label} 뒤에 다시 실행할 수 있습니다.`,
      },
      { status: 429 }
    );
  }

  try {
    const result = await runMonitoringForClient(supabase, client, {
      deadline: startedAt + CALL_BUDGET_MS,
      abortAt: startedAt + ABORT_MS,
    });
    if (!result) {
      return NextResponse.json({ error: "등록된 모니터링 질문이 없습니다." }, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
