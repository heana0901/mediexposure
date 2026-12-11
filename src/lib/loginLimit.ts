import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 로그인 시도 제한.
 *
 * 예전에는 비밀번호를 몇 번이든 틀려도 계속 시도할 수 있어서, 비밀번호를 자동으로 바꿔 가며 대입하면 뚫릴 수 있었다.
 * 같은 아이디, 또는 같은 접속 주소(IP)로 MAX_FAILURES번 틀리면 LOCK_MINUTES분 동안 로그인을 막는다.
 * 아이디로만 막으면 아이디를 바꿔 가며 시도할 수 있고, IP로만 막으면 IP를 바꿔 가며 한 계정을 노릴 수 있어서 둘 다 센다.
 *
 * 서버가 여러 대로 나뉘어 도는 환경(Vercel)이라 기록은 DB(login_attempts, 020 마이그레이션)에 둔다.
 * 020 전이면 서버 메모리에 기록한다(서버마다 따로 세므로 덜 정확하지만 아예 없는 것보다 낫다).
 */
export const MAX_FAILURES = 10;
export const LOCK_MINUTES = 30;
/** 이 시간 동안 틀린 횟수를 모은다. 지나면 0부터 다시 센다 */
const WINDOW_MINUTES = 30;

type Attempt = { failures: number; firstFailedAt: number | null; lockedUntil: number | null };

const memory = new Map<string, Attempt>();
let tableMissing = false;

const minutes = (n: number) => n * 60 * 1000;

function isMissingTable(message: string | undefined): boolean {
  return Boolean(message && /login_attempts/.test(message));
}

async function read(supabase: SupabaseClient, key: string): Promise<Attempt> {
  if (!tableMissing) {
    const { data, error } = await supabase
      .from("login_attempts")
      .select("failures, first_failed_at, locked_until")
      .eq("key", key)
      .maybeSingle();
    if (!error) {
      return {
        failures: data?.failures ?? 0,
        firstFailedAt: data?.first_failed_at ? Date.parse(data.first_failed_at) : null,
        lockedUntil: data?.locked_until ? Date.parse(data.locked_until) : null,
      };
    }
    if (isMissingTable(error.message)) tableMissing = true;
    else console.error("[login] 시도 기록 읽기 실패", error.message);
  }
  return memory.get(key) ?? { failures: 0, firstFailedAt: null, lockedUntil: null };
}

async function write(supabase: SupabaseClient, key: string, attempt: Attempt): Promise<void> {
  memory.set(key, attempt);
  if (tableMissing) return;
  const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
  const { error } = await supabase.from("login_attempts").upsert({
    key,
    failures: attempt.failures,
    first_failed_at: iso(attempt.firstFailedAt),
    locked_until: iso(attempt.lockedUntil),
    updated_at: new Date().toISOString(),
  });
  if (error) {
    if (isMissingTable(error.message)) tableMissing = true;
    else console.error("[login] 시도 기록 저장 실패", error.message);
  }
}

function keysFor(username: string, ip: string): string[] {
  return [`user:${username.trim().toLowerCase()}`, `ip:${ip}`];
}

/** 잠겨 있으면 풀리는 시각(ms), 아니면 null */
export async function lockedUntil(supabase: SupabaseClient, username: string, ip: string): Promise<number | null> {
  const now = Date.now();
  const attempts = await Promise.all(keysFor(username, ip).map((k) => read(supabase, k)));
  const until = Math.max(0, ...attempts.map((a) => (a.lockedUntil && a.lockedUntil > now ? a.lockedUntil : 0)));
  return until > 0 ? until : null;
}

/** 틀린 시도를 기록한다. 남은 시도 횟수(아이디·IP 중 적은 쪽)와 이번에 잠겼는지를 돌려준다. */
export async function recordFailure(
  supabase: SupabaseClient,
  username: string,
  ip: string
): Promise<{ remaining: number; lockedUntil: number | null }> {
  const now = Date.now();
  let remaining = MAX_FAILURES;
  let locked: number | null = null;

  for (const key of keysFor(username, ip)) {
    const prev = await read(supabase, key);
    const fresh = prev.firstFailedAt === null || now - prev.firstFailedAt > minutes(WINDOW_MINUTES);
    const failures = (fresh ? 0 : prev.failures) + 1;
    const lock = failures >= MAX_FAILURES ? now + minutes(LOCK_MINUTES) : null;
    await write(supabase, key, {
      // 잠그면 횟수를 0으로 되돌려, 잠금이 풀린 뒤 다시 10번의 기회를 준다
      failures: lock ? 0 : failures,
      firstFailedAt: lock ? null : fresh ? now : prev.firstFailedAt,
      lockedUntil: lock,
    });
    remaining = Math.min(remaining, Math.max(0, MAX_FAILURES - failures));
    if (lock) locked = Math.max(locked ?? 0, lock);
  }
  return { remaining, lockedUntil: locked };
}

/** 로그인에 성공하면 그 아이디의 기록을 지운다(같은 IP의 다른 아이디 실패 기록은 남긴다) */
export async function clearFailures(supabase: SupabaseClient, username: string): Promise<void> {
  const key = keysFor(username, "")[0];
  memory.delete(key);
  if (!tableMissing) await supabase.from("login_attempts").delete().eq("key", key);
}

export function lockMessage(until: number): string {
  const mins = Math.max(1, Math.ceil((until - Date.now()) / 60_000));
  return `비밀번호를 ${MAX_FAILURES}번 틀려 로그인이 잠겼습니다. ${mins}분 뒤에 다시 시도하세요.`;
}
