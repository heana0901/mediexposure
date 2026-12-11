import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabase";
import { runMonitoringForClient } from "@/lib/runMonitoringForClient";
import { sendClientReport } from "@/lib/reportDelivery";
import { withPdfRenderer, type PdfRenderer } from "@/lib/pdf";
import { getSampleCount } from "@/lib/ai/registry";
import {
  clientIntervalDays,
  minRunGapMs,
  planVisit,
  spreadEnabled,
  type OpenSpreadRun,
  type VisitPlan,
} from "@/lib/schedule";

export const maxDuration = 300;

/**
 * 시간 배분 (함수 실행 한도 300초)
 * ChatGPT(gpt-5.5)는 한 번 묻는 데 30초~2분이 걸려서, 병원을 한 곳씩 차례로 돌리고
 * 끝난 병원의 리포트를 바로 보낸 뒤 시간이 넉넉할 때만 다음 병원을 시작한다.
 * 시작하지 못한 병원은 같은 날 다음 자동 실행(vercel.json의 시간대)에서 먼저 처리된다.
 */
/** 이 시점이 지나면 새 병원을 시작하지 않는다 */
const START_BUDGET_MS = 60_000;
/** 새 AI 호출을 시작하지 않는 시점: 병원 시작 후 120초, 전체 170초 중 이른 쪽 */
const CLIENT_CALL_BUDGET_MS = 120_000;
const CALL_BUDGET_MS = 170_000;
/** 답을 기다리던 호출도 끊는 시점: 병원 시작 후 180초, 전체 220초 중 이른 쪽 */
const CLIENT_ABORT_MS = 180_000;
const ABORT_MS = 220_000;
/** 이 시점이 지나면 리포트 발송을 미룬다 */
const REPORT_BUDGET_MS = 260_000;

/*
 * 자동 모니터링 주기: 계정 관리에서 정한 병원별 주기(clients.monitor_interval_days), 없으면 기본 7일.
 *
 * cron 표현식의 "N일마다" 문법은 매월 1일 기준으로 날짜를 맞추는 방식이라,
 * 월말과 다음 달 1일이 연달아 걸리고 병원마다 다르게 줄 수도 없습니다.
 * 그래서 cron은 하루 세 번(밀린 병원 처리용) 깨우고, 여기서 병원마다 할 일을 정합니다(lib/schedule.ts의 planVisit).
 *
 * 한 주기의 측정은 며칠에 나눠 묻습니다(기본 3회차, 2주 주기면 약 5일 간격). 마지막 회차가 끝나면 리포트를 보냅니다.
 * 020 마이그레이션 전이거나 MONITOR_SPREAD=0이면 예전처럼 주기마다 한 번에 다 묻습니다.
 * 화면의 '모니터링 실행' 버튼은 이 주기와 무관하게 언제든 한 번에 다 묻습니다.
 */

type Supabase = ReturnType<typeof getSupabaseServerClient>;

/**
 * 자동 실행 주소 보호.
 * Vercel Cron은 "Authorization: Bearer <CRON_SECRET>"을 붙여 부른다. 예전에는 CRON_SECRET이 비어 있으면
 * 기대값이 "Bearer undefined"가 되어, 그 글자만 보내면 누구나 측정(유료 AI 호출)을 돌릴 수 있었다.
 * 이제 비밀값이 비어 있으면 아예 실행하지 않고, 비교도 응답 시간으로 새어 나가지 않게 한다.
 */
function isAuthorizedCron(request: Request): boolean {
  // Vercel은 환경변수 값을 그대로 붙여 보내므로 비교는 원래 값으로 한다
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret.trim()) {
    console.error("[cron] CRON_SECRET이 비어 있어 자동 실행을 거부합니다. Vercel 환경변수에 긴 랜덤 문자열을 넣으세요.");
    return false;
  }
  if (secret.length < 16) console.warn("[cron] CRON_SECRET이 짧습니다. 32자 이상 랜덤 문자열을 권장합니다.");
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** 클라이언트별 마지막 모니터링 실행 시각 */
async function lastRunAtByClient(supabase: Supabase, clientIds: string[]): Promise<Map<string, number>> {
  const latest = new Map<string, number>();
  if (clientIds.length === 0) return latest;

  const { data } = await supabase
    .from("monitoring_runs")
    .select("client_id, created_at")
    .in("client_id", clientIds)
    .order("created_at", { ascending: false });

  for (const run of data ?? []) {
    if (!latest.has(run.client_id)) latest.set(run.client_id, Date.parse(run.created_at));
  }
  return latest;
}

/**
 * 클라이언트별 아직 끝나지 않은(나눠 묻는 중인) 실행과 이미 받은 회차.
 * 020 마이그레이션 전이면 null(나눠 묻기를 쓰지 않는다).
 */
async function openSpreadRuns(supabase: Supabase, clientIds: string[]): Promise<Map<string, OpenSpreadRun> | null> {
  const open = new Map<string, OpenSpreadRun>();
  if (clientIds.length === 0) return open;

  const { data: runs, error } = await supabase
    .from("monitoring_runs")
    .select("id, client_id, created_at, spread_visits, completed_at")
    .in("client_id", clientIds)
    .not("spread_visits", "is", null)
    .is("completed_at", null)
    .order("created_at", { ascending: false });
  if (error) {
    if (/spread_visits|completed_at/.test(error.message)) return null;
    throw new Error(error.message);
  }

  const runIds = (runs ?? []).map((r) => r.id as string);
  const done = new Map<string, Set<number>>();
  if (runIds.length) {
    const { data: results } = await supabase
      .from("monitoring_results")
      .select("run_id, sample_index")
      .in("run_id", runIds);
    for (const r of results ?? []) {
      const set = done.get(r.run_id) ?? new Set<number>();
      set.add(typeof r.sample_index === "number" ? r.sample_index : 0);
      done.set(r.run_id, set);
    }
  }

  // 병원마다 가장 최근 것 하나만 이어서 묻는다
  for (const run of runs ?? []) {
    if (open.has(run.client_id)) continue;
    open.set(run.client_id, {
      id: run.id,
      createdAt: Date.parse(run.created_at),
      visits: run.spread_visits,
      doneIndexes: [...(done.get(run.id) ?? [])],
    });
  }
  return open;
}

export async function GET(request: Request) {
  const startedAt = Date.now();
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseServerClient();

  const { data: clients, error: clientsError } = await supabase.from("clients").select("*");
  if (clientsError) {
    return NextResponse.json({ error: clientsError.message }, { status: 500 });
  }

  const summary: { clientId: string; clientName: string; status: string }[] = [];
  const now = Date.now();
  const clientIds = (clients ?? []).map((c) => c.id);
  const lastRunAt = await lastRunAtByClient(supabase, clientIds);
  let open: Map<string, OpenSpreadRun> | null = null;
  try {
    open = spreadEnabled() ? await openSpreadRuns(supabase, clientIds) : null;
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
  const visits = getSampleCount();

  // 병원마다 할 일을 정한다. 나눠 묻기를 못 쓰면 예전 규칙(주기가 지났으면 한 번에 다 묻기)
  const plans = (clients ?? []).map((client) => {
    const intervalDays = clientIntervalDays(client);
    const previous = lastRunAt.get(client.id);
    let plan: VisitPlan;
    if (open) {
      plan = planVisit({ now, intervalDays, visits, lastRunAt: previous, open: open.get(client.id) ?? null });
    } else if (previous !== undefined && now - previous < minRunGapMs(intervalDays)) {
      plan = { kind: "wait", reason: `${Math.round((now - previous) / 3_600_000)}시간 전 실행 · ${intervalDays}일 주기` };
    } else {
      plan = { kind: "start", visits: 0 };
    }
    return { client, plan };
  });

  // 마무리(호출 없음)·이어 묻기(질문당 1회라 빠름)를 먼저, 새 주기 시작은 오래 안 돌린 병원부터.
  // 시간이 모자라 밀린 병원이 다음 자동 실행 때 먼저 돌게 하기 위해서다.
  const order: Record<VisitPlan["kind"], number> = { finish: 0, continue: 1, start: 2, wait: 3 };
  plans.sort(
    (a, b) =>
      order[a.plan.kind] - order[b.plan.kind] ||
      (lastRunAt.get(a.client.id) ?? 0) - (lastRunAt.get(b.client.id) ?? 0)
  );

  const reportSummary: { clientId: string; clientName: string; status: string }[] = [];

  /** 측정을 마친 병원에 PDF 리포트를 보낸다. 크롬을 못 띄우면 PDF 없이 본문에 실어 보낸다. */
  async function sendReport(client: (typeof plans)[number]["client"]) {
    const note = (status: string) => reportSummary.push({ clientId: client.id, clientName: client.name, status });
    if (!client.contact_email) return note("건너뜀 (수신 이메일 없음)");
    if (Date.now() - startedAt > REPORT_BUDGET_MS) {
      return note("미룸 (실행 시간 한도 · 계정 관리의 '지금 발송'으로 보내세요)");
    }

    const deliver = async (render: PdfRenderer) => {
      try {
        const result = await sendClientReport(client.id, { generatePlan: false, render });
        note(`발송 완료 (${result.sentTo}${result.attached ? " · PDF 첨부" : " · PDF 없이 본문으로"})`);
      } catch (err) {
        note(`발송 실패: ${err instanceof Error ? err.message : String(err)}`);
      }
    };

    let delivered = false;
    try {
      await withPdfRenderer(async (render) => {
        await deliver(render);
        delivered = true;
      });
    } catch (err) {
      if (!delivered) {
        await deliver(async () => {
          throw err;
        });
      }
    }
  }

  // 병원을 한 곳씩 차례로 돌린다(동시에 돌리면 ChatGPT 분당 한도와 시간 한도에 걸린다)
  for (const { client, plan } of plans) {
    const push = (status: string) => summary.push({ clientId: client.id, clientName: client.name, status });

    if (plan.kind === "wait") {
      push(`건너뜀 (${plan.reason})`);
      continue;
    }

    if (plan.kind === "finish") {
      const { error } = await supabase
        .from("monitoring_runs")
        .update({ completed_at: new Date().toISOString() })
        .eq("id", plan.runId);
      push(error ? `마무리 실패: ${error.message}` : `측정 마무리 (${plan.reason})`);
      if (!error && client.auto_report_enabled) await sendReport(client);
      continue;
    }

    const clientStart = Date.now();
    if (clientStart - startedAt > START_BUDGET_MS) {
      push("미룸 (실행 시간 한도 · 다음 자동 실행 때 먼저 처리)");
      continue;
    }

    const visit =
      plan.kind === "continue"
        ? { runId: plan.runId, sampleIndex: plan.sampleIndex, visits: plan.visits }
        : open
          ? { runId: null, sampleIndex: 0, visits: plan.visits }
          : undefined;

    let completed = false;
    try {
      const result = await runMonitoringForClient(supabase, client, {
        deadline: Math.min(clientStart + CLIENT_CALL_BUDGET_MS, startedAt + CALL_BUDGET_MS),
        abortAt: Math.min(clientStart + CLIENT_ABORT_MS, startedAt + ABORT_MS),
        visit,
      });
      completed = Boolean(result?.completed);
      const step = visit ? ` · ${visit.sampleIndex + 1}/${visit.visits}회차` : "";
      push(
        result
          ? `완료 (${result.results.length}건${step})${result.warnings.length ? ` · 경고: ${result.warnings.join(" / ")}` : ""}`
          : "건너뜀 (등록된 질문 없음)"
      );
    } catch (err) {
      push(`실패: ${err instanceof Error ? err.message : String(err)}`);
    }

    // '체크 후 리포트 발송'을 켠 병원이면, 이번 주기 측정이 다 끝났을 때 다음 병원으로 넘어가기 전에 바로 보낸다
    if (completed && client.auto_report_enabled) await sendReport(client);
  }

  return NextResponse.json({ ranAt: new Date().toISOString(), summary, reportSummary });
}
