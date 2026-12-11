import "server-only";

/**
 * 건강보험심사평가원 공공데이터 API(data.go.kr) 공통 호출.
 *
 * 2026-12-11 확인한 이 서버의 버릇:
 * - 정상이어도 가끔 resultCode 99("No resources currently available in pool")를 HTTP 200으로 준다.
 *   잠깐 뒤 다시 부르면 된다. 이걸 '결과 없음'으로 저장하면 안 된다(예전 병원 확인이 그래서 '등록 정보 없음'을 30일 저장했다).
 * - 응답이 15초 넘게 걸릴 때가 있다.
 * - 키는 서비스마다 따로다. 병원정보 키로 질병정보를 부르면 SERVICE_KEY_IS_NOT_REGISTERED_ERROR.
 */

export class HiraError extends Error {
  constructor(
    message: string,
    /** temporary: 잠시 뒤 다시 하면 될 오류. key: 키 문제(다시 해도 안 됨) */
    readonly kind: "temporary" | "key"
  ) {
    super(message);
  }
}

export function encodeKey(raw: string | undefined): string | null {
  const key = raw?.trim();
  if (!key) return null;
  // 포털의 '인코딩' 키를 그대로 넣었으면 다시 인코딩하지 않는다
  return key.includes("%") ? key : encodeURIComponent(key);
}

type HiraBody<T> = { items?: { item?: T | T[] } | ""; totalCount?: number };

function isOk(code: unknown): boolean {
  return code === "00" || code === "0" || code === 0;
}

/**
 * 한 번 부르고 item 목록을 돌려준다. 일시 오류면 retries번까지 다시 부른다.
 * 결과가 정말 없으면 빈 배열, 확인하지 못했으면 HiraError를 던진다.
 */
export async function hiraGet<T>(
  url: string,
  { timeoutMs = 10_000, retries = 2, signal }: { timeoutMs?: number; retries?: number; signal?: AbortSignal } = {}
): Promise<T[]> {
  let last: HiraError = new HiraError("심평원 응답 없음", "temporary");
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await new Promise((ok) => setTimeout(ok, 1200 * attempt));
    if (signal?.aborted) break;
    let text: string;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      text = await res.text();
    } catch {
      last = new HiraError("심평원 응답이 늦어 받지 못했습니다", "temporary");
      continue;
    }
    if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|등록되지 않은 서비스키/.test(text)) {
      throw new HiraError("심평원 API 키가 이 서비스에 등록돼 있지 않습니다", "key");
    }
    if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS/.test(text)) {
      throw new HiraError("심평원 API 하루 호출 한도를 넘었습니다", "temporary");
    }
    let json: { response?: { header?: { resultCode?: unknown; resultMsg?: string }; body?: HiraBody<T> | "" } };
    try {
      json = JSON.parse(text);
    } catch {
      last = new HiraError("심평원 응답을 읽지 못했습니다", "temporary");
      continue;
    }
    const header = json.response?.header;
    if (!isOk(header?.resultCode)) {
      last = new HiraError(`심평원 일시 오류(${String(header?.resultCode)})`, "temporary");
      continue;
    }
    const body = json.response?.body;
    const items = body && typeof body === "object" ? body.items : undefined;
    if (!items || typeof items !== "object" || !items.item) return [];
    return Array.isArray(items.item) ? items.item : [items.item];
  }
  throw last;
}
