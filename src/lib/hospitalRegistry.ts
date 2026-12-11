import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { nameKey } from "./nameMatch";
import { encodeKey, hiraGet } from "./hira/client";
import type { RegistryInfo } from "./types";

/**
 * 경쟁 병원이 실제로 있는 병원인지 건강보험심사평가원 병원정보서비스로 확인한다.
 *
 * AI가 지어낸 병원이나 표기가 엉뚱한 이름을 걸러 내고, 공식 상호로 보여주기 위해서다.
 * 공공데이터포털(data.go.kr)에서 '건강보험심사평가원_병원정보서비스' 활용 신청 후 받은
 * 일반 인증키를 HIRA_SERVICE_KEY에 넣으면 켜진다. 키가 없으면 아무것도 하지 않는다.
 * 같은 이름은 30일 동안 다시 묻지 않도록 hospital_registry 표에 저장해 둔다.
 *
 * 2026-12(022)부터 종별·의사 수·전문의 수·개설일도 함께 저장한다. 실제 ChatGPT 앱이 지도 카드에
 * 전문의 수를 띄우므로, "AI가 왜 저 병원을 먼저 추천하나"를 볼 때 비교 근거가 된다.
 */
const ENDPOINT = "https://apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList";
const CACHE_DAYS = 30;
/** 한 번 요청에서 새로 조회하는 최대 병원 수 (화면 응답 속도와 일일 호출 한도 보호) */
const MAX_LOOKUPS = 10;

export type RegistryMatch = RegistryInfo;

type HiraItem = {
  yadmNm?: string;
  addr?: string;
  clCdNm?: string;
  drTotCnt?: number | string;
  /** 의과·치과·한방 전문의 수 */
  mdeptSdrCnt?: number | string;
  detySdrCnt?: number | string;
  cmdcSdrCnt?: number | string;
  estbDd?: number | string;
};

function serviceKey(): string | null {
  return encodeKey(process.env.HIRA_SERVICE_KEY);
}

const count = (v: unknown): number | null => (v === undefined || v === null || v === "" ? null : Number(v) || 0);

function toMatch(item: HiraItem): RegistryMatch {
  const specialists = [item.mdeptSdrCnt, item.detySdrCnt, item.cmdcSdrCnt].map(count);
  return {
    found: true,
    officialName: item.yadmNm ?? null,
    address: item.addr ?? null,
    clinicType: item.clCdNm ?? null,
    doctors: count(item.drTotCnt),
    specialists: specialists.every((n) => n === null) ? null : specialists.reduce<number>((a, b) => a + (b ?? 0), 0),
    openedOn: item.estbDd ? String(item.estbDd) : null,
  };
}

/** "톡스앤필의원 불당점(천안)" → "톡스앤필의원" : 괄호와 지점명을 떼고 검색한다 */
function searchTerm(name: string): string {
  return name
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/\s+\S+점$/, "")
    .trim();
}

/** 이름이 정확히 같은 곳 → 지역이 맞는 곳 → 첫 번째 순으로 고른다 */
function pickBest(items: HiraItem[], name: string, regionTokens: string[]): HiraItem | null {
  const key = nameKey(name);
  const sameName = items.filter((i) => i.yadmNm && nameKey(i.yadmNm) === key);
  const pool = sameName.length ? sameName : items;
  return pool.find((i) => regionTokens.some((t) => i.addr?.includes(t))) ?? pool[0] ?? null;
}

async function lookup(name: string, regionTokens: string[], key: string): Promise<RegistryMatch | null> {
  const term = searchTerm(name);
  if (term.length < 2) return null;
  const url = `${ENDPOINT}?ServiceKey=${key}&pageNo=1&numOfRows=30&_type=json&yadmNm=${encodeURIComponent(term)}`;
  try {
    // 정상 응답(resultCode 00)일 때만 '있음/없음'을 정한다. 일시 오류·키 오류는 판단 보류(저장 안 함).
    const items = await hiraGet<HiraItem>(url, { timeoutMs: 8000, retries: 1 });
    const best = pickBest(items, name, regionTokens);
    return best ? toMatch(best) : { found: false, officialName: null, address: null };
  } catch {
    return null;
  }
}

/**
 * 이름 목록을 확인해 nameKey → 결과로 돌려준다. 키가 없거나 확인하지 못한 이름은 빠진다.
 * region은 동명 병원 중 같은 지역을 고르는 데 쓴다(예: "경기도 고양시 덕양구 …").
 */
export async function verifyHospitals(
  supabase: SupabaseClient,
  names: string[],
  region?: string | null
): Promise<Map<string, RegistryMatch>> {
  const result = new Map<string, RegistryMatch>();
  const key = serviceKey();
  if (!key || names.length === 0) return result;

  const byKey = new Map(names.map((n) => [nameKey(n), n]));
  const keys = [...byKey.keys()].filter(Boolean);
  const since = new Date(Date.now() - CACHE_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data: cached, error } = await supabase
    .from("hospital_registry")
    .select("*")
    .in("name_key", keys)
    .gte("checked_at", since);
  if (error) return result; // 016 전이면 확인 기능을 쓰지 않는다

  for (const row of cached ?? []) {
    // 022 이후인데 의사 수 없이 저장된 예전 결과는 다시 조회해 채운다(022 전이면 doctors 칸 자체가 없다 → undefined)
    if (row.found && row.doctors === null) continue;
    result.set(row.name_key, {
      found: row.found,
      officialName: row.official_name,
      address: row.address,
      clinicType: row.clinic_type ?? null,
      doctors: row.doctors ?? null,
      specialists: row.specialists ?? null,
      openedOn: row.opened_on ?? null,
    });
  }

  const regionTokens = (region ?? "").split(/\s+/).filter((t) => /(시|군|구)$/.test(t));
  const missing = keys.filter((k) => !result.has(k)).slice(0, MAX_LOOKUPS);
  const looked = await Promise.all(
    missing.map(async (k) => [k, await lookup(byKey.get(k)!, regionTokens, key)] as const)
  );

  const toCache = [];
  for (const [k, match] of looked) {
    if (!match) continue;
    result.set(k, match);
    toCache.push({
      name_key: k,
      query_name: byKey.get(k)!,
      found: match.found,
      official_name: match.officialName,
      address: match.address,
      clinic_type: match.clinicType ?? null,
      doctors: match.doctors ?? null,
      specialists: match.specialists ?? null,
      opened_on: match.openedOn ?? null,
      checked_at: new Date().toISOString(),
    });
  }
  if (toCache.length) {
    const { error: saveError } = await supabase.from("hospital_registry").upsert(toCache);
    // 022 전이면 의사 수 칸이 없다 → 예전 칸만 저장
    if (saveError && /clinic_type|doctors|specialists|opened_on/.test(saveError.message)) {
      await supabase.from("hospital_registry").upsert(
        toCache.map((r) => ({
          name_key: r.name_key,
          query_name: r.query_name,
          found: r.found,
          official_name: r.official_name,
          address: r.address,
          checked_at: r.checked_at,
        }))
      );
    }
  }

  return result;
}
