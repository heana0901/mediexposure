/** 자동 모니터링 기본 주기(일). 병원별 주기를 정하지 않은 클라이언트에 쓴다 */
export const DEFAULT_INTERVAL_DAYS = 7;

/** 병원별 주기로 고를 수 있는 값(일) */
export const INTERVAL_OPTIONS = [1, 2, 3, 5, 7, 10, 14, 30] as const;

/**
 * 기본 자동 모니터링 주기(일). MONITOR_INTERVAL_DAYS로 바꿀 수 있고, 비어 있거나 잘못된 값이면 7일.
 * cron은 매일 깨우고, 마지막 실행 후 이 주기가 지난 클라이언트만 다시 돌린다.
 */
export function getIntervalDays(): number {
  const days = Number(process.env.MONITOR_INTERVAL_DAYS);
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_INTERVAL_DAYS;
}

/** 클라이언트의 자동 모니터링 주기(일): 계정 관리에서 정한 병원별 주기, 없으면 기본 주기 */
export function clientIntervalDays(client: { monitor_interval_days?: number | null }): number {
  const days = client.monitor_interval_days;
  return typeof days === "number" && days > 0 ? days : getIntervalDays();
}

/**
 * 마지막 실행이 이 시간보다 오래됐으면 다시 돌린다.
 * 정확히 주기만큼으로 두면 cron 시각이 몇 초만 앞당겨져도 하루를 통째로 거르므로
 * 반나절(12시간)의 여유를 둔다. 7일 주기면 156시간이 기준이다.
 */
export function minRunGapMs(intervalDays: number): number {
  return Math.max(intervalDays * 24 - 12, 1) * 60 * 60 * 1000;
}

/**
 * 자동 측정을 며칠에 나눠 물을지. 기본은 나눠 묻는다. MONITOR_SPREAD=0이면 예전처럼 한 번에 묻는다.
 *
 * 같은 시각에 같은 질문을 3번 물으면 답이 서로 비슷해서(같은 검색 결과를 읽음) 3번이 사실상 1번에 가깝고,
 * 그날의 운이 숫자를 좌우한다(박진영병원 '안산허리디스크' ChatGPT: 3/3 → 2/3 → 0/3 → 1/3).
 * 주기 안에서 며칠 간격으로 1번씩 물으면 비용은 같고 주기 전체를 대표하는 숫자가 된다.
 */
export function spreadEnabled(): boolean {
  return process.env.MONITOR_SPREAD?.trim() !== "0";
}

const HOUR = 60 * 60 * 1000;

/** 아직 끝나지 않은(나눠 묻는 중인) 실행 */
export type OpenSpreadRun = {
  id: string;
  createdAt: number;
  visits: number;
  /** 이미 답을 받은 회차 번호(0부터) */
  doneIndexes: number[];
};

export type VisitPlan =
  /** 새 실행을 만들고 1회차를 묻는다 */
  | { kind: "start"; visits: number }
  /** 묻고 있던 실행에 sampleIndex 회차를 더한다 */
  | { kind: "continue"; runId: string; sampleIndex: number; visits: number }
  /** 묻고 있던 실행을 끝난 것으로 표시하고 리포트를 보낸다(모든 회차를 받았거나, 너무 오래 밀렸을 때) */
  | { kind: "finish"; runId: string; reason: string }
  | { kind: "wait"; reason: string };

/**
 * 이번 자동 실행에서 이 병원에 할 일.
 * - 묻고 있는 실행이 있으면: 다음 회차 예정 시각(주기를 회차 수로 나눈 간격)이 됐으면 묻는다.
 * - 없으면: 마지막 실행 후 주기가 지났으면 새 실행을 시작한다.
 * cron이 정해진 시각에만 깨므로 예정 시각보다 조금 일찍(간격의 절반, 최대 12시간) 와도 묻는다.
 */
export function planVisit({
  now,
  intervalDays,
  visits,
  lastRunAt,
  open,
}: {
  now: number;
  intervalDays: number;
  visits: number;
  lastRunAt: number | undefined;
  open: OpenSpreadRun | null;
}): VisitPlan {
  const intervalMs = intervalDays * 24 * HOUR;

  if (open) {
    const total = Math.max(1, open.visits);
    const next = Array.from({ length: total }, (_, i) => i).find((i) => !open.doneIndexes.includes(i));
    if (next === undefined) return { kind: "finish", runId: open.id, reason: "모든 회차 완료" };
    // 측정이 오래 막혔으면(키·크레딧 문제 등) 받은 만큼으로 마무리하고 새 주기로 넘어간다
    if (now - open.createdAt > 2 * intervalMs) {
      return { kind: "finish", runId: open.id, reason: `${next}/${total}회차까지만 받고 마무리(측정이 오래 밀림)` };
    }
    const spacing = intervalMs / total;
    const dueAt = open.createdAt + next * spacing - Math.min(12 * HOUR, spacing / 2);
    if (now >= dueAt) return { kind: "continue", runId: open.id, sampleIndex: next, visits: total };
    const hours = Math.ceil((dueAt - now) / HOUR);
    return { kind: "wait", reason: `측정 중 ${next}/${total}회 · 다음 회차는 약 ${hours}시간 뒤` };
  }

  if (lastRunAt !== undefined && now - lastRunAt < minRunGapMs(intervalDays)) {
    const hours = Math.round((now - lastRunAt) / HOUR);
    return { kind: "wait", reason: `${hours}시간 전 실행 · ${intervalDays}일 주기` };
  }
  return { kind: "start", visits };
}

/** "7일" → "매주", "14일" → "2주마다"처럼 읽기 쉬운 주기 이름 */
export function intervalLabel(days: number): string {
  if (days === 1) return "매일";
  if (days % 7 === 0) return days === 7 ? "매주" : `${days / 7}주마다`;
  return `${days}일마다`;
}
