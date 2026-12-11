import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { getSupabaseServerClient } from "@/lib/supabase";
import { createSession } from "@/lib/session";
import { clientIp } from "@/lib/rate-limit";
import { clearFailures, lockedUntil, lockMessage, LOCK_MINUTES, recordFailure } from "@/lib/loginLimit";

export async function POST(request: Request) {
  const { username, password } = await request.json().catch(() => ({}));
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return NextResponse.json({ error: "아이디와 비밀번호를 입력하세요." }, { status: 400 });
  }

  const supabase = getSupabaseServerClient();
  const ip = clientIp(request.headers);

  // 잠겨 있으면 비밀번호를 확인하지도 않는다(맞는 비밀번호여도 잠금이 풀릴 때까지 기다린다)
  const until = await lockedUntil(supabase, username, ip);
  if (until) {
    return NextResponse.json(
      { error: lockMessage(until) },
      { status: 429, headers: { "Retry-After": String(Math.ceil((until - Date.now()) / 1000)) } }
    );
  }

  const { data: user } = await supabase
    .from("app_users")
    .select("*")
    .eq("username", username)
    .maybeSingle();

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    const failure = await recordFailure(supabase, username, ip);
    if (failure.lockedUntil) {
      return NextResponse.json({ error: lockMessage(failure.lockedUntil) }, { status: 429 });
    }
    const hint =
      failure.remaining <= 3 ? ` (${failure.remaining}번 더 틀리면 ${LOCK_MINUTES}분간 잠깁니다)` : "";
    return NextResponse.json({ error: `아이디 또는 비밀번호가 올바르지 않습니다.${hint}` }, { status: 401 });
  }

  await clearFailures(supabase, username);
  await createSession({ userId: user.id, username: user.username, isAdmin: user.is_admin });

  return NextResponse.json({ username: user.username, isAdmin: user.is_admin });
}
