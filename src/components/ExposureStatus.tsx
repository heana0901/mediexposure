"use client";

import { useMemo, useState } from "react";
import type { ClientType, ExposureTally, MonitoringRun, NaverResult, ResultWithKeyword } from "@/lib/types";
import { keywordTextOf } from "@/lib/types";
import { countsInOverall, PROVIDER_META, providersIn, type Provider } from "@/lib/providers";
import { clientNameVariants } from "@/lib/nameMatch";
import { rangeText } from "@/lib/stats";
import { parseAnswer } from "@/lib/text";
import { IconEye, IconLink } from "./icons";
import { LoadingBox } from "./LoadingBox";

type Props = {
  clientName: string;
  clientAliases?: string[];
  naverResults?: NaverResult[];
  clientType: ClientType;
  results: ResultWithKeyword[];
  /** 실행 목록이나 결과를 불러오는 중이면 '결과 없음' 대신 불러오는 중으로 보여 준다 */
  loading?: boolean;
  runs: MonitoringRun[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  /** 질문별 최근 8주 추천 횟수(키: keyword id). 한 번 측정은 질문당 몇 번뿐이라 들쭉날쭉해서 같이 보여 준다 */
  basisTallies?: Record<string, ExposureTally>;
  basisWeeks?: number;
};

function groupByKeyword(results: ResultWithKeyword[]) {
  const map = new Map<string, ResultWithKeyword[]>();
  for (const r of results) {
    // 질문이 지워진 결과는 keyword_id가 비므로 문구를 키로 삼는다
    const key = r.keyword_id ?? `text:${keywordTextOf(r)}`;
    const list = map.get(key) ?? [];
    list.push(r);
    map.set(key, list);
  }
  return Array.from(map.entries());
}

/** 한 AI에 같은 질문을 여러 번 물은 답변들을 회차 순으로 */
function samplesOf(results: ResultWithKeyword[], provider: Provider) {
  return results
    .filter((r) => r.provider === provider)
    .sort((a, b) => (a.sample_index ?? 0) - (b.sample_index ?? 0));
}

function averageRank(samples: ResultWithKeyword[]): number | null {
  const ranks = samples.filter((r) => r.mentioned && r.rank).map((r) => r.rank as number);
  if (ranks.length === 0) return null;
  return Math.round((ranks.reduce((a, b) => a + b, 0) / ranks.length) * 10) / 10;
}

/** AI 답변: 마크다운 기호는 지우고, 출처·주소는 새 탭으로 열리는 링크로, 우리 병원 이름은 노란색으로 */
function AnswerText({ raw, names }: { raw: string; names: string[] }) {
  return (
    <>
      {parseAnswer(raw).map((segment, i) =>
        segment.type === "link" ? (
          <a
            key={i}
            href={segment.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline decoration-blue-200 underline-offset-2 hover:decoration-blue-600"
            title={segment.url}
          >
            {segment.text}
          </a>
        ) : (
          <span key={i}>{highlight(segment.value, names)}</span>
        )
      )}
    </>
  );
}

/** 우리 병원 이름(별칭·띄어쓰기 차이 포함)을 노란색으로 표시한다 */
function highlight(text: string, names: string[]) {
  const patterns = names
    .filter(Boolean)
    .map((n) => [...n].map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"));
  if (patterns.length === 0) return text;
  const re = new RegExp(`(${patterns.join("|")})`, "gi");
  return text.split(re).map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="bg-yellow-200 rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function ProviderTile({
  provider,
  samples,
  active,
  onClick,
}: {
  provider: Provider;
  samples: ResultWithKeyword[];
  active: boolean;
  onClick: () => void;
}) {
  const meta = PROVIDER_META[provider];
  const hits = samples.filter((r) => r.mentioned).length;
  const rate = Math.round((hits / samples.length) * 100);
  const avgRank = averageRank(samples);
  const skippedSearch = samples.filter((r) => r.searched === false).length;

  return (
    <button
      onClick={onClick}
      className={`flex flex-col justify-start text-left rounded-xl p-3 transition ${
        active ? "bg-white ring-2 ring-blue-500" : "bg-gray-50 hover:bg-gray-100"
      }`}
    >
      <div className="flex items-center gap-1.5 text-[13px] font-medium text-gray-600">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: meta.color }} />
        {meta.label}
      </div>
      <div className={`text-2xl font-bold tabular-nums mt-1 ${hits > 0 ? "text-gray-900" : "text-gray-300"}`}>{rate}%</div>
      <div className="text-xs mt-1">
        {hits > 0 ? (
          <span className="text-blue-600">
            {samples.length}회 중 {hits}회 노출{avgRank ? ` · 평균 ${avgRank}위` : ""}
          </span>
        ) : (
          <span className="text-red-400">{samples.length}회 모두 미노출</span>
        )}
      </div>
      {skippedSearch > 0 && (
        <div
          className="text-[11px] text-amber-600 mt-1"
          title="AI가 인터넷 검색을 하지 않고 알고 있던 내용만으로 답한 횟수입니다. 이런 답에는 최근 정보가 잘 안 들어갑니다"
        >
          검색 없이 답함 {skippedSearch}회
        </div>
      )}
    </button>
  );
}

function rankLabel(rank: number | null, total: number) {
  if (total < 0) return "조회 안 됨";
  if (total === 0) return "결과 없음";
  return rank ? `${rank}위` : `상위 ${total}개 중 없음`;
}

/** 같은 질문(대표 검색어)으로 본 네이버 노출 한 줄 요약 */
function NaverLine({ naver }: { naver: NaverResult }) {
  const [open, setOpen] = useState(false);
  const blog =
    naver.blog_total < 0
      ? "조회 안 됨"
      : naver.blog_total === 0
      ? "결과 없음"
      : naver.blog_rank
        ? `우리 블로그 ${naver.blog_rank}위`
        : `상위 ${naver.blog_total}개 중 우리 블로그 없음`;
  return (
    <div className="mx-5 mb-1 px-3 py-2 rounded-xl bg-emerald-50/60 text-xs text-gray-600">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium text-emerald-700">네이버 「{naver.search_keyword}」</span>
        <span>플레이스 {rankLabel(naver.local_rank, naver.local_total)}</span>
        <span>
          블로그 {blog}
          {naver.blog_mention_count > 0 && ` · 병원 이름 언급 ${naver.blog_mention_count}건`}
        </span>
        <span>웹문서 {rankLabel(naver.web_rank, naver.web_total)}</span>
        <button className="text-emerald-700 hover:underline ml-auto" onClick={() => setOpen((v) => !v)}>
          {open ? "접기" : "상위 결과 보기"}
        </button>
      </div>
      {open && (
        <div className="grid sm:grid-cols-2 gap-3 mt-2">
          <div>
            <div className="text-[11px] text-gray-400 mb-1">플레이스 상위</div>
            <ol className="space-y-0.5">
              {naver.top_local.map((l, i) => (
                <li key={i} className={l.ours ? "text-blue-700 font-semibold" : ""}>
                  {i + 1}. {l.title} <span className="text-gray-400">{l.address}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <div className="text-[11px] text-gray-400 mb-1">블로그 상위</div>
            <ol className="space-y-0.5">
              {naver.top_blogs.map((b, i) => (
                <li key={i} className="truncate">
                  {i + 1}.{" "}
                  <a
                    href={b.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={b.own ? "text-blue-700 font-semibold" : b.mentions ? "text-emerald-700" : "hover:underline"}
                  >
                    {b.title}
                  </a>{" "}
                  <span className="text-gray-400">{b.blogger}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}

function KeywordCard({
  nameVariants,
  clientType,
  keywordText,
  results,
  naver,
  basisTally,
  basisWeeks,
}: {
  nameVariants: string[];
  clientType: ClientType;
  keywordText: string;
  results: ResultWithKeyword[];
  naver?: NaverResult;
  basisTally?: ExposureTally;
  basisWeeks?: number;
}) {
  const competitorLabel = clientType === "hospital" ? "경쟁 병원" : "경쟁 업체";
  const providers = providersIn(results);
  // 질문별 'AI 추천 확률'은 화면에 보이는 AI만 센다(숨긴 ChatGPT API 측정은 빠진다, providers.ts)
  const overallResults = results.filter((r) => countsInOverall(r.provider));
  const overallTotal = overallResults.length || results.length;
  const mentionedCount = (overallResults.length ? overallResults : results).filter((r) => r.mentioned).length;
  const overallRate = Math.round((mentionedCount / overallTotal) * 100);

  const [activeProvider, setActiveProvider] = useState<Provider>(
    providers.find((p) => results.some((r) => r.provider === p && r.mentioned)) ?? providers[0]
  );
  const [activeSample, setActiveSample] = useState(0);
  // AI 답변 원문은 길어서 평소엔 접어 둔다(2026-12 디자인 정리). AI 칸을 누르거나 '답변 보기'로 편다.
  const [showAnswer, setShowAnswer] = useState(false);

  const samples = samplesOf(results, activeProvider);
  const active = samples[Math.min(activeSample, samples.length - 1)] ?? results[0];

  function selectProvider(provider: Provider) {
    setActiveProvider(provider);
    setShowAnswer(true);
    // 노출된 회차가 있으면 그 답변부터 보여준다
    const index = samplesOf(results, provider).findIndex((r) => r.mentioned);
    setActiveSample(index === -1 ? 0 : index);
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-[15px] text-gray-900">{keywordText}</span>
        <span className="text-xs text-gray-500 flex flex-wrap items-center gap-2">
          {/* 경쟁분석·콘텐츠 처방·리포트는 최근 8주를 합친 숫자를 쓴다. 이 카드는 고른 측정 1회라 둘을 나눠 적는다 */}
          {basisTally && basisTally.total > 0 && (
            <span
              className="rounded-full bg-blue-50 text-blue-700 px-2.5 py-1"
              title={`경쟁분석·콘텐츠 처방·리포트와 같은 기준입니다 (${basisTally.count}/${basisTally.total}회)`}
            >
              최근 {basisWeeks ?? 8}주 <b>{Math.round((basisTally.count / basisTally.total) * 100)}%</b>
            </span>
          )}
          <span
            className="rounded-full bg-gray-100 text-gray-600 px-2.5 py-1"
            title={`${mentionedCount}/${overallTotal}회 · ${rangeText(mentionedCount, overallTotal) ?? ""}`}
          >
            이번 측정 <b className="text-gray-800">{overallRate}%</b>
          </span>
        </span>
      </div>

      {naver && <NaverLine naver={naver} />}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 px-5 py-3">
        {providers.map((provider) => (
          <ProviderTile
            key={provider}
            provider={provider}
            samples={samplesOf(results, provider)}
            active={active.provider === provider}
            onClick={() => selectProvider(provider)}
          />
        ))}
      </div>

      <div className="px-5 pb-4">
        <button
          className="w-full text-xs font-medium text-gray-500 hover:text-gray-800 bg-gray-50 hover:bg-gray-100 rounded-xl py-2 transition-colors"
          onClick={() => setShowAnswer((v) => !v)}
        >
          {showAnswer ? "답변 접기" : `${PROVIDER_META[active.provider].label} 답변 보기`}
        </button>
      </div>

      {showAnswer && (
      <div className="px-5 pb-5">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <span className="text-xs text-gray-500">{PROVIDER_META[active.provider].label} 응답</span>
          {samples.length > 1 &&
            samples.map((r, i) => (
              <button
                key={r.id}
                onClick={() => setActiveSample(i)}
                className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${
                  r.id === active.id
                    ? "border-blue-400 bg-blue-50 text-blue-700"
                    : "border-gray-200 text-gray-500 hover:border-gray-300"
                }`}
              >
                {i + 1}회차 · {r.mentioned ? (r.rank ? `${r.rank}위` : "노출") : "미노출"}
              </button>
            ))}
        </div>
        {active.query_text && active.query_text !== active.keyword_text && (
          <div className="text-xs text-gray-500 mb-2">
            이 회차에 보낸 질문: <span className="text-gray-700">{active.query_text}</span>
          </div>
        )}
        {active.mentioned && active.evidence && (
          <div className="text-xs text-blue-700 bg-blue-50 rounded-lg px-3 py-2 mb-2">
            판정 근거: {active.evidence}
          </div>
        )}
        <div className="rounded-xl p-4 max-h-72 overflow-y-auto text-sm leading-relaxed whitespace-pre-wrap bg-gray-50">
          {active.raw_response ? <AnswerText raw={active.raw_response} names={nameVariants} /> : "응답 없음"}
        </div>
        {active.competitors.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            <span className="text-xs text-gray-500 mr-1">{competitorLabel}:</span>
            {active.competitors.map((c) => (
              <span key={c} className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-1">
                {c}
              </span>
            ))}
          </div>
        )}

        {(active.search_queries ?? []).length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            <span className="text-xs text-gray-500 mr-1">검색어:</span>
            {(active.search_queries ?? []).map((q) => (
              <span key={q} className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-1">
                {q}
              </span>
            ))}
          </div>
        )}

        {active.sources.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            <span className="text-xs text-gray-500 mr-1">출처:</span>
            {active.sources.map((s) => (
              <a
                key={s.url}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs bg-blue-50 text-blue-600 rounded-full px-2 py-1 hover:bg-blue-100 truncate max-w-[220px]"
                title={s.url}
              >
                <IconLink className="w-3 h-3 shrink-0" />
                {s.title}
              </a>
            ))}
          </div>
        )}
      </div>
      )}
    </div>
  );
}

export function ExposureStatus({
  clientName,
  clientAliases = [],
  naverResults = [],
  clientType,
  results,
  loading = false,
  runs,
  selectedRunId,
  onSelectRun,
  basisTallies,
  basisWeeks,
}: Props) {
  const groups = useMemo(() => groupByKeyword(results), [results]);
  const nameVariants = useMemo(() => clientNameVariants(clientName, clientAliases), [clientName, clientAliases]);

  if (loading) return <LoadingBox label="모니터링 결과를 불러오는 중입니다" />;

  return (
    <div className="space-y-4">
      {runs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <span className="text-[15px] font-bold text-gray-900">측정 회차별 자세히 보기</span>
        <select
          className="border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white"
          value={selectedRunId ?? ""}
          onChange={(e) => onSelectRun(e.target.value)}
        >
          {runs.map((run, i) => (
            <option key={run.id} value={run.id}>
              {new Date(run.created_at).toLocaleString("ko-KR")}{" "}
              {run.spread_visits && !run.completed_at
                ? `(측정 중 · 며칠에 걸쳐 ${run.spread_visits}번 나눠 묻는 중)`
                : i === 0
                  ? "(최신)"
                  : ""}
            </option>
          ))}
        </select>
        </div>
      )}

      {groups.length === 0 ? (
        <div className="card flex flex-col items-center justify-center py-20 text-gray-400">
          <div className="w-12 h-12 rounded-xl bg-gray-100 text-gray-400 flex items-center justify-center mb-3">
            <IconEye className="w-6 h-6" />
          </div>
          <div className="font-medium text-gray-600">모니터링 결과가 없습니다</div>
          <div className="text-sm">질문을 등록하고 모니터링을 실행해보세요</div>
        </div>
      ) : (
        groups.map(([keywordId, group]) => (
          <KeywordCard
            key={keywordId}
            nameVariants={nameVariants}
            clientType={clientType}
            keywordText={keywordTextOf(group[0])}
            results={group}
            naver={naverResults.find((n) => n.keyword_id && n.keyword_id === group[0].keyword_id)}
            basisTally={group[0].keyword_id ? basisTallies?.[group[0].keyword_id] : undefined}
            basisWeeks={basisWeeks}
          />
        ))
      )}
    </div>
  );
}
