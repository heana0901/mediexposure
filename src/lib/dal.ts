import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { decrypt, type SessionPayload } from "./session";
import { getSupabaseServerClient } from "./supabase";

/**
 * 로그인 확인. 쿠키 서명만 믿지 않고 요청마다 계정을 DB에서 다시 확인한다.
 * 예전에는 로그인 쿠키(30일)에 관리자 여부가 들어 있어서, 계정을 지우거나 관리자 권한을 빼도
 * 쿠키가 만료될 때까지 최대 30일 동안 그대로 쓸 수 있었다. (cache: 한 요청 안에서는 한 번만 조회)
 */
export const verifySession = cache(async (): Promise<SessionPayload | null> => {
  const cookieStore = await cookies();
  const token = cookieStore.get("session")?.value;
  const payload = await decrypt(token);
  if (!payload?.userId) return null;

  const { data: user, error } = await getSupabaseServerClient()
    .from("app_users")
    .select("id, username, is_admin")
    .eq("id", payload.userId)
    .maybeSingle();
  if (error) {
    // DB가 잠깐 안 될 때 모두를 로그아웃시키지 않도록 쿠키 내용으로 판단하되, 관리자 권한은 주지 않는다
    console.error("[session] 계정 확인 실패", error.message);
    return { ...payload, isAdmin: false };
  }
  if (!user) return null;
  return { userId: user.id, username: user.username, isAdmin: Boolean(user.is_admin) };
});

type AccessResult =
  | { ok: true; session: SessionPayload }
  | { ok: false; status: 401 | 403 };

export async function assertClientAccess(clientId: string): Promise<AccessResult> {
  const session = await verifySession();
  if (!session) return { ok: false, status: 401 };
  if (session.isAdmin) return { ok: true, session };

  const supabase = getSupabaseServerClient();
  const { data } = await supabase
    .from("user_clients")
    .select("client_id")
    .eq("user_id", session.userId)
    .eq("client_id", clientId)
    .maybeSingle();

  if (!data) return { ok: false, status: 403 };
  return { ok: true, session };
}

export async function getAllowedClientIds(session: SessionPayload): Promise<string[] | null> {
  if (session.isAdmin) return null; // null = 전체 허용
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.from("user_clients").select("client_id").eq("user_id", session.userId);
  return (data ?? []).map((r) => r.client_id);
}
