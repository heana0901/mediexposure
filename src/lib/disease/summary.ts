import type { DiseaseTrendItem, DiseaseTrendSummary } from "../types";
import { localAreas, POPULATION_BASIS } from "./population";

/** disease_stats 표의 한 줄 */
export type DiseaseStatRow = {
  sick_cd: string;
  year: number;
  sick_nm: string | null;
  total: number | null;
  by_area: Record<string, number> | null;
  by_grade: Record<string, number> | null;
  by_gender_age: { sex: string; age: string; patients: number }[] | null;
  checked_at: string;
};

/** 늘어나는 질환으로 볼 변화율(%) */
const GROWING_PCT = 5;
/** 이보다 낮으면 'AI 추천이 적다'로 본다 */
const LOW_RATE = 50;

const SIDO: [RegExp, string][] = [
  [/^서울/, "서울"],
  [/^부산/, "부산"],
  [/^대구/, "대구"],
  [/^인천/, "인천"],
  [/^광주/, "광주"],
  [/^대전/, "대전"],
  [/^울산/, "울산"],
  [/^세종/, "세종"],
  [/^경기/, "경기"],
  [/^강원/, "강원"],
  [/^(충청북|충북)/, "충북"],
  [/^(충청남|충남)/, "충남"],
  [/^(전라북|전북)/, "전북"],
  [/^(전라남|전남)/, "전남"],
  [/^(경상북|경북)/, "경북"],
  [/^(경상남|경남)/, "경남"],
  [/^제주/, "제주"],
];

/**
 * 시·도를 빼고 시 이름부터 적은 주소("고양시 덕양구 …")용. 서울항외과가 이렇게 적혀 있어 지역 통계가 비고
 * 전국 값만 보였다(2026-12). 이름이 겹치는 곳(광주시 ↔ 광주광역시, 고성군 등)은 넣지 않는다.
 */
const CITY_SIDO: Record<string, string> = Object.fromEntries(
  (
    [
      ["경기", "수원 성남 고양 용인 부천 안산 안양 남양주 화성 평택 의정부 시흥 파주 김포 광명 군포 하남 오산 이천 안성 구리 의왕 포천 양주 동두천 과천 여주 양평 가평 연천"],
      ["강원", "춘천 원주 강릉 동해 속초 삼척 태백"],
      ["충북", "청주 충주 제천"],
      ["충남", "천안 아산 공주 보령 서산 논산 당진 계룡"],
      ["전북", "전주 군산 익산 정읍 남원 김제"],
      ["전남", "목포 여수 순천 나주 광양"],
      ["경북", "포항 경주 김천 안동 구미 영주 영천 상주 문경 경산"],
      ["경남", "창원 진주 통영 사천 김해 밀양 거제 양산"],
    ] as const
  ).flatMap(([sido, cities]) => cities.split(" ").map((c) => [c, sido]))
);

/** "경기도 안산시 …" → "경기", "고양시 덕양구 …" → "경기" (심평원 지역 이름의 앞부분) */
export function sidoShort(region: string | null | undefined): string | null {
  const first = region?.trim().split(/\s+/)[0] ?? "";
  const byName = SIDO.find(([re]) => re.test(first))?.[1];
  if (byName) return byName;
  return CITY_SIDO[first.replace(/(시|군)$/, "")] ?? null;
}

/** 심평원 지역 이름은 해마다 조금 다를 수 있다(2025년엔 '전남광주'). 앞부분이 같은 칸을 쓴다 */
function areaValue(byArea: Record<string, number> | null, sido: string | null): number | null {
  if (!byArea || !sido) return null;
  if (byArea[sido] !== undefined) return byArea[sido];
  const key = Object.keys(byArea).find((k) => k.startsWith(sido));
  return key ? byArea[key] : null;
}

/** 병원정보서비스의 종별 이름 → 질병통계의 종별 칸 */
export function gradeOf(clinicType: string | null | undefined): string | null {
  if (!clinicType) return null;
  if (clinicType.includes("상급종합")) return "상급종합병원";
  if (clinicType.includes("종합병원")) return "종합병원";
  if (/병원$/.test(clinicType)) return "병원급";
  if (/의원$/.test(clinicType)) return "의원급";
  return null;
}

function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

type KeywordInput = {
  id: string;
  text: string;
  disease_code?: string | null;
  disease_name?: string | null;
};

type DemandItem = { keywordId: string; volume: number | null; hits: number; total: number };

export function buildDiseaseTrend({
  keywords,
  stats,
  demandItems,
  region,
  clinicType,
  configured,
  warning,
}: {
  keywords: KeywordInput[];
  stats: DiseaseStatRow[];
  demandItems: DemandItem[];
  region: string | null | undefined;
  clinicType: string | null | undefined;
  configured: boolean;
  warning: string | null;
}): DiseaseTrendSummary {
  const sido = sidoShort(region);
  const ownGrade = gradeOf(clinicType);
  const demandById = new Map(demandItems.map((d) => [d.keywordId, d]));

  const byCode = new Map<string, KeywordInput[]>();
  for (const k of keywords) {
    if (!k.disease_code) continue;
    const list = byCode.get(k.disease_code) ?? [];
    list.push(k);
    byCode.set(k.disease_code, list);
  }

  const items: DiseaseTrendItem[] = [];
  for (const [code, kws] of byCode) {
    const rows = stats
      .filter((s) => s.sick_cd === code && s.total !== null)
      .sort((a, b) => a.year - b.year);
    const years = rows.map((r) => ({ year: r.year, national: r.total, region: areaValue(r.by_area, sido) }));
    const latest = rows.at(-1) ?? null;
    const first = rows[0] ?? null;

    const series = (r: (typeof years)[number]) => (sido ? r.region : r.national);
    const firstValue = years[0] ? series(years[0]) : null;
    const lastValue = years.at(-1) ? series(years.at(-1)!) : null;
    const change =
      first && latest && first.year !== latest.year && firstValue && lastValue !== null
        ? { from: first.year, to: latest.year, pct: Math.round(((lastValue - firstValue) / firstValue) * 100) }
        : null;

    const gradeTotal = latest?.by_grade ? Object.values(latest.by_grade).reduce((a, b) => a + b, 0) : 0;
    const gradeShares = latest?.by_grade
      ? Object.fromEntries(Object.entries(latest.by_grade).map(([g, n]) => [g, pct(n, gradeTotal) ?? 0]))
      : null;

    let femalePct: number | null = null;
    let topAge: string | null = null;
    if (latest?.by_gender_age?.length) {
      const all = latest.by_gender_age.reduce((s, r) => s + r.patients, 0);
      femalePct = pct(
        latest.by_gender_age.filter((r) => r.sex.startsWith("여")).reduce((s, r) => s + r.patients, 0),
        all
      );
      const ages = new Map<string, number>();
      for (const r of latest.by_gender_age) ages.set(r.age, (ages.get(r.age) ?? 0) + r.patients);
      topAge = [...ages.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]?.replace(/_/g, "~") ?? null;
    }

    let hits = 0;
    let total = 0;
    let volume: number | null = null;
    for (const k of kws) {
      const d = demandById.get(k.id);
      if (!d) continue;
      hits += d.hits;
      total += d.total;
      if (d.volume !== null) volume = (volume ?? 0) + d.volume;
    }
    const rate = total > 0 ? Math.round((hits / total) * 100) : null;

    items.push({
      code,
      name: kws[0].disease_name ?? latest?.sick_nm ?? code,
      keywords: kws.map((k) => ({ id: k.id, text: k.text })),
      years,
      latestYear: latest?.year ?? null,
      nationalLatest: latest?.total ?? null,
      regionLatest: latest ? areaValue(latest.by_area, sido) : null,
      change,
      gradeShares,
      femalePct,
      topAge,
      volume,
      hits,
      total,
      rate,
      growingButLow: change !== null && change.pct >= GROWING_PCT && rate !== null && rate < LOW_RATE,
    });
  }

  // 지역 환자 수가 많은 질환부터
  items.sort((a, b) => (b.regionLatest ?? b.nationalLatest ?? -1) - (a.regionLatest ?? a.nationalLatest ?? -1));

  return {
    configured,
    warning,
    region: sido,
    ownGrade,
    items,
    localAreas: localAreas(region, sido),
    populationBasis: POPULATION_BASIS,
    nonDisease: keywords.filter((k) => k.disease_code === "").map((k) => ({ id: k.id, text: k.text })),
    pending: keywords
      .filter((k) => k.disease_code === null)
      .map((k) => ({ id: k.id, text: k.text })),
  };
}
