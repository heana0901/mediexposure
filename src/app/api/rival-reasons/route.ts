import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { assertClientAccess } from "@/lib/dal";
import { competitorFrequency } from "@/lib/aggregate";
import { currentBasisRows } from "@/lib/basis";
import { fetchAllPages, fetchClientResults } from "@/lib/clientResults";
import { citesDomain, clientNameVariants, sourceHost } from "@/lib/nameMatch";
import { providerLabel, SHOWN_PROVIDERS } from "@/lib/providers";
import { rivalReasons, type ReasonRow } from "@/lib/rivalReasons";

type RawRow = {
  id: string;
  provider: string;
  mentioned: boolean;
  competitors: string[] | null;
  sources: { title: string; url: string }[] | null;
  searched: boolean | null;
  raw_response: string | null;
};

/**
 * 왜 경쟁 병원이 더 추천되나 (경쟁분석 > 인사이트). 계산은 lib/rivalReasons.ts.
 * 답변 원문이 필요해 /api/competitors와 따로 둔다(원문까지 실으면 경쟁분석 화면 전체가 느려진다).
 */
export async function GET(request: Request) {
  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return NextResponse.json({ error: "clientId가 필요합니다." }, { status: 400 });
  const access = await assertClientAccess(clientId);
  if (!access.ok) return NextResponse.json({ error: "권한이 없습니다." }, { status: access.status });

  const supabase = getSupabaseServerClient();
  const { data: client } = await supabase.from("clients").select("*").eq("id", clientId).maybeSingle();
  if (!client) return NextResponse.json({ error: "클라이언트를 찾을 수 없습니다." }, { status: 404 });
  const aliases: string[] = Array.isArray(client.aliases) ? client.aliases.filter((a: unknown) => typeof a === "string") : [];

  try {
    // 대표 수치와 같은 범위(지금 측정 방식 · 최근 기간)의 답변만 쓴다. 화면에 보이는 AI만
    const [light, { data: runs }] = await Promise.all([
      fetchClientResults(supabase, clientId),
      supabase.from("monitoring_runs").select("*").eq("client_id", clientId),
    ]);
    const basis = currentBasisRows(light, runs ?? []).rows.filter((r) => (SHOWN_PROVIDERS as string[]).includes(r.provider));
    if (basis.length === 0) return NextResponse.json(rivalReasons([], emptyOptions(client.name)));

    // 원문은 범위에 든 실행분만 읽는다(전체 기록의 원문을 다 읽으면 수 MB)
    const wanted = new Set(basis.map((r) => r.id));
    const runIds = [...new Set(basis.map((r) => r.run_id))];
    const raw = (
      await fetchAllPages<RawRow>((from, to) =>
        supabase
          .from("monitoring_results")
          .select("id, provider, mentioned, competitors, sources, searched, raw_response")
          .in("run_id", runIds)
          .order("id", { ascending: true })
          .range(from, to)
      )
    ).filter((r) => wanted.has(r.id));

    const rows: ReasonRow[] = raw.map((r) => {
      const sources = r.sources ?? [];
      const hosts = sources.map(sourceHost).filter((h): h is string => h !== null);
      const cited = citesDomain(sources, client.website_url);
      return {
        provider: r.provider,
        mentioned: r.mentioned,
        // 012 이전 결과는 검색 여부가 없다. 출처가 붙었으면 검색한 것으로 본다
        searched: r.searched ?? sources.length > 0,
        cited: client.website_url && hosts.length > 0 ? cited : null,
        hosts: hosts.filter((h) => !citesDomain([{ url: `https://${h}`, title: h }], client.website_url)),
        named: r.mentioned || (r.competitors ?? []).length > 0,
        raw: r.raw_response ?? "",
      };
    });

    const rivals = competitorFrequency(basis, { name: client.name, aliases, region: client.region }).map((c) => ({
      name: c.name,
      names: c.spellings ?? [c.name],
    }));
    const regionWords = String(client.region ?? "")
      .split(/\s+/)
      .flatMap((w) => [w, w.replace(/(특별시|광역시|특별자치시|특별자치도|도|시|군|구)$/, "")])
      .filter((w) => w.length >= 2);

    return NextResponse.json(
      rivalReasons(rows, {
        self: { name: client.name, names: [client.name, ...clientNameVariants(client.name, aliases)] },
        rivals,
        subject: client.client_type === "business" ? "업체" : "병원",
        providerLabel,
        regionWords,
        skipWords: client.department ? [String(client.department)] : [],
      })
    );
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

function emptyOptions(name: string) {
  return { self: { name, names: [name] }, rivals: [], subject: "병원" as const, providerLabel };
}
