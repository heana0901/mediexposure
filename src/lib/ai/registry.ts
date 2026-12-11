import "server-only";
import { PROVIDER_META, PROVIDERS, isProvider, type Provider } from "../providers";
import { askChatGPT } from "./chatgpt";
import { askGemini } from "./gemini";
import { askPerplexity } from "./perplexity";
import { askClaude } from "./claude";
import type { AskFn } from "./types";

/** 각 AI의 호출 함수와, 호출에 필요한 API 키 환경변수 */
/**
 * 지도 기반 AI: Gemini에 구글 지도를 붙여 묻는다(이유는 providers.ts).
 * 좌표 없이 물으면 그냥 Gemini와 같은 측정이 되므로, 좌표가 없으면 묻지 않고 실패로 끝낸다.
 */
const askGeminiMaps: AskFn = (question, options = {}) => {
  if (!options.maps) return Promise.reject(new Error("ChatGPT(실제 앱 기준): 검색 위치(좌표)를 찾지 못했습니다"));
  return askGemini(question, options);
};

const REGISTRY: Record<Provider, { ask: AskFn; envKey: string }> = {
  chatgpt: { ask: askChatGPT, envKey: "OPENAI_API_KEY" },
  gemini: { ask: askGemini, envKey: "GEMINI_API_KEY" },
  gemini_maps: { ask: askGeminiMaps, envKey: "GEMINI_API_KEY" },
  perplexity: { ask: askPerplexity, envKey: "PERPLEXITY_API_KEY" },
  claude: { ask: askClaude, envKey: "ANTHROPIC_API_KEY" },
};

export function askProvider(provider: Provider): AskFn {
  return REGISTRY[provider].ask;
}

/**
 * 이번 모니터링에서 물어볼 AI 목록.
 *
 * API 키가 설정된 AI만 자동으로 켜진다. 키는 있지만 잠시 끄고 싶으면
 * MONITOR_PROVIDERS=chatgpt,gemini 처럼 쉼표로 골라 적는다.
 */
export function getActiveProviders(): Provider[] {
  const configured = PROVIDERS.filter((p) => Boolean(process.env[REGISTRY[p].envKey]?.trim()));

  const allowList = (process.env.MONITOR_PROVIDERS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(isProvider);

  // 숨긴 AI(providers.ts의 hidden, 지금은 ChatGPT API)는 MONITOR_PROVIDERS에 직접 적었을 때만 잰다.
  // 화면에 안 보이는 걸 매번 재면 비용만 든다.
  return allowList.length
    ? configured.filter((p) => allowList.includes(p))
    : configured.filter((p) => !PROVIDER_META[p].hidden);
}

/** 같은 질문을 같은 AI에 몇 번 물을지. AI 답변은 매번 달라지므로 여러 번 물어 노출 확률로 본다. */
export function getSampleCount(): number {
  const raw = Number(process.env.MONITOR_SAMPLES ?? 3);
  if (!Number.isFinite(raw)) return 3;
  return Math.min(5, Math.max(1, Math.round(raw)));
}

/*
 * 예전의 MONITOR_MAX_SAMPLES(결과가 갈린 질문만 더 묻기)는 2026-12에 없앴다.
 * 갈린 질문만 더 물으면 그 질문이 합계에서 더 큰 비중을 차지해 전체 수치가 50% 쪽으로 쏠린다.
 * 더 정확히 재고 싶으면 MONITOR_SAMPLES를 올려 모든 질문을 같은 횟수로 묻는다.
 */

/**
 * AI별 동시 호출 수. 너무 높으면 제공자 쪽 분당 호출 한도(429)에 걸린다.
 * ChatGPT(gpt-5.5)는 한 번에 30초~2분이 걸려, 한 병원의 첫 회차 질문을 한꺼번에 보내야 시간 안에 끝난다.
 */
export function getConcurrency(provider?: Provider): number {
  const fallback = provider === "chatgpt" ? 15 : 6;
  const env = provider === "chatgpt" ? process.env.MONITOR_CHATGPT_CONCURRENCY : process.env.MONITOR_CONCURRENCY;
  const raw = Number(env || fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(20, Math.max(1, Math.round(raw)));
}
