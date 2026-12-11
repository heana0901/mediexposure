-- ============================================================
-- 예전 측정 리포트를 '참고용'으로 보관 (2026-12-11)
--
-- 2026-09-03 사고(질문 재등록 때 결과가 함께 지워짐, 013 참고)로 그 이전 측정 결과가 DB에 없다.
-- 그때 메일로 보낸 리포트에는 요약 수치(노출률·일별 추이·경쟁병원 TOP 5)만 남아 있다.
--
-- 이 수치를 monitoring_results에 넣지 않는 이유:
--   - 답변 하나하나가 없어 결과 행을 만들려면 지어내야 한다(일별 % 와 주간 합계도 서로 맞지 않는다).
--   - 측정 방식(짧은 키워드 질문·예전 모델)이 지금과 달라, 섞으면 대표 수치와 추이가 틀어진다.
-- 그래서 리포트에 적힌 그대로 따로 두고, 추이 분석 화면에 '참고용'으로만 보여준다. 어떤 계산에도 쓰지 않는다.
--
-- 실행 위치: Supabase 대시보드 > SQL Editor. 데이터를 지우지 않습니다.
-- ============================================================

create table if not exists reference_reports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  -- 어디서 옮겨 왔는지 (예: "2026-08-08 Medi-Exposure 주간 리포트 메일")
  source text not null,
  -- 지금과 무엇이 달랐는지
  method_note text,
  -- {"count": 51, "total": 96}
  overall jsonb,
  -- {"chatgpt": {"count": 21, "total": 48}, "gemini": {...}}
  by_provider jsonb,
  -- [{"date": "2026-08-01", "rates": {"chatgpt": 0, "gemini": 67}, "overall": 33}]
  daily jsonb,
  -- [{"name": "안산21세기병원", "counts": {"chatgpt": 21, "gemini": 23}, "total": 44}]
  competitors jsonb,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists idx_reference_reports_client on reference_reports (client_id, period_start);
alter table reference_reports enable row level security;

-- 확인
select count(*) as reference_reports_rows from reference_reports;
