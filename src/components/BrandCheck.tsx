"use client";

import { useEffect, useState } from "react";
import type { BrandAnswer, BrandCheck as BrandCheckResult, BrandCheckState, BrandQuestionKey, Client } from "@/lib/types";
import { api } from "@/lib/api";
import { PROVIDER_META, SHOWN_PROVIDERS, type Provider } from "@/lib/providers";
import { stripMarkdown } from "@/lib/text";
import { nameKey } from "@/lib/brandText";
import { CardTitle, StatTile } from "./ui";
import { IconAlertTriangle, IconBuilding, IconCheck, IconSearch } from "./icons";
import { LoadingBox } from "./LoadingBox";
import { LocationCheckCard } from "./LocationCheckCard";

/**
 * AI 평판: 병원 이름으로 물었을 때 AI가 뭐라고 답하는지.
 * 2026-12-30 마케터 관점 점검에서 만들었다. 추천 확률 화면은 '이름이 나오는지'만 보여 줘서,
 * 병원을 아는 환자가 이름으로 물었을 때 틀린 정보나 단점을 듣는지는 알 수 없었다(계산은 lib/brandCheck.ts).
 *
 * 이 화면은 AI가 '말한 내용'을 모아 보여 준다. 맞는지 자동으로 가리는 건 위치(네이버 플레이스와 비교)뿐이고,
 * 진료시간·의료진·진료과는 병원에 등록된 정보 옆에 나란히 놓아 사람이 보고 판단하게 한다.
 */
const KNOWS = {
  yes: { label: "알고 답함", className: "bg-emerald-50 text-emerald-700" },
  partial: { label: "일부만 앎", className: "bg-amber-50 text-amber-700" },
  no: { label: "모른다고 답함", className: "bg-red-50 text-red-700" },
} as const;

const VERDICT = {
  ours: { label: "우리 병원을 더 권함", className: "text-emerald-600" },
  rival: { label: "경쟁 병원을 더 권함", className: "text-red-600" },
  // 이게 보통이다. AI는 대개 "이런 경우엔 A, 저런 경우엔 B"로 답한다
  neutral: { label: "한쪽을 고르지 않음", className: "text-gray-600" },
  none: { label: "비교하지 않음", className: "text-gray-400" },
} as const;

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** 띄어쓰기·직함만 다른 이름을 같게 본다: "박진영 대표원장" = "박진영" */
const personKey = (name: string) => name.replace(/\s|대표원장|병원장|원장|전문의|의사|교수|박사|선생님/g, "");

function ProviderBadge({ provider }: { provider: Provider }) {
  const meta = PROVIDER_META[provider];
  return (
    <span className="inline-block rounded-md px-1.5 py-0.5 text-[11px] font-semibold" style={{ color: meta.color, background: meta.bg }}>
      {meta.label}
    </span>
  );
}

/** 같은 AI가 여러 답변에서 말한 값을 겹치지 않게 모은다 */
function distinct(values: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) {
    const text = v?.trim();
    if (!text) continue;
    const key = text.replace(/\s/g, "");
    if (!seen.has(key)) seen.set(key, text);
  }
  return [...seen.values()];
}

/** 결과만 그리는 부분. 화면 밖(리포트·점검)에서도 같은 모양으로 쓸 수 있게 따로 내보낸다 */
export function BrandCheckResultView({ check, client }: { check: BrandCheckResult; client: Client }) {
  const providers = SHOWN_PROVIDERS.filter((p) => check.answers.some((a) => a.provider === p));
  const analyzed = check.answers.filter((a) => a.analysis);
  const questionOf = (a: BrandAnswer) => check.questions.find((q) => q.key === a.questionKey);
  const knownCount = analyzed.filter((a) => a.analysis!.knows === "yes").length;

  // 확인이 필요한 답변: 모른다고 답함 · 다른 병원과 헷갈림 · 의료진에 원장 이름이 없음
  const issues: { key: string; provider: Provider; title: string; detail: string }[] = [];
  // 틀린 답은 아니지만 알아 둘 것: 우리 병원을 맞게 설명하면서 이름이 비슷한 다른 곳을 따로 짚은 답변.
  // 1판 결과는 이것도 confusedWith에 담겨 있어(알고 답함 + confusedWith) 같은 것으로 본다
  // 같은 곳을 "OO정형외과" / "OO정형외과의원"으로 다르게 적은 것은 하나로 센다
  const similar = new Map<string, { name: string; providers: Provider[] }>();
  for (const a of analyzed) {
    const q = questionOf(a)?.text ?? "";
    const names = [...(a.analysis!.similarNames ?? []), ...(a.analysis!.knows === "yes" && a.analysis!.confusedWith ? [a.analysis!.confusedWith] : [])];
    for (const n of names) {
      const seen = similar.get(nameKey(n));
      similar.set(nameKey(n), { name: seen?.name ?? n, providers: [...new Set([...(seen?.providers ?? []), a.provider])] });
    }
    if (a.analysis!.confusedWith && a.analysis!.knows !== "yes") {
      issues.push({ key: `c-${a.provider}-${a.questionKey}`, provider: a.provider, title: `다른 곳(${a.analysis!.confusedWith})과 헷갈렸습니다`, detail: `질문: ${q}` });
    } else if (a.analysis!.knows === "no") {
      issues.push({ key: `n-${a.provider}-${a.questionKey}`, provider: a.provider, title: "병원 정보를 찾지 못했다고 답했습니다", detail: `질문: ${q}` });
    }
  }
  const director = client.director_name?.trim();
  for (const p of providers) {
    const doctors = distinct(analyzed.filter((a) => a.provider === p).flatMap((a) => a.analysis!.doctors));
    if (director && doctors.length > 0 && !doctors.some((d) => personKey(d).includes(personKey(director)))) {
      issues.push({ key: `d-${p}`, provider: p, title: `의료진 답변에 ${director} 원장 이름이 없습니다`, detail: `AI가 말한 이름: ${doctors.join(", ")}` });
    }
  }
  const wrongPlaces = check.locationCheck?.wrong ?? 0;

  const points = (kind: "positives" | "negatives") =>
    analyzed.flatMap((a) => a.analysis![kind].map((text) => ({ text, provider: a.provider, question: questionOf(a)?.label ?? "" })));
  const positives = points("positives");
  const negatives = points("negatives");

  // from: 그 항목을 직접 물은 질문. 그 답에 값이 있으면 그것만 보여 준다. 모든 답변에서 모으면
  // "안산시 단원구 소재" 같은 지나가는 표현까지 섞여 정작 봐야 할 주소·진료과가 묻힌다(첫 실제 측정에서 위치만 5줄)
  const facts: { label: string; registered: string | null; from: BrandQuestionKey[]; pick: (a: BrandAnswer) => (string | null)[] }[] = [
    { label: "위치", registered: client.region, from: ["info"], pick: (a) => [a.analysis!.address] },
    { label: "전화번호", registered: null, from: ["info"], pick: (a) => [a.analysis!.phone] },
    { label: client.client_type === "business" ? "영업시간" : "진료시간", registered: null, from: ["info"], pick: (a) => [a.analysis!.hours] },
    { label: "진료과목", registered: client.department, from: ["intro", "doctors"], pick: (a) => a.analysis!.departments },
    { label: "의료진", registered: director ? `${director} 원장` : null, from: ["doctors"], pick: (a) => a.analysis!.doctors },
  ];
  const factValues = (f: (typeof facts)[number], p: Provider) => {
    const mine = analyzed.filter((a) => a.provider === p);
    const direct = distinct(mine.filter((a) => f.from.includes(a.questionKey)).flatMap(f.pick));
    return direct.length > 0 ? direct : distinct(mine.flatMap(f.pick));
  };
  const compare = analyzed.filter((a) => a.questionKey === "compare");

  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-3 gap-4">
        <StatTile
          label="병원을 알고 답한 답변"
          value={`${knownCount} / ${analyzed.length}`}
          sub={providers
            .map((p) => {
              const mine = analyzed.filter((a) => a.provider === p);
              return `${PROVIDER_META[p].label} ${mine.filter((a) => a.analysis!.knows === "yes").length}/${mine.length}`;
            })
            .join(" · ")}
          help="질문마다 AI가 이 병원을 알고 구체적으로 답했는지 셌습니다. '일부만 앎'과 '모른다고 답함'은 빼고 셉니다"
          // 진료비 질문은 "병원에 문의하세요"라고 답하는 게 보통이라 '일부만 앎'이 섞이는 건 정상이다.
          // 아예 모른다고 하거나 다른 곳과 헷갈린 답변이 있을 때만 빨갛게 한다
          tone={analyzed.some((a) => a.analysis!.knows === "no" || a.analysis!.confusedWith) ? "red" : "normal"}
        />
        <StatTile
          label="확인이 필요한 답변"
          value={issues.length + wrongPlaces}
          sub={issues.length + wrongPlaces === 0 ? "틀리거나 헷갈린 답변이 없습니다" : "틀린 위치 · 다른 병원과 헷갈림 · 모른다고 답함"}
          help="AI가 병원을 모른다고 하거나, 다른 병원을 대신 설명하거나, 위치를 틀리게 말한 답변 수입니다"
          tone={issues.length + wrongPlaces > 0 ? "red" : "normal"}
        />
        <StatTile
          label="단점·주의로 말한 내용"
          value={negatives.length}
          sub={`장점으로 말한 내용 ${positives.length}개`}
          help="AI가 답변에서 이 병원의 단점·불만·주의할 점으로 꼽은 내용 수입니다"
        />
      </div>

      {issues.length > 0 && (
        <div className="card px-5 py-4">
          <CardTitle
            icon={
              <span className="text-red-500">
                <IconAlertTriangle className="w-4 h-4" />
              </span>
            }
            title="확인이 필요한 답변"
          />
          <ul className="divide-y divide-gray-100">
            {issues.map((i) => (
              <li key={i.key} className="py-2 flex items-start gap-2.5 text-[13px]">
                <ProviderBadge provider={i.provider} />
                <div className="min-w-0">
                  <div className="text-gray-800">{i.title}</div>
                  <div className="text-[11px] text-gray-400 mt-0.5">{i.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {similar.size > 0 && (
        <div className="rounded-2xl bg-amber-50 px-5 py-2.5 text-xs text-amber-700 leading-relaxed">
          이름이 비슷한 다른 곳을 AI가 함께 언급했습니다:{" "}
          {[...similar.values()].map((s) => `${s.name} (${s.providers.map((p) => PROVIDER_META[p].label).join("·")})`).join(", ")}
          <span className="text-amber-600/80"> · 우리 병원 설명은 맞지만, 환자가 헷갈릴 수 있는 이름입니다</span>
        </div>
      )}

      <LocationCheckCard check={check.locationCheck} />

      <div className="card px-5 py-4">
        <CardTitle
          icon={<IconBuilding className="w-4 h-4" />}
          title="AI가 말한 병원 정보"
          help="AI 답변에 적힌 내용을 그대로 모았습니다. 위치만 자동으로 맞는지 확인하고, 나머지는 등록된 정보와 견주어 직접 확인해 주세요"
        />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-xs text-gray-400 border-b border-gray-100">
                <th className="py-2 pr-3 font-normal w-20">항목</th>
                {providers.map((p) => (
                  <th key={p} className="py-2 pr-3 font-normal">
                    {PROVIDER_META[p].label}
                  </th>
                ))}
                <th className="py-2 font-normal">등록된 정보</th>
              </tr>
            </thead>
            <tbody>
              {facts.map((f) => (
                <tr key={f.label} className="border-b border-gray-50 last:border-0 align-top">
                  <td className="py-2.5 pr-3 text-gray-500 whitespace-nowrap">{f.label}</td>
                  {providers.map((p) => {
                    const values = factValues(f, p);
                    return (
                      <td key={p} className="py-2.5 pr-3 text-gray-800">
                        {values.length === 0 ? (
                          <span className="text-gray-300">말하지 않음</span>
                        ) : (
                          values.map((v) => (
                            <div key={v} className="leading-relaxed">
                              {v}
                            </div>
                          ))
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2.5 text-gray-500">{f.registered || <span className="text-gray-300">등록 안 됨</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        {(
          [
            { title: "장점으로 말한 내용", items: positives, icon: <IconCheck className="w-4 h-4" />, empty: "장점으로 꼽은 내용이 없습니다" },
            {
              title: "단점·주의로 말한 내용",
              items: negatives,
              icon: (
                <span className="text-amber-500">
                  <IconAlertTriangle className="w-4 h-4" />
                </span>
              ),
              empty: "단점이나 주의할 점으로 꼽은 내용이 없습니다",
            },
          ] as const
        ).map((group) => (
          <div key={group.title} className="card px-5 py-4">
            <CardTitle icon={group.icon} title={group.title} right={`${group.items.length}개`} />
            {group.items.length === 0 ? (
              <div className="text-sm text-gray-400 py-4 text-center">{group.empty}</div>
            ) : (
              <ul className="space-y-2">
                {group.items.map((item, i) => (
                  <li key={`${item.text}-${i}`} className="flex items-start gap-2.5 text-[13px]">
                    <ProviderBadge provider={item.provider} />
                    <span className="min-w-0 text-gray-800">
                      {item.text}
                      <span className="text-[11px] text-gray-400 ml-1.5">{item.question}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>

      {compare.length > 0 && check.rival && (
        <div className="card px-5 py-4">
          <CardTitle title={`${client.name} vs ${check.rival}`} help="최근 측정에서 가장 자주 추천된 경쟁 병원과 견주어 물었습니다" />
          <ul className="space-y-2.5">
            {compare.map((a) => (
              <li key={a.provider} className="flex items-start gap-2.5 text-[13px]">
                <ProviderBadge provider={a.provider} />
                <div className="min-w-0">
                  <b className={VERDICT[a.analysis!.verdict].className}>{VERDICT[a.analysis!.verdict].label}</b>
                  <span className="text-gray-600"> · {a.analysis!.summary}</span>
                  {(a.analysis!.oursWhen?.length ?? 0) > 0 && (
                    <div className="text-xs text-gray-500 mt-1">
                      <span className="text-emerald-600">우리 병원을 권한 경우</span> · {a.analysis!.oursWhen!.join(" / ")}
                    </div>
                  )}
                  {(a.analysis!.rivalWhen?.length ?? 0) > 0 && (
                    <div className="text-xs text-gray-500 mt-0.5">
                      <span className="text-red-500">{check.rival}을 권한 경우</span> · {a.analysis!.rivalWhen!.join(" / ")}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card px-5 py-4">
        <CardTitle icon={<IconSearch className="w-4 h-4" />} title="질문별 답변" right={`질문 ${check.questions.length}개`} />
        <div className="divide-y divide-gray-100">
          {check.questions.map((q) => (
            <div key={q.key} className="py-3">
              <div className="text-[13px] font-semibold text-gray-900">
                {q.label} <span className="font-normal text-gray-400">· “{q.text}”</span>
              </div>
              <div className="mt-2 space-y-2">
                {check.answers
                  .filter((a) => a.questionKey === q.key)
                  .map((a) => (
                    <details key={a.provider} className="rounded-xl bg-gray-50 px-3.5 py-2.5 text-[13px]">
                      <summary className="cursor-pointer flex flex-wrap items-center gap-2">
                        <ProviderBadge provider={a.provider} />
                        {a.analysis && (
                          <span className={`rounded-md px-1.5 py-0.5 text-[11px] ${KNOWS[a.analysis.knows].className}`}>
                            {KNOWS[a.analysis.knows].label}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 text-gray-700">{a.analysis?.summary || "답변 보기"}</span>
                        {!a.searched && <span className="text-[11px] text-gray-400">검색 없이 답함</span>}
                      </summary>
                      <div className="mt-2.5 whitespace-pre-wrap leading-relaxed text-gray-700">{stripMarkdown(a.text)}</div>
                      {a.sources.length > 0 && (
                        <div className="mt-2 text-[11px] text-gray-400 break-all">
                          출처:{" "}
                          {a.sources.slice(0, 6).map((s, i) => (
                            <a key={`${s.url}-${i}`} href={s.url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline mr-2">
                              {s.title || s.url}
                            </a>
                          ))}
                        </div>
                      )}
                    </details>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {check.warnings.length > 0 && (
        <div className="rounded-2xl bg-amber-50 px-5 py-3 text-xs text-amber-700 leading-relaxed">
          {check.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function BrandCheck({ client }: { client: Client }) {
  const [state, setState] = useState<{ clientId: string; data: BrandCheckState } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<{ clientId: string; message: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getBrandCheck(client.id)
      .then((data) => !cancelled && setState({ clientId: client.id, data }))
      .catch((err) => !cancelled && setError({ clientId: client.id, message: err instanceof Error ? err.message : String(err) }));
    return () => {
      cancelled = true;
    };
  }, [client.id]);

  const data = state?.clientId === client.id ? state.data : null;
  const message = error?.clientId === client.id ? error.message : null;

  async function run() {
    const ok = window.confirm(
      `「${client.name}」 이름으로 AI에 질문 5~6개를 묻습니다.\nAI마다 한 번씩 묻고 1~2분 걸립니다. AI 호출 비용이 조금(100원 안팎) 듭니다.\n\n지금 물어볼까요?`
    );
    if (!ok) return;
    setRunning(true);
    setError(null);
    try {
      const next = await api.runBrandCheck(client.id);
      setState({ clientId: client.id, data: next });
    } catch (err) {
      setError({ clientId: client.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setRunning(false);
    }
  }

  if (!data && !message) return <LoadingBox label="AI 평판 확인 결과를 불러오는 중입니다" />;

  return (
    <div className="space-y-4">
      <div className="card px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px] text-gray-600 leading-relaxed">
          환자가 <b className="text-gray-900">「{client.name}」</b> 이름으로 물었을 때 AI가 뭐라고 답하는지 확인합니다.
          <div className="text-[11px] text-gray-400 mt-0.5">
            {data?.latest
              ? `마지막 확인 ${dateLabel(data.latest.createdAt)}${data.latest.costUsd != null ? ` · 비용 $${data.latest.costUsd.toFixed(2)}` : ""}`
              : "아직 확인한 적이 없습니다"}
            {" · "}추천 확률 측정과 따로 묻고, 자동으로 다시 묻지 않습니다
          </div>
        </div>
        <button
          onClick={run}
          disabled={running || data?.ready === false}
          className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:bg-gray-200 disabled:text-gray-400"
        >
          {running ? "AI에 묻는 중… (1~2분)" : data?.latest ? "다시 물어보기" : "지금 물어보기"}
        </button>
      </div>

      {message && <div className="rounded-2xl bg-red-50 px-5 py-3 text-sm text-red-700">{message}</div>}

      {data?.ready === false && (
        <div className="card py-12 text-center text-sm text-gray-500 leading-relaxed">
          아직 사용할 수 없습니다.
          <br />
          <span className="text-xs text-gray-400">결과를 저장할 표가 없습니다. 관리자가 Supabase에서 024_brand_checks.sql을 실행하면 쓸 수 있습니다.</span>
        </div>
      )}

      {running && <LoadingBox label="AI에 묻고 답변을 정리하는 중입니다. 창을 닫지 말고 기다려 주세요" />}

      {!running && data?.ready && !data.latest && (
        <div className="card py-12 text-center text-sm text-gray-400">
          &lsquo;지금 물어보기&rsquo;를 누르면 AI가 이 병원을 어떻게 설명하는지 볼 수 있습니다
        </div>
      )}

      {!running && data?.latest && <BrandCheckResultView check={data.latest} client={client} />}
    </div>
  );
}
