-- ============================================================
-- 지도 기반 AI(gemini_maps) 측정 추가 (2026-12-11)
--
-- 실제 ChatGPT 앱(로그인 안 함)은 병원 질문에 구글 지도 데이터 카드를 붙여 답한다.
-- ChatGPT API 측정에는 그 기능이 없어 앱보다 크게 낮게 나왔다(측정 37% ↔ 앱 87%).
-- Gemini에 구글 지도를 붙여 물으면 앱과 질문별 결과까지 같게 나와(15개 중 13개), 이를 따로 잰다.
--
-- 이 마이그레이션 전에는 gemini_maps 결과가 provider 제약에 막혀 저장되지 않고,
-- 화면에 "021 마이그레이션을 실행하세요" 경고가 뜬다(나머지 AI 결과는 그대로 저장된다).
--
-- 실행 위치: Supabase 대시보드 > SQL Editor (전체를 한 번에 붙여넣고 Run)
-- 데이터를 지우지 않는 안전한 변경입니다.
-- ============================================================

alter table monitoring_results
  drop constraint if exists monitoring_results_provider_check;

alter table monitoring_results
  add constraint monitoring_results_provider_check
  check (provider in ('chatgpt', 'gemini', 'gemini_maps', 'perplexity', 'claude'));

-- 확인: 결과에 gemini_maps가 보이면 완료입니다.
select pg_get_constraintdef(oid) as provider_check
from pg_constraint
where conname = 'monitoring_results_provider_check';
