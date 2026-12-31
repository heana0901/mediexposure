import type { ExposureTally, RivalIntro, RivalReasons } from "./types";

/**
 * 왜 경쟁 병원이 더 추천되나 (경쟁분석 > 인사이트).
 *
 * 2026-12-31 박진영병원 답변을 직접 읽어 찾은 두 가지를 다른 병원도 볼 수 있게 계산으로 옮겼다.
 *  ① Gemini는 우리 홈페이지를 출처로 읽은 답변에서만 우리 병원을 추천했다(읽은 답변 21개 중 18개 추천 ↔ 안 읽은 27개 중 0개).
 *  ② 경쟁 병원은 "보건복지부 지정 척추전문병원"·"유일한 상급종합병원"처럼 한 줄 소개말이 붙는데,
 *     우리 병원은 추천될 때도 절반 넘게 "A병원 / 우리 병원 / B병원 등"으로 묶여 나왔다.
 *
 * 분석 모델에게 "이유를 설명하라"고 맡기지 않고 답변 글에서 센다. 모델은 그럴듯한 이유를 지어내고
 * 물을 때마다 답이 달라진다(lib/brandCheck.ts에서 비교 판정을 두 번 틀리게 읽었다). 세는 방식이라 같은 답변이면 늘 같은 결과가 나온다.
 *
 * 서버 전용 코드를 쓰지 않는다. 입력은 route에서 미리 다듬어 넘긴다(출처에 우리 홈페이지가 있는지 등).
 */

export type ReasonRow = {
  provider: string;
  mentioned: boolean;
  /** AI가 웹 검색을 하고 답했는지 */
  searched: boolean;
  /** 출처에 우리 홈페이지가 있는지. 출처 도메인을 알 수 없는 답변은 null */
  cited: boolean | null;
  /** 출처 도메인(우리 홈페이지 제외) */
  hosts: string[];
  /** 답변이 병원 이름을 하나라도 댔는지 */
  named: boolean;
  raw: string;
};

type Hospital = { name: string; names: string[] };

export type ReasonOptions = {
  self: Hospital;
  /** 경쟁 병원. 많이 추천된 순서 */
  rivals: Hospital[];
  subject: "병원" | "업체";
  providerLabel: (provider: string) => string;
  /** 지역 이름("안산" 등). 소개말에서 뺀다 */
  regionWords?: string[];
  /** 소개말로 치지 않을 말. 우리 진료과("이비인후과")는 그 지역 경쟁 병원 모두에 붙어 구별이 안 된다 */
  skipWords?: string[];
};

/** 소개말을 보여 줄 경쟁 병원 수 */
const MAX_RIVALS = 5;
/** 소개 문장이 이보다 적게 잡힌 병원은 소개말을 뽑지 않는다(우연히 겹친 낱말이 소개말처럼 보인다) */
const MIN_MENTIONS = 4;
/** 이 비율 이상의 소개 문장에 나온 낱말만 소개말 후보 */
const MIN_SHARE = 0.3;
/** 다른 병원보다 이만큼(비율 차) 더 자주 붙어야 '그 병원만의' 소개말 */
const MIN_EDGE = 0.15;

const pct = (t: ExposureTally) => (t.total ? Math.round((t.count / t.total) * 100) : 0);

/** 두 비율의 차이가 표본 수로 봤을 때 우연일 수 있는지(changeBreakdown.ts와 같은 기준) */
function uncertain(a: ExposureTally, b: ExposureTally): boolean {
  if (!a.total || !b.total) return true;
  const pooled = (a.count + b.count) / (a.total + b.total);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.total + 1 / b.total));
  return se === 0 ? false : Math.abs(a.count / a.total - b.count / b.total) / se < 1.96;
}

/** 받침에 따라 조사를 고른다: josa("병원", "은", "는") → "병원은" */
function josa(word: string, withFinal: string, withoutFinal: string): string {
  const last = word.charCodeAt(word.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return `${word}${withFinal}(${withoutFinal})`;
  return word + ((last - 0xac00) % 28 ? withFinal : withoutFinal);
}

const compact = (text: string) => text.replace(/[\s*_`'"‘’“”「」『』]/g, "").toLowerCase();

/** 꾸밈 기호와 글머리표를 뗀 한 줄. 표의 칸막이(|)는 띄어쓰기로 */
const cleanLine = (line: string) =>
  line
    .replace(/[*_`#>]/g, "")
    .replace(/\|/g, " ")
    .replace(/^[\s\-•\d.)]+/, "")
    .replace(/\s+/g, " ")
    .trim();

/** 어느 병원에나 붙는 말. 소개말로 치지 않는다 */
const STOP = new Set(
  (
    "병원 의원 의료기관 특징 위치 장점 강점 추천 대상 증상 진료 치료 질환 중점 중심 분야 운영 환자 경우 가능 필요 방문 위주 관련 다양 대표 지역 인근 소재 " +
    "시행 진행 제공 보유 대해 대한 통해 위해 주로 가장 매우 있습니다 있는 있어 있으며 있고 합니다 하는 하며 입니다 이상 정도 내용 참고 적합 특화 전문 " +
    "곳으로 곳입니다 병원들 의원들 곳들 중 및 수 등 곳 분 것 때 더 내 또는 그리고 위한 같은 많은 많습니다 좋습니다 됩니다 되어 갖추어져 갖추고 진료과목 주요 기타 예 주소 필요한 있거나 고려해볼 권장 부근"
  ).split(" ")
);

/** 조사·어미. 두 글자 이상은 그냥 떼고, 한 글자는 떼고 남은 말이 다른 곳에도 나올 때만 뗀다("전문의"의 '의'를 떼지 않으려고) */
const ENDING = /(으로서|으로써|으로는|으로도|으로|에서는|에서도|에서|에게|에는|이며|이고|이자|이라는|입니다|이다|이나|하며|하고|하여|하는|합니다|됩니다|들이|들을|들의|까지|부터|로서|로써)$/;
const ONE_ENDING = /[을를은는에와로과의가이도]$/;
/** 끝 글자가 조사처럼 보이지만 낱말의 일부인 것 */
const NOT_ENDING = /(전문의|주치의|전공의|전문가|인지도|만족도|난이도|숙련도|선호도)$/;

function tokensOf(text: string): string[] {
  return text.split(/[^가-힣A-Za-z0-9]+/).filter((t) => t.length >= 2 && !/^\d+$/.test(t));
}

type Passage = { text: string; grouped: boolean };

/** 위치·연락처를 적은 줄. 소개말이 아니다(지도 기반 AI는 이름 바로 다음 줄이 주소다) */
const INFO_LINE = /^(위치|주소|전화|전화번호|연락처|문의|진료\s?시간|영업\s?시간|운영\s?시간|홈페이지|웹사이트|평점|별점|리뷰)\s*[:：]/;
/** 괄호 안 낱말 중 지명으로 볼 것. 괄호에는 "(상급종합병원)" 같은 소개말도 들어 있어 전부 지명으로 보면 안 된다 */
const PLACE_TOKEN = /^[가-힣0-9]{1,5}(동|구|역|시|로|길|읍|면)$/;

export function rivalReasons(rows: ReasonRow[], opts: ReasonOptions): RivalReasons {
  const { self, subject, providerLabel } = opts;
  const providers = [...new Set(rows.map((r) => r.provider))];

  // ① 출처 효과: 우리 홈페이지를 읽은 답변과 안 읽은 답변에서 추천된 비율
  const citation: RivalReasons["citation"] = [];
  for (const provider of providers) {
    const mine = rows.filter((r) => r.provider === provider && r.searched && r.cited !== null);
    const tally = (cited: boolean): ExposureTally => {
      const group = mine.filter((r) => r.cited === cited);
      return { count: group.filter((r) => r.mentioned).length, total: group.length };
    };
    const cited = tally(true);
    const uncited = tally(false);
    // 한쪽이 너무 적으면 비교가 안 된다(지도 기반 AI는 출처가 지도뿐이라 '읽은 답변'이 0)
    if (cited.total >= 3 && uncited.total >= 3) citation.push({ provider, cited, uncited, uncertain: uncertain(cited, uncited) });
  }

  // 검색 없이 답한 답변: 병원 이름이 아예 안 나오는 일반 설명이 많다. 경쟁에서 진 게 아니라 질문이 추천 질문이 아니었던 것
  const noSearch: RivalReasons["noSearch"] = providers
    .map((provider) => {
      const mine = rows.filter((r) => r.provider === provider);
      const skipped = mine.filter((r) => !r.searched);
      return { provider, total: mine.length, noSearch: skipped.length, named: skipped.filter((r) => r.named).length };
    })
    .filter((n) => n.noSearch > 0);

  // 우리가 빠진 답변에서 AI가 읽은 사이트
  const missed = rows.filter((r) => !r.mentioned && r.hosts.length > 0);
  const hostCount = new Map<string, number>();
  for (const r of missed) for (const h of new Set(r.hosts)) hostCount.set(h, (hostCount.get(h) ?? 0) + 1);
  const missSources = [...hostCount.entries()]
    .filter(([host]) => !/(^|\.)google\.com$/.test(host))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([host, count]) => ({ host, count }));

  // ② 소개말: 답변에서 병원 이름이 나온 줄을 모아, 그 병원 줄에만 자주 나오는 낱말을 센다
  const all: (Hospital & { id: number })[] = [self, ...opts.rivals].map((h, id) => ({ ...h, id }));
  // 긴 이름부터 찾고 찾은 자리는 지운다("안산에이스병원" 안의 "에이스병원"을 두 번 세지 않으려고)
  const lookup = all
    .flatMap((h) => [...new Set(h.names.map(compact))].filter((n) => n.length >= 3).map((name) => ({ id: h.id, name })))
    .sort((a, b) => b.name.length - a.name.length);
  function hospitalsIn(line: string): Set<number> {
    let rest = compact(line);
    const found = new Set<number>();
    for (const { id, name } of lookup) {
      if (!rest.includes(name)) continue;
      found.add(id);
      rest = rest.split(name).join("\u0000");
    }
    return found;
  }
  /** 병원 이름과 괄호 안(위치 표기)을 지운 글 */
  function withoutNames(text: string): string {
    let out = text.replace(/\([^)]*\)/g, " ");
    for (const h of all) for (const n of h.names) if (n.length >= 3) out = out.split(n).join(" ");
    return out;
  }

  const shown = all.filter((h) => h.id === 0 || h.id <= MAX_RIVALS);
  const passages = new Map<number, Passage[]>(shown.map((h) => [h.id, []]));
  const places = new Set<string>((opts.regionWords ?? []).map((w) => w.trim()).filter(Boolean));
  for (const r of rows) {
    if (!r.raw) continue;
    const lines = r.raw.split("\n").map(cleanLine).filter(Boolean);
    const inLine = lines.map(hospitalsIn);
    for (const h of shown) {
      const at = inLine.findIndex((set) => set.has(h.id));
      if (at < 0) continue;
      const parts = [lines[at]];
      let described = withoutNames(lines[at]).trim().length;
      // "**안산21세기병원**"처럼 이름만 있는 줄이면 소개가 적힌 다음 줄을 붙인다. 다른 병원이 나오는 줄에서 멈춘다.
      // 위치·연락처 줄은 건너뛰고 소개가 나올 때까지 본다
      for (let j = at + 1; j < lines.length && j <= at + 4 && described < 25; j++) {
        if (inLine[j].size > 0) break;
        if (INFO_LINE.test(lines[j])) continue;
        parts.push(lines[j]);
        described += lines[j].length;
      }
      const text = parts.join(" ");
      passages.get(h.id)!.push({ text: text.length > 260 ? text.slice(0, 260) : text, grouped: inLine[at].size >= 2 });
      // 괄호 안의 지명("단원구 고잔동")은 소개말에서 뺀다
      for (const m of text.matchAll(/\(([^)]*)\)/g)) for (const t of tokensOf(m[1])) {
        if (!PLACE_TOKEN.test(t)) continue;
        places.add(t);
        // "(지축역)"이면 "지축"도 지명이다
        if (t.length >= 3) places.add(t.slice(0, -1));
      }
      // "원흥·삼송 부근"처럼 괄호 밖에서 위치를 말한 곳. 바로 앞에 ·나 /로 이어진 말만 지명으로 본다
      // (띄어쓰기까지 거슬러 가면 "척추 수술 삼송 부근"의 "척추"도 지명이 된다)
      for (const m of text.matchAll(/([가-힣0-9]{2,6}(?:[·/,][가-힣0-9]{2,6})*)\s?(?:부근|인근|근처|일대|방면)/g)) {
        for (const t of tokensOf(m[1])) {
          if (/(병원|의원|센터|과)$/.test(t)) continue;
          places.add(t);
          if (PLACE_TOKEN.test(t) && t.length >= 3) places.add(t.slice(0, -1));
        }
      }
    }
  }

  // 낱말 다듬기: 조사·어미를 뗀다
  const rawTokens = new Map<number, string[][]>();
  const vocab = new Set<string>();
  for (const [id, list] of passages) {
    const perPassage = list.map((p) => tokensOf(withoutNames(p.text)));
    rawTokens.set(id, perPassage);
    for (const tokens of perPassage) for (const t of tokens) vocab.add(t);
  }
  function stem(token: string): string {
    const cut = token.replace(ENDING, "");
    if (cut !== token && cut.length >= 2) return cut;
    if (ONE_ENDING.test(token) && !NOT_ENDING.test(token)) {
      const base = token.slice(0, -1);
      // 떼고 남은 말이 홀로도 나오거나, 다른 조사가 붙은 꼴로도 나올 때만 뗀다: "내시경과"·"내시경을" → "내시경".
      // "정형외과"는 "정형외"가 어디에도 없으니 그대로 남는다
      if (base.length >= 2 && (vocab.has(base) || [..."을를은는에와로과의가이도"].some((e) => e !== token.slice(-1) && vocab.has(base + e)))) return base;
    }
    return token;
  }
  const skip = new Set((opts.skipWords ?? []).flatMap(tokensOf));
  /** 병원별: 낱말 → 그 낱말이 나온 소개 문장 수 */
  const df = new Map<number, Map<string, number>>();
  for (const [id, perPassage] of rawTokens) {
    const counts = new Map<string, number>();
    for (const tokens of perPassage) {
      for (const term of new Set(tokens.map(stem))) {
        // "원흥·삼송 부근"처럼 괄호 밖에 나온 지명: 같은 글에 "원흥역"·"원흥동"이 있으면 지명으로 본다
        if (STOP.has(term) || places.has(term) || skip.has(term) || vocab.has(`${term}역`) || vocab.has(`${term}동`)) continue;
        counts.set(term, (counts.get(term) ?? 0) + 1);
      }
    }
    df.set(id, counts);
  }
  const mentionsOf = (id: number) => passages.get(id)?.length ?? 0;
  const shareOf = (id: number, term: string) => (mentionsOf(id) ? (df.get(id)?.get(term) ?? 0) / mentionsOf(id) : 0);

  const intros: RivalIntro[] = [];
  for (const h of shown) {
    const mentions = mentionsOf(h.id);
    if (mentions === 0) continue;
    const others = shown.filter((o) => o.id !== h.id && mentionsOf(o.id) >= MIN_MENTIONS);
    const otherTotal = others.reduce((sum, o) => sum + mentionsOf(o.id), 0);
    const scored =
      mentions < MIN_MENTIONS
        ? []
        : [...(df.get(h.id) ?? [])]
            .map(([term, count]) => {
              const elsewhere = otherTotal ? others.reduce((sum, o) => sum + (df.get(o.id)?.get(term) ?? 0), 0) / otherTotal : 0;
              return { term, count, edge: count / mentions - elsewhere };
            })
            .filter((t) => t.count / mentions >= MIN_SHARE && t.count >= 2)
            .sort((a, b) => b.edge - a.edge || b.count - a.count);
    const withShared = scored.map((t) => ({ ...t, sharedWith: others.filter((o) => shareOf(o.id, t.term) >= 0.5).map((o) => o.name) }));
    // 경쟁 병원은 '그 병원만의' 말만(두 곳 이상에 똑같이 붙는 "척추"·"관절" 같은 말은 뺀다),
    // 우리 병원은 자주 붙는 말을 그대로 보여 준다(남들과 같은 말이라는 것이 곧 발견이다)
    const picked = (h.id === 0 ? withShared : withShared.filter((t) => t.edge >= MIN_EDGE && t.sharedWith.length < 2)).slice(0, 4);
    const terms = picked.map((t) => ({ term: t.term, count: t.count, distinct: t.edge >= MIN_EDGE, sharedWith: t.sharedWith }));
    // 대표 문장: 소개말이 가장 많이 든 문장, 같으면 짧은 것
    const list = passages.get(h.id)!;
    const best = [...list]
      .map((p) => ({ p, hits: picked.filter((t) => p.text.includes(t.term)).length }))
      .sort((a, b) => b.hits - a.hits || Number(a.p.grouped) - Number(b.p.grouped) || a.p.text.length - b.p.text.length)[0];
    intros.push({
      name: h.name,
      isSelf: h.id === 0,
      mentions,
      grouped: list.filter((p) => p.grouped).length,
      terms,
      // 이름만 있는 줄("서울이비인후과의원")은 소개 문장이 아니라서 보여 주지 않는다
      quote:
        best && withoutNames(best.p.text).replace(/[^가-힣A-Za-z0-9]/g, "").length >= 6
          ? best.p.text.length > 170
            ? `${best.p.text.slice(0, 170)}…`
            : best.p.text
          : null,
    });
  }

  // 발견과 할 일
  const findings: string[] = [];
  const actions: string[] = [];
  const me = intros.find((i) => i.isSelf);
  const rivalIntros = intros.filter((i) => !i.isSelf);

  const solid = citation.filter((c) => !c.uncertain && pct(c.cited) > pct(c.uncited));
  for (const c of solid) {
    findings.push(
      `${providerLabel(c.provider)}: 우리 홈페이지를 읽은 답변 ${c.cited.total}개 중 ${c.cited.count}개(${pct(c.cited)}%)에서 우리 ${subject}을 추천했고, 읽지 않은 답변 ${c.uncited.total}개 중에서는 ${c.uncited.count}개(${pct(c.uncited)}%)뿐입니다.`
    );
  }
  // 차이를 비교할 수도 없을 만큼 우리 홈페이지가 안 읽히는 경우(이음이비인후과: 다른 사이트를 읽은 답변은 수십 개인데 우리 홈페이지는 0~2개)
  const siteAnswers = rows.filter((r) => r.searched && r.cited !== null && (r.cited || r.hosts.some((h) => !/(^|\.)google\.com$/.test(h))));
  const readOurs = siteAnswers.filter((r) => r.cited).length;
  const rarelyRead = solid.length === 0 && siteAnswers.length >= 10 && readOurs / siteAnswers.length < 0.1;
  if (rarelyRead) {
    findings.push(
      `AI가 웹사이트를 읽고 답한 ${siteAnswers.length}개 답변 중 우리 홈페이지를 읽은 것은 ${readOurs === 0 ? "하나도 없습니다" : `${readOurs}개뿐입니다`}.`
    );
  }
  if (solid.length > 0 || rarelyRead) {
    actions.push(
      `AI가 우리 홈페이지를 읽게 만드는 것이 먼저입니다. 질문마다 그 질문에 바로 답하는 페이지를 만들고, 첫 문단에 ${subject} 위치·진료 내용을 글자로 적으세요 (옆 '콘텐츠 처방'에서 페이지 설계를 볼 수 있습니다).`
    );
  }

  for (const r of rivalIntros.filter((i) => i.terms.length > 0).slice(0, 2)) {
    const top = r.terms[0];
    findings.push(
      `${josa(r.name, "은", "는")} "${r.terms.slice(0, 3).map((t) => t.term).join(" · ")}"${r.terms.length > 1 ? " 같은 말" : josa(top.term, "이라는 말", "라는 말").slice(top.term.length)}로 소개됩니다 (소개 ${r.mentions}번 중 "${top.term}" ${top.count}번).`
    );
  }

  let weakIntro = false;
  // 경쟁 병원에도 소개말이 없는 지역(동네 의원이 많은 곳): 이름·위치만 나열된다. 먼저 소개말을 갖는 쪽이 눈에 띈다
  const ranked = rivalIntros.filter((r) => r.mentions >= MIN_MENTIONS);
  const bare = ranked.filter((r) => r.terms.length === 0);
  if (ranked.length >= 3 && bare.length / ranked.length >= 0.5) {
    weakIntro = true;
    findings.push(
      `AI는 이 지역 ${subject}을 소개말 없이 이름·위치 위주로 나열합니다 (많이 소개된 ${ranked.length}곳 중 ${bare.length}곳은 되풀이해 붙는 소개말이 없음).`
    );
  }
  if (me && me.mentions >= MIN_MENTIONS) {
    const myGrouped = me.grouped / me.mentions;
    const rivalGrouped = rivalIntros.filter((r) => r.mentions >= MIN_MENTIONS).map((r) => r.grouped / r.mentions);
    const lowest = rivalGrouped.length ? Math.min(...rivalGrouped) : null;
    // 지도 기반 AI는 병원을 한 곳씩 따로 소개해서 전체로 보면 비율이 낮아진다. 그래서 문턱을 낮게 잡고, 가장 덜 묶이는 경쟁 병원과의 차이를 본다
    if (myGrouped >= 0.2 && (lowest === null || myGrouped - lowest >= 0.15)) {
      weakIntro = true;
      const leader = rivalIntros.find((r) => r.mentions >= MIN_MENTIONS);
      findings.push(
        `우리 ${subject}은 추천될 때도 ${me.mentions}번 중 ${me.grouped}번은 다른 ${subject}과 한 줄에 묶여 소개됩니다${
          leader ? ` (${leader.name} ${leader.mentions}번 중 ${leader.grouped}번)` : ""
        }.`
      );
    }
    const shared = me.terms.filter((t) => t.sharedWith.length > 0);
    if (shared.length > 0) {
      weakIntro = true;
      const t = shared[0];
      const label = shared.length > 1 ? `"${t.term}" 등 ${shared.length}개 말은` : `"${t.term}"${josa(t.term, "은", "는").slice(t.term.length)}`;
      findings.push(`우리 ${subject}에 붙는 ${label} ${t.sharedWith.slice(0, 3).join(" · ")}에도 똑같이 붙습니다.`);
    } else if (me.terms.length === 0) {
      weakIntro = true;
      findings.push(`우리 ${subject}을 소개하는 문장에 되풀이해 나오는 말이 없습니다.`);
    }
  }
  if (weakIntro) {
    actions.push(
      `우리 ${subject}만의 한 줄 소개를 정해 홈페이지 첫 화면·네이버 플레이스·구글 비즈니스 프로필에 똑같이 적으세요. 경쟁 ${subject}이 쓰지 않는, 사실로 확인되는 내용이어야 합니다 (예: 진료 연수, 의료진 수와 경력, 장비).`
    );
  }

  for (const n of noSearch) {
    if (n.noSearch / n.total < 0.2 || n.named > n.noSearch / 2) continue;
    findings.push(
      `${providerLabel(n.provider)} 답변 ${n.total}개 중 ${n.noSearch}개는 검색 없이 일반 설명만 해서 ${subject} 이름이 거의 나오지 않았습니다. 경쟁에서 밀린 것이 아닙니다.`
    );
    actions.push(`${subject} 이름이 안 나오는 질문은 지역 이름을 붙여 다시 등록하세요 (예: "척추내시경" → "안산 척추내시경"). 그래야 추천 경쟁을 잴 수 있습니다.`);
  }

  if (missSources.length > 0) {
    actions.push(
      `우리가 빠진 답변에서 AI가 읽은 사이트(${missSources.slice(0, 3).map((s) => s.host).join(", ")})에 우리 ${subject} 정보가 정확히 올라 있는지 확인하세요.`
    );
  }
  if (subject === "병원" && actions.length > 0) {
    actions.push(`'전문병원'은 보건복지부가 지정한 병원만 쓸 수 있고, 수술 건수 같은 숫자는 근거가 있는 것만 써야 합니다 (의료법).`);
  }

  return { answers: rows.length, citation, noSearch, missSources, missAnswers: missed.length, intros, findings, actions: [...new Set(actions)] };
}
