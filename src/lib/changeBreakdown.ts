import { answerRates, competitorFrequency } from "./aggregate";
import { citesDomain, mergeKey } from "./nameMatch";
import { isProvider, type Provider } from "./providers";
import type { ChangeBreakdown, ExposureTally, ProviderCounts } from "./types";

/**
 * '지난 4주 대비' 숫자가 왜 변했는지 풀어 본다.
 *
 * 2026-12-30 박진영병원: 요약 카드에 '−25%p'만 있고 이유가 없어, 마케터가 어디를 손봐야 할지 알 수 없었다.
 * 실제 자료를 보니 Gemini에서 「안산허리디스크」(6번 중 6번 → 13번 중 5번)·「안산신경외과」 두 질문에서 빠졌고,
 * 경쟁 병원 추천 횟수는 거의 그대로였다(다른 병원이 올라온 게 아니라 우리만 빠진 경우).
 * 이런 구분이 보여야 '경쟁사 대응'과 '우리 정보 보강' 중 무엇을 할지 정할 수 있다.
 *
 * 요약 카드의 '지난 4주 대비'와 같은 기준을 쓴다: 대표 수치에 넣는 결과만(lib/basis.ts), 두 기간 모두 잰 AI만,
 * AI별 비율을 같은 무게로 평균.
 */
export type ChangeRow = {
  provider: string;
  mentioned: boolean;
  created_at: string;
  keyword_id: string | null;
  keyword_text?: string | null;
  competitors?: string[] | null;
  sources?: { url: string; title?: string | null }[] | null;
  searched?: boolean | null;
};

/** 이보다 답변이 적은 질문은 '많이 변한 질문'으로 꼽지 않는다(두세 번 물은 결과는 한 번 차이로 30%p씩 움직인다) */
const MIN_ANSWERS = 4;

type Period = "before" | "now";

function tallyRates(rows: ChangeRow[]): { tally: ExposureTally; rate: number | null } {
  const counts: ProviderCounts = {};
  const answers: ProviderCounts = {};
  let count = 0;
  for (const r of rows) {
    if (!isProvider(r.provider)) continue;
    answers[r.provider] = (answers[r.provider] ?? 0) + 1;
    if (r.mentioned) {
      counts[r.provider] = (counts[r.provider] ?? 0) + 1;
      count += 1;
    }
  }
  return { tally: { count, total: rows.length }, rate: answerRates(counts, answers).rate };
}

/**
 * 두 기간의 차이가 측정 수에 비해 뚜렷한지(두 비율 차이의 z값 1.96 미만이면 우연일 수 있다고 본다).
 * 한 번 측정이 질문당 3회뿐이라, 측정 2회끼리 비교하면 20%p 차이도 우연히 나온다.
 * 어림 판단이다: 같은 질문을 되풀이해 물은 답변이라 서로 완전히 독립은 아니다.
 */
function isUncertain(before: ExposureTally, now: ExposureTally): boolean {
  if (!before.total || !now.total) return true;
  const p1 = before.count / before.total;
  const p2 = now.count / now.total;
  const pooled = (before.count + now.count) / (before.total + now.total);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / before.total + 1 / now.total));
  return se === 0 ? false : Math.abs(p1 - p2) / se < 1.96;
}

export function changeBreakdown(
  rows: ChangeRow[],
  {
    cut,
    providers,
    client,
  }: {
    /** 이 시각부터가 '최근 4주' */
    cut: string;
    /** 두 기간 모두 잰 AI */
    providers: Provider[];
    client: { name: string; aliases?: string[]; region?: string | null; website_url?: string | null };
  }
): ChangeBreakdown | null {
  const shared = new Set<string>(providers);
  const used = rows.filter((r) => shared.has(r.provider));
  const split: Record<Period, ChangeRow[]> = {
    before: used.filter((r) => r.created_at < cut),
    now: used.filter((r) => r.created_at >= cut),
  };
  if (!split.before.length || !split.now.length) return null;

  const total = { before: tallyRates(split.before), now: tallyRates(split.now) };
  if (total.before.rate === null || total.now.rate === null) return null;
  const runDays = (list: ChangeRow[]) => new Set(list.map((r) => r.created_at.slice(0, 10))).size;

  // 질문별. 지운 질문도 결과에는 keyword_id·문구 사본이 남아 있다(013).
  const byQuestion = new Map<string, { text: string; before: ChangeRow[]; now: ChangeRow[] }>();
  for (const period of ["before", "now"] as const) {
    for (const r of split[period]) {
      const key = r.keyword_id ?? r.keyword_text ?? "";
      if (!key) continue;
      const q = byQuestion.get(key) ?? { text: r.keyword_text ?? "", before: [], now: [] };
      if (!q.text && r.keyword_text) q.text = r.keyword_text;
      q[period].push(r);
      byQuestion.set(key, q);
    }
  }
  const questions = [...byQuestion.entries()]
    .map(([key, q]) => {
      const b = q.before.length ? tallyRates(q.before) : null;
      const n = q.now.length ? tallyRates(q.now) : null;
      return {
        keywordId: key,
        text: q.text,
        before: b && b.rate !== null ? { ...b.tally, rate: b.rate } : null,
        now: n && n.rate !== null ? { ...n.tally, rate: n.rate } : null,
        diff: b && n && b.rate !== null && n.rate !== null ? n.rate - b.rate : null,
        few: (b?.tally.total ?? 0) < MIN_ANSWERS || (n?.tally.total ?? 0) < MIN_ANSWERS,
      };
    })
    // 많이 떨어진 질문부터. 한쪽 기간에만 있는 질문은 맨 뒤
    .sort((a, b) => (a.diff ?? 999) - (b.diff ?? 999));

  // 질문 구성이 달라졌으면(새 질문 추가·삭제) 두 기간 모두 잰 질문만으로 다시 계산한다.
  // 어려운 질문을 새로 넣기만 해도 전체 수치는 떨어지기 때문이다.
  let sameQuestions: ChangeBreakdown["sameQuestions"] = null;
  const both = new Set([...byQuestion.entries()].filter(([, q]) => q.before.length && q.now.length).map(([key]) => key));
  if (both.size > 0 && both.size < byQuestion.size) {
    const keep = (list: ChangeRow[]) => list.filter((r) => both.has(r.keyword_id ?? r.keyword_text ?? ""));
    const b = tallyRates(keep(split.before)).rate;
    const n = tallyRates(keep(split.now)).rate;
    if (b !== null && n !== null) sameQuestions = { before: b, now: n };
  }

  // 경쟁 병원: 같은 병원을 표기가 달라도 한 줄로(mergeKey), 기간별 '답변 100번 중 몇 번'
  const region = client.region ?? null;
  const freq = {
    before: competitorFrequency(split.before, client),
    now: competitorFrequency(split.now, client),
  };
  const beforeRate = new Map(freq.before.map((c) => [mergeKey(c.name, region), c.rate ?? null]));
  const nowRate = new Map(freq.now.map((c) => [mergeKey(c.name, region), c.rate ?? null]));
  const beforeCount = new Map(freq.before.map((c) => [mergeKey(c.name, region), c.total]));

  // 최근 4주에 우리가 빠진 답변에서 대신 추천된 병원
  const missed = split.now.filter((r) => !r.mentioned);
  const instead = competitorFrequency(missed, client)
    .slice(0, 5)
    .map((c) => {
      const key = mergeKey(c.name, region);
      return { name: c.name, count: c.total, before: beforeRate.get(key) ?? null, now: nowRate.get(key) ?? null };
    });

  // 같은 기간 눈에 띄게 더 자주 나온 병원. 10%p 넘게 올랐고, 측정 수에 비해 뚜렷한 차이인 곳만 꼽는다.
  // 2026-12-30 박진영병원: 안산튼튼병원이 60% → 72%였지만 답변 30개·53개로는 우연히도 나오는 차이였다.
  // 이런 걸 '경쟁 병원이 올라왔다'고 적으면 마케터가 엉뚱한 병원을 쫓게 된다.
  const risers = freq.now
    .map((c) => {
      const key = mergeKey(c.name, region);
      const before = beforeRate.get(key) ?? 0;
      const clear = !isUncertain(
        { count: beforeCount.get(key) ?? 0, total: split.before.length },
        { count: c.total, total: split.now.length }
      );
      return { name: c.name, before, now: c.rate ?? 0, diff: (c.rate ?? 0) - before, clear };
    })
    .filter((c) => c.diff >= 10 && c.clear)
    .map(({ name, before, now, diff }) => ({ name, before, now, diff }))
    .sort((a, b) => b.diff - a.diff)
    .slice(0, 3);

  // AI가 검색하지 않고 답한 경우. 검색 여부를 기록한 답변만 센다(012 이전은 null).
  const skipTally = (list: ChangeRow[]): ExposureTally => {
    const known = list.filter((r) => typeof r.searched === "boolean");
    return { count: known.filter((r) => r.searched === false).length, total: known.length };
  };
  const skipped = { before: skipTally(split.before), now: skipTally(split.now) };
  const skippedNow = split.now.filter((r) => r.searched === false);
  const searchSkipped =
    skipped.before.total && skipped.now.total
      ? { ...skipped, mentionedWhenSkipped: { count: skippedNow.filter((r) => r.mentioned).length, total: skippedNow.length } }
      : null;

  // 우리 홈페이지가 출처로 쓰인 비율(출처가 붙은 답변 중)
  const citeTally = (list: ChangeRow[]): ExposureTally => {
    const withSources = list.filter((r) => (r.sources ?? []).length > 0);
    return { count: withSources.filter((r) => citesDomain(r.sources ?? [], client.website_url)).length, total: withSources.length };
  };
  const cite = { before: citeTally(split.before), now: citeTally(split.now) };
  const ownCitation = client.website_url && cite.before.total && cite.now.total ? cite : null;

  return {
    providers,
    before: { ...total.before.tally, rate: total.before.rate, runDays: runDays(split.before) },
    now: { ...total.now.tally, rate: total.now.rate, runDays: runDays(split.now) },
    uncertain: isUncertain(total.before.tally, total.now.tally),
    questions,
    sameQuestions,
    instead: { answers: missed.length, hospitals: instead },
    risers,
    searchSkipped,
    ownCitation,
  };
}

const pct = (t: ExposureTally) => (t.total ? Math.round((t.count / t.total) * 100) : 0);

/**
 * 화면·리포트에 쓰는 설명 문장. 사실만 적는다(원인을 단정하지 않는다: 자료로 알 수 있는 건
 * '어느 질문에서, 누구 대신'까지다).
 */
export function changeFindings(b: ChangeBreakdown): { tone: "down" | "up" | "flat"; lines: string[] } {
  const diff = b.now.rate - b.before.rate;
  const tone = diff <= -5 ? "down" : diff >= 5 ? "up" : "flat";
  const lines: string[] = [];
  const solid = b.questions.filter((q) => q.diff !== null && !q.few);

  if (tone === "flat") {
    lines.push("전체 추천 확률은 지난 4주와 비슷합니다.");
  }

  // 질문을 새로 넣거나 지워서 생긴 변화: 같은 질문끼리는 그대로인데 전체 수치만 움직인 경우.
  // 이때 '여러 질문에서 빠졌다'·'우리만 빠졌다'고 적으면 틀린 설명이 된다.
  if (b.sameQuestions && tone !== "flat" && Math.abs(b.sameQuestions.now - b.sameQuestions.before) < 5) {
    const added = b.questions.filter((q) => !q.before && q.now).map((q) => `「${q.text}」(${q.now!.rate}%)`);
    const removed = b.questions.filter((q) => q.before && !q.now).map((q) => `「${q.text}」(${q.before!.rate}%)`);
    const what = [added.length && `새로 잰 질문 ${added.join(", ")}`, removed.length && `최근에 재지 않은 질문 ${removed.join(", ")}`]
      .filter(Boolean)
      .join(", ");
    lines.push(`질문 구성이 달라져 생긴 변화입니다${what ? `: ${what}` : ""}.`);
    lines.push(`두 기간 모두 잰 질문만 비교하면 ${b.sameQuestions.before}% → ${b.sameQuestions.now}%로 거의 그대로입니다.`);
    return { tone, lines };
  }
  const dropped = solid.filter((q) => (q.diff ?? 0) <= -15).slice(0, 2);
  const rose = [...solid].reverse().filter((q) => (q.diff ?? 0) >= 15).slice(0, 2);
  const describe = (list: typeof solid) =>
    list.map((q) => `「${q.text}」(${q.before!.rate}% → ${q.now!.rate}%)`).join(", ");
  if (tone !== "up" && dropped.length) lines.push(`${describe(dropped)}에서 많이 빠졌습니다.`);
  if (tone !== "down" && rose.length) lines.push(`${describe(rose)}에서 많이 올랐습니다.`);
  if (tone === "down" && !dropped.length && solid.length >= 2) lines.push("특정 질문 하나가 아니라 여러 질문에서 조금씩 빠졌습니다.");
  if (tone === "up" && !rose.length && solid.length >= 2) lines.push("특정 질문 하나가 아니라 여러 질문에서 조금씩 올랐습니다.");

  if (b.sameQuestions && tone !== "flat") {
    const same = b.sameQuestions.now - b.sameQuestions.before;
    if (Math.abs(same - diff) >= 5) {
      lines.push(
        `질문 구성이 달라졌습니다. 두 기간 모두 잰 질문만 비교하면 ${b.sameQuestions.before}% → ${b.sameQuestions.now}%입니다.`
      );
    }
  }

  if (tone === "down") {
    if (b.risers.length) {
      lines.push(
        `같은 기간 ${b.risers.map((r) => `${r.name}(${r.before}% → ${r.now}%)`).join(", ")}이 더 자주 추천됐습니다.`
      );
    } else if (b.instead.hospitals.length) {
      lines.push("눈에 띄게 더 자주 추천된 경쟁 병원은 없습니다. 다른 병원이 올라온 것이 아니라 우리 병원만 빠진 것으로 보입니다.");
    }
  }

  if (b.searchSkipped) {
    const before = pct(b.searchSkipped.before);
    const now = pct(b.searchSkipped.now);
    const m = b.searchSkipped.mentionedWhenSkipped;
    // 뚜렷한 차이일 때만 적는다(질환 이름만 묻는 질문은 원래 검색 없이 설명만 하는 답이 섞여 있다)
    if (tone === "down" && now - before >= 10 && m.total > 0 && !isUncertain(b.searchSkipped.before, b.searchSkipped.now)) {
      lines.push(
        `AI가 검색하지 않고 답한 경우가 ${before}% → ${now}%로 늘었습니다. 그렇게 답한 ${m.total}개 중 우리 병원이 나온 답은 ${m.count}개입니다.`
      );
    }
  }

  if (b.ownCitation) {
    const before = pct(b.ownCitation.before);
    const now = pct(b.ownCitation.now);
    const moved = (tone === "down" && before - now >= 10) || (tone === "up" && now - before >= 10);
    if (moved && !isUncertain(b.ownCitation.before, b.ownCitation.now)) {
      lines.push(`우리 홈페이지가 답변 출처로 쓰인 비율이 ${before}% → ${now}%로 ${now < before ? "줄었습니다" : "늘었습니다"}.`);
    }
  }

  if (b.uncertain && tone !== "flat") {
    lines.push(
      `측정 수가 적어(그 전 답변 ${b.before.total}개 · 최근 ${b.now.total}개) 우연히 생긴 차이일 수 있습니다. 다음 측정까지 지켜보세요.`
    );
  }
  return { tone, lines };
}
