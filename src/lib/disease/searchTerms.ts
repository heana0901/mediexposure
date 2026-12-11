import "server-only";
import OpenAI from "openai";
import { topicTokens } from "../keywordTopic";
import { allAreaNames } from "./population";
import { fetchKeywordStats, searchAdConfigured, toAdKeyword, type KeywordStat } from "../naver/searchAd";

/**
 * 심평원 분석의 '질환 검색 수요'.
 *
 * 왜: 질문은 "덕양구 항문가려움"처럼 지역이 붙어 있어 네이버 검색량이 월 10회뿐이고, 월별 그래프도 못 그렸다(2026-12).
 * 환자 수(심평원)와 나란히 볼 것은 '그 질환을 찾는 사람이 얼마나 되나'이므로
 *  1) 질문에서 지역명·일반어를 뺀 질환 검색어("항문가려움")로 검색량을 보고,
 *  2) 네이버 키워드 도구의 연관 검색어 중 같은 질환에 해당하는 것("치질", "항문소양증" …)을 모아 보여 준다.
 * 연관 검색어는 광고 업종 기준이라 엉뚱한 말(다른 질환·병원 이름)이 섞여서, AI로 같은 질환인 것만 남긴다.
 */

/** 질환마다 보여 줄 연관 검색어 수 */
const MAX_RELATED = 15;
/** AI에게 거르라고 넘길 후보 수(검색량 많은 순) */
const MAX_CANDIDATES = 50;
const MODEL = process.env.VARIANT_MODEL || process.env.ANALYSIS_MODEL || "gpt-4o-mini";

/**
 * 병원 주소에 없는 이웃 지역도 지역으로 본다: "일산 이명"(병원은 덕양구)의 "일산".
 * 전국 시·군·구 이름과 줄임말("고양", "일산동구"→"일산"), 역·동·읍·면 이름.
 */
function isPlace(token: string): boolean {
  if (/^[가-힣]{2,}(역|동|읍|면)$/.test(token)) return true;
  return placeNames().has(token);
}

let places: Set<string> | null = null;
function placeNames(): Set<string> {
  if (places) return places;
  places = new Set();
  for (const name of allAreaNames()) {
    for (const part of name.split(" ")) {
      places.add(part);
      const stem = part.replace(/(시|군|구)$/, "");
      if (stem.length >= 2) places.add(stem);
      // "일산동구" → "일산", "마산합포구" → "마산"
      const head = stem.replace(/(동|서|남|북|중|합포|회원)$/, "");
      if (head.length >= 2 && head !== stem) places.add(head);
    }
  }
  return places;
}

/** "덕양구 항문가려움" → "항문가려움", "안산허리디스크" → "허리디스크", "일산 이명" → "이명". 지역·일반어만 있거나 문장형이면 null */
export function diseaseTerm(text: string, region: string | null | undefined): string | null {
  const tokens = topicTokens(text, region).filter((t) => !isPlace(t));
  return tokens.length ? tokens.join(" ") : null;
}

export type RelatedSearch = {
  keyword: string;
  volume: number;
  approx: boolean;
  /** "일산치질"처럼 지역이 붙은 검색어 */
  regional: boolean;
};

export type DiseaseSearchDemand = {
  /** 지역을 뺀 질환 검색어와 검색량(키워드 도구가 모르는 말이면 null) */
  terms: { term: string; volume: number | null; approx: boolean }[];
  related: RelatedSearch[];
};

let openai: OpenAI | null = null;

/** 연관 검색어 후보 중 그 질환(코드)에 해당하는 것만 고른다. 질환마다 한 번에 묻는다 */
async function pickSameDisease(
  groups: { code: string; name: string; terms: string[]; candidates: string[] }[]
): Promise<Map<string, Map<string, boolean>>> {
  openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const body = groups
    .map((g) => `[${g.code}] ${g.name} (질문: ${g.terms.join(", ")})\n${g.candidates.join(", ")}`)
    .join("\n\n");
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      { role: "system", content: "너는 검색어를 질환별로 분류하는 도구다. 반드시 JSON으로만 답하라." },
      {
        role: "user",
        content: `질환(KCD 코드)마다 네이버 연관 검색어 후보가 있다. 후보 중 그 질환을 찾는 검색어만 골라라.
- 그 질환의 이름·다른 이름·증상·검사·치료·수술·약 검색어는 고른다(예: 치핵 → 치질, 치질증상, 치핵수술, 항문가려움).
- 다른 질환, 진료과만 있는 말("항문외과"), 병원·브랜드 이름, 질환과 상관없는 말은 고르지 않는다.
- 지역명(시·구·동·역 이름 등)이 붙은 검색어도 질환에 맞으면 고르고 regional을 true로 한다.
- 후보에 있는 글자 그대로 답한다.

${body}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "related_by_disease",
        strict: true,
        schema: {
          type: "object",
          properties: {
            groups: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  code: { type: "string" },
                  keywords: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { keyword: { type: "string" }, regional: { type: "boolean" } },
                      required: ["keyword", "regional"],
                      additionalProperties: false,
                    },
                  },
                },
                required: ["code", "keywords"],
                additionalProperties: false,
              },
            },
          },
          required: ["groups"],
          additionalProperties: false,
        },
      },
    },
  });
  const parsed = JSON.parse(completion.choices[0]?.message?.content ?? "{}") as {
    groups?: { code: string; keywords: { keyword: string; regional: boolean }[] }[];
  };
  const out = new Map<string, Map<string, boolean>>();
  for (const g of parsed.groups ?? []) {
    out.set(g.code, new Map(g.keywords.map((k) => [k.keyword, k.regional])));
  }
  return out;
}

/**
 * 질환별 검색 수요: 지역 뺀 검색어의 검색량 + 같은 질환 연관 검색어.
 * 키 없음·API 오류면 빈 결과(화면의 나머지는 그대로 보이도록 던지지 않는다).
 */
export async function diseaseSearchDemand(
  items: { code: string; name: string; terms: string[] }[]
): Promise<{ byCode: Map<string, DiseaseSearchDemand>; note: string | null }> {
  const byCode = new Map<string, DiseaseSearchDemand>();
  const usable = items.filter((i) => i.terms.length > 0);
  if (usable.length === 0) return { byCode, note: null };
  if (!searchAdConfigured()) return { byCode, note: "네이버 검색광고 API 키가 없어 연관 검색어를 찾지 못했습니다." };

  try {
    // 질환마다 따로 묻는다: 한꺼번에 물으면 어느 힌트에서 나온 연관어인지 알 수 없다
    const statsByCode = new Map<string, KeywordStat[]>();
    await Promise.all(usable.map(async (i) => statsByCode.set(i.code, await fetchKeywordStats(i.terms))));

    const groups = usable.map((i) => {
      const own = new Set(i.terms.map(toAdKeyword));
      const candidates = (statsByCode.get(i.code) ?? [])
        .filter((s) => !own.has(s.keyword))
        .sort((a, b) => b.total - a.total)
        .slice(0, MAX_CANDIDATES)
        .map((s) => s.keyword);
      return { code: i.code, name: i.name, terms: i.terms, candidates };
    });

    let picked = new Map<string, Map<string, boolean>>();
    let note: string | null = null;
    if (groups.some((g) => g.candidates.length) && process.env.OPENAI_API_KEY) {
      try {
        picked = await pickSameDisease(groups.filter((g) => g.candidates.length));
      } catch (err) {
        console.error("[disease-search] 연관 검색어 분류 실패", err);
        note = "연관 검색어를 질환별로 가려내지 못했습니다.";
      }
    }

    for (const i of usable) {
      const stats = statsByCode.get(i.code) ?? [];
      const statOf = new Map(stats.map((s) => [s.keyword, s]));
      const chosen = picked.get(i.code) ?? new Map<string, boolean>();
      // AI가 후보 밖의 말(질문 자신 "항문가려움" 등)을 돌려줄 때가 있어 후보에 있던 것만 쓴다(2026-12 실제로 섞임)
      const candidates = new Set(groups.find((g) => g.code === i.code)?.candidates ?? []);
      for (const k of [...chosen.keys()]) if (!candidates.has(k)) chosen.delete(k);
      byCode.set(i.code, {
        terms: i.terms.map((term) => {
          const s = statOf.get(toAdKeyword(term));
          return { term, volume: s ? s.total : null, approx: s?.approx ?? false };
        }),
        related: [...chosen.entries()]
          .map(([keyword, regional]) => ({ keyword, regional, stat: statOf.get(keyword) }))
          .filter((r): r is { keyword: string; regional: boolean; stat: KeywordStat } => Boolean(r.stat))
          .sort((a, b) => b.stat.total - a.stat.total)
          .slice(0, MAX_RELATED)
          .map((r) => ({ keyword: r.keyword, volume: r.stat.total, approx: r.stat.approx, regional: r.regional })),
      });
    }
    return { byCode, note };
  } catch (err) {
    console.error("[disease-search] 키워드 도구 실패", err);
    return { byCode, note: `네이버 연관 검색어를 가져오지 못했습니다: ${err instanceof Error ? err.message : String(err)}` };
  }
}
