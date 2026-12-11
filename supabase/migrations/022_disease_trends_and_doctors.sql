-- ============================================================
-- 질환 환자 수 추이(심평원 질병정보서비스) + 경쟁 병원 의사 수(심평원 병원정보서비스) (2026-12-11)
--
-- 1) 질문마다 질병코드(KCD 3단, 예: 허리디스크 → M51)를 붙인다.
--    진료과·시술 이름처럼 한 질병으로 볼 수 없는 질문은 빈 문자열('')로 둔다(다시 묻지 않기 위해).
-- 2) 질병코드·연도별 환자 수를 저장해 둔다. 지난 해 통계는 바뀌지 않으므로 한 번만 가져온다.
-- 3) 병원 확인 결과에 종별·의사 수·전문의 수·개설일을 함께 저장한다.
--    ChatGPT 앱이 지도 카드에 전문의 수를 띄우므로, 경쟁 병원과 비교해 보기 위해서다.
--
-- 실행 위치: Supabase 대시보드 > SQL Editor (전체를 한 번에 붙여넣고 Run)
-- 데이터를 지우는 부분은 다시 조회하면 되는 '등록 정보 없음' 캐시뿐입니다.
-- ============================================================

-- ── 1. 질문의 질병코드 ──────────────────────────────────────
alter table keywords
  add column if not exists disease_code text,
  add column if not exists disease_name text;

-- ── 2. 질환 통계 ────────────────────────────────────────────
create table if not exists disease_stats (
  sick_cd text not null,
  year int not null,
  sick_nm text,
  -- 전국 환자 수(성·연령별 합). 그 해 통계가 아직 없으면 null
  total int,
  -- 시·도별 환자 수 {"경기": 483623, ...}
  by_area jsonb,
  -- 의료기관 종별 환자 수 {"의원급": ..., "병원급": ...}
  by_grade jsonb,
  -- 성·연령별 [{sex, age, patients}]
  by_gender_age jsonb,
  checked_at timestamptz not null default now(),
  primary key (sick_cd, year)
);
-- 다른 테이블처럼 서버(service role)만 읽고 쓴다. 브라우저 키로는 못 보게.
alter table disease_stats enable row level security;

-- ── 3. 병원 확인 결과에 의사 수 ─────────────────────────────
alter table hospital_registry
  add column if not exists clinic_type text,
  add column if not exists doctors int,
  add column if not exists specialists int,
  add column if not exists opened_on text;

-- 심평원 서버가 일시 오류(resultCode 99)를 낼 때 '등록 정보 없음'으로 잘못 저장되던 문제가 있었다.
-- 그렇게 저장된 것과 구별할 수 없어, '없음' 캐시는 비우고 다시 확인하게 한다.
delete from hospital_registry where found = false;

-- 확인: 아래 세 결과가 나오면 완료입니다.
select column_name from information_schema.columns
where table_name = 'keywords' and column_name in ('disease_code', 'disease_name');
select count(*) as disease_stats_rows from disease_stats;
select column_name from information_schema.columns
where table_name = 'hospital_registry' and column_name in ('clinic_type', 'doctors', 'specialists', 'opened_on');
