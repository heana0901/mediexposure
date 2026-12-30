/**
 * AI 평판 확인(lib/brandCheck.ts)에서 쓰는 글 다듬기. 서버 전용 코드가 없어 따로 시험할 수 있다.
 *
 * 2026-12-30 두 번째 실제 측정(박진영병원): 답변 12개 중 9개가 서울 강남의 '박진영네온정형외과'를 함께 설명했다.
 * 그 병원의 위치("강남구 대치동")가 우리 병원의 틀린 위치로, 그 병원의 후기("극심한 예약 대기")가 우리 병원의
 * 단점으로 읽혔다. 분석 모델에게 "그 병원 내용은 빼라"고 시키는 것만으로는 걸러지지 않아,
 * 그 병원 이름이 들어간 줄과 그 병원을 다룬 단락을 글에서 먼저 걷어낸 뒤 읽는다.
 */

/** 이름 비교용 열쇠: 꾸밈 기호·따옴표·공백과 끝의 '의원'을 뗀다. "‘박진영네온정형외과의원’" → "박진영네온정형외과" */
export function nameKey(name: string): string {
  return name.replace(/[\s*'"‘’“”「」『』()[\]]/g, "").replace(/의원$/, "");
}

const flat = (line: string) => line.replace(/[\s*'"‘’“”「」『』]/g, "");

/** 제목 줄이면 그 깊이(# 개수, 굵은 글씨만 있는 줄은 7), 아니면 0 */
function headingLevel(line: string): number {
  const hash = /^\s{0,3}(#{1,6})\s/.exec(line);
  if (hash) return hash[1].length;
  // "**2. 서울 강남 OO의원**"처럼 굵은 글씨 한 줄을 제목으로 쓰는 답변도 많다
  return /^\s*(?:[-*]\s+)?(?:\d+[.)]\s*)?\*\*[^*]+\*\*\s*:?\s*$/.test(line) ? 7 : 0;
}

/** 이 글에 나온 다른 병원 이름(열쇠)들 */
export function otherNamesIn(text: string, others: string[]): string[] {
  const body = flat(text);
  return others.filter((o) => body.includes(o));
}

/**
 * 이름이 비슷한 다른 병원(others: nameKey로 만든 열쇠)에 대한 부분을 걷어낸다.
 * - 그 병원 이름이 제목에 들어간 단락은 다음 같은(또는 더 큰) 제목이 나올 때까지 통째로
 * - 그 밖에는 그 병원 이름이 들어간 줄만
 */
export function stripOtherHospital(text: string, others: string[], ownName: string): string {
  if (others.length === 0) return text;
  const own = nameKey(ownName);
  const mentions = (line: string) => others.some((o) => flat(line).includes(o));
  const out: string[] = [];
  let skipping = 0;
  for (const line of text.split("\n")) {
    const level = headingLevel(line);
    if (level > 0) {
      if (skipping && level <= skipping) skipping = 0;
      if (!skipping && mentions(line)) {
        // 우리 병원 이름도 함께 든 제목("A vs B")은 비교 단락이라 본문을 남긴다. 다른 병원 이름만 든 제목이면 그 단락을 건너뛴다
        const rest = others.reduce((s, o) => s.split(o).join(""), flat(line));
        if (!rest.includes(own)) skipping = level;
        continue;
      }
    }
    if (skipping || mentions(line)) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
