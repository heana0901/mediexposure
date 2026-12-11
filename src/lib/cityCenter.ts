import "server-only";
import { searchPlaces } from "./naver/searchApi";

export type LatLng = { latitude: number; longitude: number };

/**
 * '지도 기반 AI'(Gemini + 구글 지도)에 넘길 검색 위치.
 *
 * 지도 AI는 묻는 사람이 어디 있는지에 따라 가까운 병원을 앞에 둔다. 2026-12-11 실험은 병원 자리 좌표로 물어
 * 우리 병원에 유리했을 수 있다(87%). 실제 환자는 동네 곳곳에서 묻기 때문에, 병원 자리가 아니라
 * 그 도시의 중심(시청·구청)에서 묻는 것으로 잡는다. 시청을 못 찾으면 병원 자리로 대신한다.
 *
 * 서울·광역시는 시청이 너무 멀어(강남구 병원에 서울시청 기준) 구청을 쓴다.
 */
export function cityHallQuery(region: string | null | undefined): string | null {
  if (!region) return null;
  const tokens = region.trim().split(/\s+/);
  const metro = /^(서울|부산|대구|인천|광주|대전|울산)/.test(tokens[0] ?? "");
  const city = tokens.find((t) => /^[가-힣]+시$/.test(t) && !/(특별|광역|특별자치)시$/.test(t));
  const gu = tokens.find((t) => /^[가-힣]+구$/.test(t));
  const gun = tokens.find((t) => /^[가-힣]+군$/.test(t));
  if (metro) return gu ? `${tokens[0].replace(/(특별시|광역시)$/, "")} ${gu}청` : null;
  if (city) return `${city}청`;
  if (gun) return `${gun}청`;
  return null;
}

function toLatLng(place: { lat: number | null; lng: number | null } | undefined): LatLng | null {
  return place && place.lat !== null && place.lng !== null ? { latitude: place.lat, longitude: place.lng } : null;
}

export async function searchCenter(client: { name: string; region?: string | null }): Promise<{
  point: LatLng;
  basis: string;
} | null> {
  const query = cityHallQuery(client.region);
  if (query) {
    // 이름에 '시청/구청/군청'이 들어간 첫 결과만 믿는다(민원실·주차장 같은 다른 장소가 먼저 올 수 있다)
    const hallName = query.split(" ").pop()!;
    const places = await searchPlaces(query, 5).catch(() => []);
    const hall = places.find((p) => p.title.replace(/\s/g, "").startsWith(hallName) && p.lat !== null);
    const point = toLatLng(hall) ?? toLatLng(places.find((p) => p.title.includes(hallName.slice(0, -1))));
    if (point) return { point, basis: hallName };
  }
  const own = await searchPlaces(client.name, 5).catch(() => []);
  const point = toLatLng(own.find((p) => p.lat !== null));
  return point ? { point, basis: `${client.name} 위치` } : null;
}
