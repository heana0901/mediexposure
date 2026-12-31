import OpenAI from "openai";
import type { LocationHint } from "../location";
import type { AiCallResult, AskOptions, Source } from "./types";

/**
 * Perplexity Agent API (구 Sonar Chat Completions의 후속).
 * OpenAI Responses API와 호환되는 /v1/responses 엔드포인트를 제공하므로 openai SDK를 그대로 쓴다.
 * 응답에는 OpenAI 타입에 없는 항목(search_results, usage.cost)이 섞여 있어 아래에서 직접 읽는다.
 */
const BASE_URL = "https://api.perplexity.ai/v1";

let client: OpenAI | null = null;

function getClient(): OpenAI {
  client ??= new OpenAI({ apiKey: process.env.PERPLEXITY_API_KEY, baseURL: BASE_URL });
  return client;
}

/*
 * 호출 시작 간격.
 *
 * Perplexity는 새 계정(티어 0)에 '1초에 1번'만 받는다(누적 50달러 이상 충전하면 1초에 3번, 공식 문서 2026-12-31 확인).
 * 한도는 동시 호출 수가 아니라 '최근 1초 안에 시작한 요청 수'로 센다. 측정 도구는 AI마다 6개씩 한꺼번에 보내므로
 * 그대로 두면 시작하자마자 429로 일부 질문이 빠진다. 그래서 동시 호출 수를 줄이는 대신 시작 시각을 띄운다.
 *
 * 모니터링·AI 평판·실험이 모두 이 함수를 거치므로 여기에 둔다(호출하는 쪽마다 따로 두면 한 곳은 빠뜨린다).
 * 한도가 올라가면 PERPLEXITY_MIN_INTERVAL_MS를 낮춘다(예: 티어 1이면 400). 0이면 간격을 두지 않는다.
 */
const DEFAULT_MIN_INTERVAL_MS = 1200;

function minIntervalMs(): number {
  const raw = process.env.PERPLEXITY_MIN_INTERVAL_MS?.trim();
  if (!raw) return DEFAULT_MIN_INTERVAL_MS;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_MIN_INTERVAL_MS;
  return Math.min(10_000, Math.max(0, Math.round(value)));
}

/** 다음 호출이 시작해도 되는 시각(ms). 서버 인스턴스 하나 안에서만 공유된다. */
let nextStartAt = 0;

/** 내 차례가 될 때까지 기다린다. 기다리는 중에 끊으라는 신호가 오면 바로 그만둔다(시간 한도 전에 받은 답변을 지키기 위해). */
function waitForTurn(signal?: AbortSignal): Promise<void> {
  const interval = minIntervalMs();
  if (interval === 0) return Promise.resolve();

  const now = Date.now();
  const startAt = Math.max(now, nextStartAt);
  nextStartAt = startAt + interval;
  const delay = startAt - now;
  if (delay <= 0) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const abortError = () => (signal?.reason instanceof Error ? signal.reason : new Error("호출이 중단됐습니다"));
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delay);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

type SearchResultsItem = {
  type: "search_results";
  queries?: string[];
  results?: { url?: string; title?: string }[];
};

type MessageItem = {
  type: "message";
  content?: { type: string; text?: string; annotations?: { type?: string; url?: string; title?: string }[] }[];
};

type PerplexityResponse = {
  output?: (SearchResultsItem | MessageItem | { type: string })[];
  output_text?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cost?: { total_cost?: number };
  };
};

function userLocation(location?: LocationHint | null) {
  return {
    country: "KR",
    ...(location?.city ? { city: location.city } : {}),
    ...(location?.region ? { region: location.region } : {}),
  };
}

function isSearchResults(item: { type: string }): item is SearchResultsItem {
  return item.type === "search_results";
}

function isMessage(item: { type: string }): item is MessageItem {
  return item.type === "message";
}

function extractText(response: PerplexityResponse): string {
  if (response.output_text) return response.output_text;
  return (response.output ?? [])
    .filter(isMessage)
    .flatMap((item) => item.content ?? [])
    .flatMap((part) => (part.type === "output_text" && part.text ? [part.text] : []))
    .join("");
}

function extractSources(response: PerplexityResponse): Source[] {
  const seen = new Set<string>();
  const sources: Source[] = [];
  const add = (url?: string, title?: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    sources.push({ title: title || url, url });
  };

  // 답변에 직접 인용된 링크를 먼저, 그다음 검색 결과 목록 순으로 담는다
  for (const item of (response.output ?? []).filter(isMessage)) {
    for (const part of item.content ?? []) {
      for (const annotation of part.annotations ?? []) add(annotation.url, annotation.title);
    }
  }
  for (const item of (response.output ?? []).filter(isSearchResults)) {
    for (const result of item.results ?? []) add(result.url, result.title);
  }

  return sources;
}

export async function askPerplexity(question: string, options: AskOptions = {}): Promise<AiCallResult> {
  const model = process.env.PERPLEXITY_MODEL || "perplexity/sonar";

  const params = {
    model,
    input: question,
    ...(options.instructions ? { instructions: options.instructions } : {}),
    tools: [{ type: "web_search", user_location: userLocation(options.location) }],
  };

  await waitForTurn(options.signal);

  // signal을 넘기지 않으면 시간 한도가 와도 이 호출만 끊기지 않아, 그때까지 받은 다른 답변까지 잃을 수 있다
  const response = (await getClient().responses.create(
    params as unknown as OpenAI.Responses.ResponseCreateParamsNonStreaming,
    { signal: options.signal }
  )) as unknown as PerplexityResponse;

  const searchItems = (response.output ?? []).filter(isSearchResults);
  const searchQueries = [...new Set(searchItems.flatMap((item) => item.queries ?? []))];
  const totalCost = response.usage?.cost?.total_cost;

  return {
    text: extractText(response),
    model,
    inputTokens: response.usage?.input_tokens ?? null,
    outputTokens: response.usage?.output_tokens ?? null,
    sources: extractSources(response),
    searched: searchItems.length > 0,
    searchQueries,
    searchCount: searchItems.length,
    costUsd: typeof totalCost === "number" ? totalCost : null,
  };
}
