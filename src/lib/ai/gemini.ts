import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import type { AiCallResult, AskOptions, Source } from "./types";

let ai: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  ai ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return ai;
}

function extractSources(response: GenerateContentResponse): Source[] {
  const seen = new Set<string>();
  const sources: Source[] = [];

  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  for (const chunk of chunks) {
    // 지도 그라운딩을 켜면 장소 카드(maps)도 근거로 들어온다
    const ref = chunk.web ?? chunk.maps;
    const uri = ref?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({ title: ref?.title || uri, url: uri });
  }

  return sources;
}

function sumTokens(...counts: (number | undefined)[]): number | null {
  const known = counts.filter((n): n is number => typeof n === "number");
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

type LatLng = { latitude: number; longitude: number };

/**
 * 구글 지도 그라운딩을 붙이는 방식들. 앞에서부터 시도한다.
 * 2026-12 실험에서 '검색+지도+언어 지정' 조합이 15건 모두 400(INVALID_ARGUMENT)으로 거부됐다.
 * 모델·계정마다 지원하는 조합이 달라서, 거부되면 더 단순한 조합으로 다시 묻는다.
 * 모두 거부되면 실패로 끝낸다(지도 없이 몰래 묻지 않는다. 그러면 실험 결과가 '지도 조건'인 척하게 된다).
 */
function mapsAttempts(maps: LatLng) {
  return [
    { tools: [{ googleSearch: {} }, { googleMaps: {} }], retrievalConfig: { latLng: maps, languageCode: "ko" } },
    { tools: [{ googleSearch: {} }, { googleMaps: {} }], retrievalConfig: { latLng: maps } },
    { tools: [{ googleMaps: {} }], retrievalConfig: { latLng: maps } },
  ];
}

function isInvalidArgument(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /INVALID_ARGUMENT|\b400\b/.test(text);
}

export async function askGemini(question: string, options: AskOptions = {}): Promise<AiCallResult> {
  const model = options.model || process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const maps = options.maps;
  const base = {
    ...(options.instructions ? { systemInstruction: options.instructions } : {}),
    ...(options.signal ? { abortSignal: options.signal } : {}),
  };
  const generate = (tools: object[], retrievalConfig?: object) =>
    getClient().models.generateContent({
      model,
      contents: question,
      config: { ...base, tools, ...(retrievalConfig ? { toolConfig: { retrievalConfig } } : {}) },
    });

  let response: GenerateContentResponse | undefined;
  if (maps) {
    let lastError: unknown;
    for (const attempt of mapsAttempts(maps)) {
      try {
        response = await generate(attempt.tools, attempt.retrievalConfig);
        break;
      } catch (err) {
        lastError = err;
        if (!isInvalidArgument(err)) throw err;
      }
    }
    if (!response) throw lastError;
  } else {
    response = await generate([{ googleSearch: {} }]);
  }

  const grounding = response.candidates?.[0]?.groundingMetadata;
  const searchQueries = grounding?.webSearchQueries ?? [];
  const sources = extractSources(response);

  return {
    text: response.text ?? "",
    model,
    inputTokens: response.usageMetadata?.promptTokenCount ?? null,
    // 3.x 모델은 생각(thinking) 토큰도 출력 단가로 청구된다
    outputTokens: sumTokens(
      response.usageMetadata?.candidatesTokenCount,
      response.usageMetadata?.thoughtsTokenCount
    ),
    sources,
    searched: searchQueries.length > 0 || sources.length > 0,
    searchQueries,
    searchCount: searchQueries.length,
  };
}
