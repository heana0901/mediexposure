-- AI 평판 확인 저장 (병원 이름으로 물었을 때 AI가 뭐라고 답하는지)
-- 지역+진료과 질문("안산정형외과")은 '추천에 나오는지'만 잰다. 이름으로 물었을 때의 답
-- (병원을 아는지 · 주소·진료시간·의료진을 맞게 말하는지 · 단점으로 무엇을 말하는지)은 성격이 달라
-- 추천 확률 계산(monitoring_results)에 섞지 않고 따로 쌓는다. 섞으면 이름 질문은 늘 100%라 수치가 부풀려진다.
-- SQL Editor에서 실행하세요.

create table if not exists brand_checks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  result jsonb not null,
  cost_usd numeric,
  created_at timestamptz not null default now()
);

create index if not exists idx_brand_checks_client on brand_checks(client_id, created_at desc);

alter table brand_checks enable row level security;

notify pgrst, 'reload schema';
