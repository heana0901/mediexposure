import "server-only";
import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encodeKey, HiraError, hiraGet } from "../hira/client";
import type { DiseaseStatRow } from "./summary";

/**
 * 심평원 질병정보서비스로 '질문이 다루는 질환의 실제 환자 수'를 가져온다.
 *
 * 네이버 검색량만으로는 "검색은 적지만 환자는 많은 질환"(예: 디스크내장증, 검색량 10회 미만)을 놓친다.
 * 그래서 질문마다 질병코드를 붙이고, 그 질환의 연도별 환자 수를 저장해 둔다.
 * - 연 단위 통계뿐이다(월별 없음). 지역은 시·도까지만 나온다.
 * - 키: 공공데이터포털 '건강보험심사평가원_질병정보서비스'의 일반 인증키를 HIRA_DISEASE_KEY에.
 *   (병원정보서비스 키와 따로다. 계정에 따라 하나로 될 수도 있어 HIRA_SERVICE_KEY로도 시도한다)
 */
const BASE = "https://apis.data.go.kr/B551182/diseaseInfoService1";
const FIRST_YEAR = 2019;
/** 아직 통계가 없던 해, 최근 2년치(수정될 수 있음)는 이 기간이 지나면 다시 확인한다 */
const RECHECK_EMPTY_DAYS = 30;
const RECHECK_RECENT_DAYS = 90;
/** 동시에 처리할 연도 수. 한 해에 3번 부르므로 실제 동시 호출은 ×3. 심평원 서버가 과부하(99)를 자주 내 더 늘리지 않는다 */
const CONCURRENCY = 3;
const MODEL = process.env.VARIANT_MODEL || process.env.ANALYSIS_MODEL || "gpt-4o-mini";

function diseaseKey(): string | null {
  return encodeKey(process.env.HIRA_DISEASE_KEY) ?? encodeKey(process.env.HIRA_SERVICE_KEY);
}

export function diseaseConfigured(): boolean {
  return diseaseKey() !== null;
}

function url(op: string, params: Record<string, string | number>): string {
  const query = Object.entries({ _type: "json", numOfRows: 100, sickType: 1, medTp: 1, ...params })
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
  return `${BASE}/${op}?ServiceKey=${diseaseKey()}&${query}`;
}

type CodeItem = { sickCd?: string; sickNm?: string };

/** 코드가 실제로 있는지 확인하고 공식 이름을 돌려준다. 없으면 null */
export async function lookupDiseaseCode(code: string): Promise<{ code: string; name: string } | null> {
  const items = await hiraGet<CodeItem>(url("getDissNameCodeList1", { diseaseType: "SICK_CD", searchText: code }), STAT_CALL);
  const hit = items.find((i) => i.sickCd?.toUpperCase() === code.toUpperCase());
  return hit?.sickCd ? { code: hit.sickCd, name: hit.sickNm ?? hit.sickCd } : null;
}

type KeywordForCode = { id: string; text: string; disease_code?: string | null };

let openai: OpenAI | null = null;

async function suggestCodes(keywords: KeywordForCode[]): Promise<Map<string, string>> {
  openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const list = keywords.map((k) => `${k.id}\t${k.text}`).join("\n");
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content:
          "너는 환자가 검색하는 문장을 한국표준질병사인분류(KCD) 3단 코드로 바꾸는 도구다. 반드시 JSON으로만 답하라.",
      },
      {
        role: "user",
        content: `아래 질문마다 그 질문이 다루는 질환의 KCD 3단 코드(영문 1자+숫자 2자, 예: 허리디스크 M51, 디스크내장증 M51, 목디스크 M50, 척추관협착증 M48, 하지정맥류 I83, 치핵 K64, 이명 H93)를 하나 골라라.
- 질환·증상이 하나로 분명할 때만 코드를 준다. 낯선 의학 용어여도 질환 이름이면 가장 가까운 3단 코드를 준다.
- 진료과 이름("안산정형외과"), 시술·수술 이름("척추내시경"), 여러 질환을 묶는 말("척추질환")처럼 한 질병으로 볼 수 없으면 code를 빈 문자열로 둔다.
- 지역명·병원 추천 같은 말은 무시한다.

${list}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "disease_codes",
        strict: true,
        schema: {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: { id: { type: "string" }, code: { type: "string" } },
                required: ["id", "code"],
                additionalProperties: false,
              },
            },
          },
          required: ["items"],
          additionalProperties: false,
        },
      },
    },
  });
  const parsed = JSON.parse(completion.choices[0]?.message?.content ?? "{}") as { items?: { id: string; code: string }[] };
  const result = new Map<string, string>();
  for (const item of parsed.items ?? []) {
    const code = item.code.trim().toUpperCase();
    result.set(item.id, /^[A-Z]\d{2}$/.test(code) ? code : "");
  }
  return result;
}

/**
 * 질병코드가 아직 없는(null) 질문에 코드를 붙여 저장한다. 022 전이면(컬럼 없음) 아무것도 하지 않는다.
 * AI가 고른 코드는 심평원 코드 목록으로 확인한 뒤에만 저장한다. 심평원이 잠시 안 되면 저장하지 않고 다음에 다시 한다.
 */
export async function ensureDiseaseCodes(supabase: SupabaseClient, keywords: KeywordForCode[]): Promise<void> {
  const pending = keywords.filter((k) => k.disease_code === null);
  if (pending.length === 0 || !diseaseConfigured()) return;

  const suggested = await suggestCodes(pending);
  const names = new Map<string, string | null>();
  for (const code of new Set([...suggested.values()].filter(Boolean))) {
    try {
      names.set(code, (await lookupDiseaseCode(code))?.name ?? null);
    } catch (err) {
      if (err instanceof HiraError && err.kind === "key") throw err;
      // 일시 오류: 이 코드를 쓰는 질문은 이번에 저장하지 않는다
    }
  }

  await Promise.all(
    pending.map(async (k) => {
      const code = suggested.get(k.id);
      if (code === undefined) return;
      if (code && !names.has(code)) return;
      const name = code ? names.get(code) : null;
      const patch = { disease_code: code && name ? code : "", disease_name: code && name ? name : null };
      Object.assign(k, patch);
      await supabase.from("keywords").update(patch).eq("id", k.id);
    })
  );
}

type GenderAgeItem = { sex?: string; age?: string; ptntCnt?: number | string };
type AreaItem = { lcName?: string; ptntCnt?: number | string };
type GradeItem = { grade?: string; ptntCnt?: number | string };

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * 심평원 질병정보는 응답이 20초를 넘기도 한다(2026-12-11 실측 24초). 10초에 끊으면 하나도 못 받는다.
 * 그래서 넉넉히 기다리고, 한 해의 세 통계는 동시에 부른다.
 */
const STAT_CALL = { timeoutMs: 35_000, retries: 2 };

async function fetchYear(code: string, year: number, signal?: AbortSignal): Promise<Omit<DiseaseStatRow, "checked_at">> {
  const params = { year, sickCd: code };
  const [genderAge, area, grade] = await Promise.all([
    hiraGet<GenderAgeItem & { sickNm?: string }>(url("getDissByGenderAgeStats1", params), { ...STAT_CALL, signal }),
    hiraGet<AreaItem>(url("getDissByAreaStats1", params), { ...STAT_CALL, signal }),
    hiraGet<GradeItem>(url("getDissByClassesStats1", params), { ...STAT_CALL, signal }),
  ]);
  if (genderAge.length === 0) {
    return { sick_cd: code, year, sick_nm: null, total: null, by_area: null, by_grade: null, by_gender_age: null };
  }
  return {
    sick_cd: code,
    year,
    sick_nm: genderAge[0]?.sickNm ?? null,
    total: genderAge.reduce((s, r) => s + num(r.ptntCnt), 0),
    by_area: Object.fromEntries(area.filter((a) => a.lcName).map((a) => [a.lcName!, num(a.ptntCnt)])),
    by_grade: Object.fromEntries(grade.filter((g) => g.grade).map((g) => [g.grade!, num(g.ptntCnt)])),
    by_gender_age: genderAge.map((r) => ({ sex: r.sex ?? "", age: r.age ?? "", patients: num(r.ptntCnt) })),
  };
}

function kstYear(now = Date.now()): number {
  return new Date(now + 9 * 60 * 60 * 1000).getUTCFullYear();
}

export async function readDiseaseStats(supabase: SupabaseClient, codes: string[]): Promise<DiseaseStatRow[]> {
  if (codes.length === 0) return [];
  const { data, error } = await supabase.from("disease_stats").select("*").in("sick_cd", codes);
  if (error) return []; // 022 전
  return (data ?? []) as DiseaseStatRow[];
}

/**
 * 코드별 2019년~작년 통계를 채운다. 이미 있는 해는 다시 부르지 않는다.
 * deadline이 지나면 하던 것까지만 저장하고 멈춘다(다음에 이어서 한다).
 * 돌려주는 값: 다 채웠는지, 키 문제 등 알릴 말
 */
export async function ensureDiseaseStats(
  supabase: SupabaseClient,
  codes: string[],
  { deadline, now = Date.now() }: { deadline?: number; now?: number } = {}
): Promise<{ complete: boolean; warning: string | null }> {
  if (codes.length === 0 || !diseaseConfigured()) return { complete: true, warning: null };
  const cached = await readDiseaseStats(supabase, codes);
  const lastYear = kstYear(now) - 1;
  const dayMs = 24 * 60 * 60 * 1000;
  const byKey = new Map(cached.map((r) => [`${r.sick_cd}|${r.year}`, r]));

  const todo: { code: string; year: number }[] = [];
  for (const code of codes) {
    for (let year = FIRST_YEAR; year <= lastYear; year++) {
      const row = byKey.get(`${code}|${year}`);
      const age = row ? now - Date.parse(row.checked_at) : Infinity;
      const stale =
        !row ||
        (row.total === null && age > RECHECK_EMPTY_DAYS * dayMs) ||
        (year >= lastYear - 1 && age > RECHECK_RECENT_DAYS * dayMs);
      if (stale) todo.push({ code, year });
    }
  }
  if (todo.length === 0) return { complete: true, warning: null };

  let warning: string | null = null;
  let stopped = false;
  // 응답이 느린 호출이 함수 시간 제한(300초)을 넘기지 않게, 마감이 되면 진행 중인 호출도 끊는다
  const abort = new AbortController();
  const timer = deadline !== undefined ? setTimeout(() => abort.abort(), Math.max(0, deadline - Date.now())) : null;
  const queue = [...todo];
  const worker = async () => {
    while (queue.length && !stopped) {
      if (abort.signal.aborted) {
        stopped = true;
        return;
      }
      const { code, year } = queue.shift()!;
      try {
        const row = await fetchYear(code, year, abort.signal);
        await supabase.from("disease_stats").upsert({ ...row, checked_at: new Date().toISOString() });
      } catch (err) {
        if (err instanceof HiraError && err.kind === "key") {
          warning = "심평원 질병정보서비스 키(HIRA_DISEASE_KEY)를 확인하세요. 이 서비스에 등록되지 않은 키입니다.";
          stopped = true;
          return;
        }
        if (abort.signal.aborted) {
          queue.unshift({ code, year });
          stopped = true;
          return;
        }
        warning = "심평원 서버가 잠시 응답하지 않아 일부 연도를 못 가져왔습니다. 다음에 열 때 이어서 가져옵니다.";
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  } finally {
    if (timer) clearTimeout(timer);
  }
  return {
    complete: queue.length === 0 && warning === null && !stopped,
    warning: warning ?? (stopped ? "통계를 가져오는 중입니다. 잠시 뒤 다시 열면 이어서 가져옵니다." : null),
  };
}
