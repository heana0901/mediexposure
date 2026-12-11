-- ============================================================
-- 1) 측정을 며칠에 나눠 묻기 (monitoring_runs.spread_visits · completed_at)
--
--    예전에는 자동 측정 때 질문 하나를 같은 AI에 3번을 한꺼번에 물었다. 같은 시각에 물은 답은
--    서로 비슷해서 3번이 사실상 1번에 가까웠고, 2주에 한 번이라 그날의 운이 숫자를 좌우했다.
--    이제 자동 측정은 한 회차(주기)를 3번의 방문으로 나눠, 주기 안에서 며칠 간격으로 1번씩 묻는다.
--    비용은 같다(주기당 질문 수가 같음).
--
--    spread_visits: 이 실행을 몇 번의 방문으로 나눠 묻는지. 비어 있으면 한 번에 다 물은 실행(수동 실행·예전 기록).
--    completed_at:  마지막 방문까지 끝난 시각. spread_visits가 있는데 비어 있으면 아직 측정 중.
--
-- 2) 로그인 시도 제한 (login_attempts)
--    같은 아이디(또는 같은 접속 주소)로 비밀번호를 10번 틀리면 30분 동안 로그인을 막는다.
--
-- 실행 위치: Supabase 대시보드 > SQL Editor (전체를 한 번에 붙여넣고 Run)
-- 실행 전에도 사이트는 그대로 동작한다(예전 방식으로 측정·메모리 기준 로그인 제한).
-- ============================================================

alter table monitoring_runs add column if not exists spread_visits int;
alter table monitoring_runs add column if not exists completed_at timestamptz;

create table if not exists login_attempts (
  -- "user:아이디" 또는 "ip:접속주소"
  key text primary key,
  failures int not null default 0,
  first_failed_at timestamptz,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table login_attempts enable row level security;

notify pgrst, 'reload schema';
