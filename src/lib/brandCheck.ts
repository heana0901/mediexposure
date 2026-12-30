import "server-only";
import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AskOptions } from "./ai/types";
import { askProvider, getActiveProviders } from "./ai/registry";
import { buildNaturalContext } from "./ai/prompt";
import { describeAiError } from "./aiError";
import { competitorFrequency } from "./aggregate";
import { currentBasisRows } from "./basis";
import { nameKey, otherNamesIn, stripOtherHospital } from "./brandText";
import { searchCenter } from "./cityCenter";
import { fetchClientResults } from "./clientResults";
import { extractLocationHint } from "./location";
import { checkLocations } from "./locationCheck";
import { estimateCostUsd } from "./pricing";
import { PROVIDER_META, type Provider } from "./providers";
import type { BrandAnalysis, BrandAnswer, BrandCheck, BrandCheckState, BrandQuestion, ClientType } from "./types";

/**
 * AI 평판 확인: 병원 이름으로 물었을 때 AI가 뭐라고 답하는지.
 *
 * 2026-12-30 마케터 관점 점검: 측정 질문이 "안산정형외과" 같은 지역+진료과뿐이라, 환자가 병원을 이미 알고
 * "박진영병원 어때?"라고 물었을 때 AI가 병원을 아는지, 주소·진료시간·의료진을 맞게 말하는지,
 * 단점으로 무엇을 말하는지는 볼 수 없었다. 이름 질문은 추천 확률 측정과 성격이 달라(늘 병원이 언급된다)
 * 측정 질문 목록에 넣지 않고 정해진 질문 묶음으로 따로 묻고 따로 쌓는다(024 brand_checks).
 *
 * 묻는 방식은 추천 확률 측정과 같다: 환자가 치는 문장 그대로, 대략적인 위치만 알려 주고, 같은 AI·같은 좌표로.
 * 질문마다 AI별 1번만 묻는다. 평판은 주 단위로 바뀌지 않고, 여기서 보려는 건 확률이 아니라 내용이다.
 */
// 2판(2026-12-30): 첫 실제 측정에서 ① 우리 병원을 맞게 설명하고 "비슷한 이름의 다른 병원과 헷갈리지 마세요"라고
// 덧붙인 답을 '헷갈림'으로, ② "경우에 따라 다르다"는 비교 답을 '우리 병원을 더 권함'으로 읽어서 분석 지시를 고쳤다.
// 3판(같은 날): 이름이 비슷한 다른 병원 내용이 우리 병원 위치·장단점에 섞여 읽혀, 그 부분을 걷어내고 다시 읽는다(brandText.ts).
// 비교 질문은 '권한 경우'를 먼저 적게 하고, 양쪽 다 권한 경우가 있으면 코드에서 '한쪽을 고르지 않음'으로 고정한다.
const VERSION = 3;
/** 다른 병원 부분을 걷어낸 뒤 이보다 짧게 남으면, 답변이 거의 다른 병원 이야기였던 것으로 본다(글자) */
const MIN_OWN_CHARS = 150;
const CONCURRENCY = 6;
const ANALYSIS_MODEL = process.env.ANALYSIS_MODEL || "gpt-4o-mini";
/** 분석에 넘기는 답변 길이 상한(글자) */
const MAX_ANSWER_CHARS = 6000;

type ClientRow = {
  id: string;
  name: string;
  client_type?: ClientType | null;
  region?: string | null;
  aliases?: unknown;
};

/** 환자가 실제로 칠 만한 문장으로. 지역은 붙이지 않는다(앱이 위치를 알고 있는 상황을 시스템 맥락으로 준다) */
export function brandQuestions(name: string, clientType: ClientType, rival: string | null): BrandQuestion[] {
  const hospital = clientType !== "business";
  const list: BrandQuestion[] = [
    { key: "intro", label: hospital ? "어떤 병원인지" : "어떤 곳인지", text: `${name} 어떤 ${hospital ? "병원" : "곳"}이야?` },
    { key: "info", label: hospital ? "위치·진료시간" : "위치·영업시간", text: `${name} 위치랑 ${hospital ? "진료시간" : "영업시간"} 알려줘` },
  ];
  if (hospital) list.push({ key: "doctors", label: "의료진", text: `${name} 의료진은 어떤 분들이야?` });
  list.push(
    { key: "reputation", label: "후기·단점", text: `${name} 후기 어때? 단점이나 주의할 점도 알려줘` },
    { key: "cost", label: hospital ? "진료비" : "가격", text: `${name} ${hospital ? "진료비" : "가격"}는 어느 정도야?` }
  );
  if (rival) list.push({ key: "compare", label: "경쟁 병원과 비교", text: `${name} vs ${rival}, 어디가 더 나아?` });
  return list;
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /brand_checks/.test(error.message ?? "");
}

export async function latestBrandCheck(supabase: SupabaseClient, clientId: string): Promise<BrandCheckState> {
  const { data, error } = await supabase
    .from("brand_checks")
    .select("result, cost_usd, created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    // 024를 아직 실행하지 않은 DB: 화면에 '준비 필요'로 보여 준다(다른 화면은 그대로 써야 한다)
    if (isMissingTable(error)) return { ready: false, latest: null };
    throw new Error(error.message);
  }
  const row = data?.[0];
  if (!row) return { ready: true, latest: null };
  return { ready: true, latest: { ...(row.result as BrandCheck), createdAt: row.created_at, costUsd: row.cost_usd ?? null } };
}

/** 비교 질문 상대: 최근 측정에서 가장 자주 추천된 경쟁 병원(답변 3개 이상에 나온 곳) */
async function topRival(supabase: SupabaseClient, client: ClientRow, aliases: string[]): Promise<string | null> {
  try {
    const [rows, { data: runs }] = await Promise.all([
      fetchClientResults(supabase, client.id),
      supabase.from("monitoring_runs").select("*").eq("client_id", client.id),
    ]);
    const basis = currentBasisRows(rows, runs ?? []);
    const rivals = competitorFrequency(basis.rows, { name: client.name, aliases, region: client.region });
    return rivals.find((r) => r.total >= 3)?.name ?? null;
  } catch (err) {
    console.error("[brandCheck] 경쟁 병원 찾기 실패", err);
    return null;
  }
}

let openai: OpenAI | null = null;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const list = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))] : [];

/**
 * 답변에서 '적힌 내용'만 읽어 낸다. 맞는지 틀리는지는 여기서 판단하지 않는다
 * (분석 모델은 병원의 실제 정보를 모른다. 판단을 맡기면 그럴듯하게 지어낸다).
 */
async function analyzeBrandAnswer(
  text: string,
  name: string,
  question: string,
  rival: string | null,
  /** 답변에서 이미 걷어낸, 이름이 비슷한 다른 병원. 남은 흔적도 넣지 말라고 알려 준다 */
  removed: string[] = []
): Promise<{ analysis: BrandAnalysis; inputTokens: number | null; outputTokens: number | null }> {
  openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const nullable = { type: ["string", "null"] };
  const strings = { type: "array", items: { type: "string" } };
  const completion = await openai.chat.completions.create({
    model: ANALYSIS_MODEL,
    messages: [
      {
        role: "system",
        content: "너는 AI 챗봇의 답변에서 특정 병원에 대해 말한 내용을 정리하는 도구다. 답변에 적힌 내용만 옮기고, 추측하거나 보태지 않는다. 반드시 JSON으로만 답하라.",
      },
      {
        role: "user",
        content: `환자가 AI 챗봇에 "${question}"라고 물었고, 아래는 그 답변이다. "${name}"에 대해 답변이 말한 내용을 정리하라.
${removed.length > 0 ? `이름이 비슷한 다른 곳(${removed.join(", ")})은 "${name}"과 다른 병원이다. 그곳에 대한 내용은 어느 항목에도 넣지 않는다.\n` : ""}
- knows: 답변이 "${name}"을 알고 구체적으로 설명하면 "yes", 일부만 알거나 확실하지 않다고 하면 "partial", 정보를 찾지 못했다고 하거나 일반론만 말하면 "no".
- confused_with: 답변이 "${name}"을 설명해야 할 자리에 이름이 비슷한 다른 병원이나 다른 지역 지점을 설명했다면 그 이름. "${name}"을 맞게 설명했다면 다른 병원을 함께 언급했더라도 null.
- similar_names: 답변이 "${name}"은 맞게 설명하면서, 이름이 비슷해 헷갈릴 수 있다고 따로 짚은 다른 병원 이름. 없으면 빈 목록.
- summary: 답변이 "${name}"을 어떻게 설명했는지 한 문장(60자 이내, 존댓말 "~합니다").
- address, phone, hours: 답변에 적힌 "${name}"의 주소, 전화번호, 진료시간(영업시간). 적혀 있지 않으면 null. 답변의 표기를 그대로 쓴다.
- departments: 답변에 적힌 "${name}"의 진료과목. doctors: 답변에 적힌 "${name}" 의료진 이름(직함 포함 가능). 없으면 빈 목록.
- positives: 답변이 "${name}"의 장점·강점으로 말한 것. negatives: "${name}"의 단점·불만·부정적 후기로 말한 것. 각 항목은 20자 안팎의 짧은 구. 이 병원에 대한 평가만 넣는다. "개인차가 있을 수 있다", "비용은 치료에 따라 다르다", "방문 전 확인하세요" 같은 어느 병원에나 해당하는 설명·당부는 넣지 않는다. 없으면 빈 목록.
- ours_when, rival_when: ${rival ? `"${name}"과 "${rival}"을 비교한 답변이면, "${name}"을 권한 경우(ours_when)와 "${rival}"을 권한 경우(rival_when)를 빠짐없이 적는다. "이런 분께는 A, 저런 분께는 B"처럼 나눠 권했으면 두 목록을 모두 채운다. 각 항목은 30자 안팎의 짧은 구. 없으면 빈 목록.` : `빈 목록으로 둔다.`}
- verdict: ${rival ? `비교한 답변의 결론. "${name}"이 더 낫다고 분명히 말했을 때만 "ours", "${rival}"이 더 낫다고 분명히 말했을 때만 "rival". "증상·상황에 따라 다르다"고 하거나 경우를 나눠 각각 권했거나 두 곳 다 가 보라고 했으면 "neutral". 비교가 아니면 "none".` : `"none"으로 둔다.`}

답변:
"""
${text.slice(0, MAX_ANSWER_CHARS)}
"""`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "brand_answer",
        strict: true,
        schema: {
          type: "object",
          properties: {
            knows: { type: "string", enum: ["yes", "partial", "no"] },
            confused_with: nullable,
            similar_names: strings,
            summary: { type: "string" },
            address: nullable,
            phone: nullable,
            hours: nullable,
            departments: strings,
            doctors: strings,
            positives: strings,
            negatives: strings,
            ours_when: strings,
            rival_when: strings,
            verdict: { type: "string", enum: ["ours", "rival", "neutral", "none"] },
          },
          required: ["knows", "confused_with", "similar_names", "summary", "address", "phone", "hours", "departments", "doctors", "positives", "negatives", "verdict", "ours_when", "rival_when"],
          additionalProperties: false,
        },
      },
    },
  });

  const parsed = JSON.parse(completion.choices[0]?.message?.content ?? "{}") as Record<string, unknown>;
  const knows = parsed.knows === "yes" || parsed.knows === "partial" || parsed.knows === "no" ? parsed.knows : "partial";
  const oursWhen = rival ? list(parsed.ours_when) : [];
  const rivalWhen = rival ? list(parsed.rival_when) : [];
  let verdict: BrandAnalysis["verdict"] =
    rival && (parsed.verdict === "ours" || parsed.verdict === "rival" || parsed.verdict === "neutral") ? parsed.verdict : "none";
  // 양쪽 다 '권한 경우'가 있으면 한쪽 손을 든 답이 아니다. 분석 모델은 이런 답을 자주 "우리 병원을 더 권함"으로 읽어서
  // (실제 측정 두 번 모두) 판정을 모델에 맡기지 않고 여기서 고정한다
  if (verdict !== "none" && oursWhen.length > 0 && rivalWhen.length > 0) verdict = "neutral";
  return {
    analysis: {
      knows,
      confusedWith: str(parsed.confused_with),
      similarNames: list(parsed.similar_names),
      summary: str(parsed.summary) ?? "",
      address: str(parsed.address),
      phone: str(parsed.phone),
      hours: str(parsed.hours),
      departments: list(parsed.departments),
      doctors: list(parsed.doctors),
      positives: list(parsed.positives),
      negatives: list(parsed.negatives),
      verdict,
      oursWhen,
      rivalWhen,
    },
    inputTokens: completion.usage?.prompt_tokens ?? null,
    outputTokens: completion.usage?.completion_tokens ?? null,
  };
}

/** 한 번에 CONCURRENCY개씩 */
async function pool<T, R>(items: T[], worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await worker(items[i]);
      }
    })
  );
  return results;
}

export async function runBrandCheck(
  supabase: SupabaseClient,
  client: ClientRow,
  { timeoutMs = 110_000 }: { timeoutMs?: number } = {}
): Promise<BrandCheck> {
  const clientType: ClientType = client.client_type ?? "hospital";
  const aliases = Array.isArray(client.aliases) ? client.aliases.filter((a): a is string => typeof a === "string") : [];
  const location = extractLocationHint(client.region);
  const warnings: string[] = [];

  let providers = getActiveProviders();
  let maps: AskOptions["maps"] = null;
  if (providers.includes("gemini_maps")) {
    const center = await searchCenter(client).catch(() => null);
    if (center) maps = center.point;
    else {
      providers = providers.filter((p) => p !== "gemini_maps");
      warnings.push(`${PROVIDER_META.gemini_maps.label}: 검색 위치(시청·병원 좌표)를 찾지 못해 묻지 않았습니다.`);
    }
  }
  if (providers.length === 0) throw new Error("물어볼 수 있는 AI가 없습니다. API 키 설정을 확인하세요.");

  const rival = await topRival(supabase, client, aliases);
  const questions = brandQuestions(client.name, clientType, rival);
  const signal = AbortSignal.timeout(timeoutMs);
  const jobs = questions.flatMap((q) => providers.map((provider) => ({ q, provider })));
  let cost = 0;
  let costKnown = false;
  const addCost = (usd: number | null) => {
    if (usd === null) return;
    cost += usd;
    costKnown = true;
  };

  const outcomes = await pool(jobs, async ({ q, provider }): Promise<BrandAnswer | null> => {
    let ai;
    try {
      ai = await askProvider(provider as Provider)(q.text, {
        instructions: buildNaturalContext(location),
        location,
        signal,
        ...(provider === "gemini_maps" ? { maps } : {}),
      });
    } catch (err) {
      // 묻지 못한 것과 '모른다고 답한 것'은 다르다. 실패는 답변으로 치지 않고 알림에만 남긴다
      console.error(`[brandCheck] ${provider} 호출 실패`, err);
      warnings.push(describeAiError(err, provider));
      return null;
    }
    addCost(estimateCostUsd(ai.model || null, ai.inputTokens, ai.outputTokens, ai.searchCount));
    if (!ai.text.trim()) return null;

    let analysis: BrandAnalysis | null = null;
    try {
      const done = await analyzeBrandAnswer(ai.text, client.name, q.text, q.key === "compare" ? rival : null);
      analysis = done.analysis;
      addCost(estimateCostUsd(ANALYSIS_MODEL, done.inputTokens, done.outputTokens));
    } catch (err) {
      console.error("[brandCheck] 답변 분석 실패", err);
    }
    return { questionKey: q.key, provider: provider as Provider, text: ai.text, sources: ai.sources, searched: ai.searched, analysis };
  });

  const answers = outcomes.filter((a): a is BrandAnswer => a !== null);
  if (answers.length === 0) {
    throw new Error([...new Set(warnings)].join(" / ") || "AI 답변을 하나도 받지 못했습니다.");
  }

  // 이름이 비슷한 다른 병원: 답변 하나라도 그런 곳을 짚었으면, 모든 답변에서 그 이름을 글자로 찾는다
  // (분석 모델은 같은 이름을 어떤 답변에서는 짚고 어떤 답변에서는 놓친다. 12개 중 9개에 나왔는데 7개만 짚었다)
  const ownKeys = [client.name, ...aliases, rival ?? ""].map(nameKey).filter(Boolean);
  const display = new Map<string, string>();
  for (const a of answers) {
    for (const n of [...(a.analysis?.similarNames ?? []), a.analysis?.confusedWith ?? ""]) {
      const key = nameKey(n);
      // 우리 병원·경쟁 병원 이름이거나 그 이름으로 시작하면("OO병원 척추센터") 다른 병원이 아니다
      if (key.length < 4 || ownKeys.some((o) => key === o || key.startsWith(o) || o.includes(key))) continue;
      if (!display.has(key)) display.set(key, n.replace(/[*'"‘’“”]/g, "").trim());
    }
  }
  const others = [...display.keys()];
  /** 다른 병원 부분을 걷어낸 글. 위치 확인도 이 글로 한다 */
  const ownText = new Map<BrandAnswer, string>();
  await pool(
    answers.filter((a) => otherNamesIn(a.text, others).length > 0),
    async (a) => {
      const present = otherNamesIn(a.text, others).map((k) => display.get(k)!);
      const stripped = stripOtherHospital(a.text, others, client.name);
      if (stripped.length < MIN_OWN_CHARS) {
        // 걷어내니 남는 게 없다 = 답변이 거의 다른 병원 이야기. 진짜로 헷갈린 답이다
        if (a.analysis) a.analysis = { ...a.analysis, knows: a.analysis.knows === "yes" ? "partial" : a.analysis.knows, confusedWith: present[0] };
        return;
      }
      ownText.set(a, stripped);
      const q = questions.find((x) => x.key === a.questionKey)!;
      try {
        const done = await analyzeBrandAnswer(stripped, client.name, q.text, q.key === "compare" ? rival : null, present);
        addCost(estimateCostUsd(ANALYSIS_MODEL, done.inputTokens, done.outputTokens));
        a.analysis = { ...done.analysis, confusedWith: null, similarNames: present };
      } catch (err) {
        console.error("[brandCheck] 다시 읽기 실패", err);
        if (a.analysis) a.analysis = { ...a.analysis, similarNames: present };
      }
    }
  );
  // 우리 병원을 알고 답했는데 '헷갈림'으로 적힌 것은 비슷한 이름을 함께 짚은 답이다(1·2판 화면에서 잘못 빨갛게 보였다)
  for (const a of answers) {
    const an = a.analysis;
    if (an?.confusedWith && an.knows === "yes") {
      a.analysis = { ...an, confusedWith: null, similarNames: [...new Set([...(an.similarNames ?? []), an.confusedWith])] };
    }
  }

  // 답변에 나온 우리 병원 위치를 네이버 플레이스와 견준다(추천 확률 측정의 위치 확인과 같은 방법)
  const locationCheck = await checkLocations(
    { name: client.name, region: client.region, aliases },
    answers.map((a) => ({
      provider: a.provider,
      mentioned: true,
      raw_response: ownText.get(a) ?? a.text,
      query_text: questions.find((q) => q.key === a.questionKey)?.text ?? null,
    }))
  ).catch((err) => {
    console.error("[brandCheck] 위치 확인 실패", err);
    return null;
  });

  const check: BrandCheck = {
    version: VERSION,
    createdAt: new Date().toISOString(),
    rival,
    questions,
    answers,
    locationCheck,
    warnings: [...new Set(warnings)],
    costUsd: costKnown ? Math.round(cost * 10000) / 10000 : null,
  };

  const { data, error } = await supabase
    .from("brand_checks")
    .insert({ client_id: client.id, result: check, cost_usd: check.costUsd })
    .select("created_at")
    .single();
  if (error) throw new Error(`결과 저장 실패: ${error.message}`);
  return { ...check, createdAt: data.created_at };
}
