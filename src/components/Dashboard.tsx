"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type {
  Client,
  ClientInput,
  Keyword,
  MonitoringRun,
  TrendPoint,
  UsageSummary,
  SelfExposure,
  VisibilityMetrics,
  DemandSummary,
  RegistryInfo,
  NaverResult,
  CompetitorFrequencyEntry,
  SourceFrequencyEntry,
  ResultWithKeyword,
  ClientSummary,
} from "@/lib/types";
import type { Basis } from "@/lib/basis";
import { Sidebar, type Tab } from "./Sidebar";
import { LoadingBox } from "./LoadingBox";
import { KeywordManager } from "./KeywordManager";
import { NewClientForm } from "./NewClientForm";
import { Modal } from "./Modal";
import { ExposureStatus } from "./ExposureStatus";
import { SummaryCard } from "./SummaryCard";
import { LocationCheckCard } from "./LocationCheckCard";
import { IconDownload, IconMail } from "./icons";
import { CompetitorAnalysis } from "./CompetitorAnalysis";
import { TrendChart } from "./TrendChart";
import { ReferenceReportsCard } from "./ReferenceReportsCard";
import { UsageDashboard } from "./UsageDashboard";
import { AccountManagement } from "./AccountManagement";
import { SiteAudit } from "./SiteAudit";
import { DiseaseTrendCard } from "./DiseaseTrendCard";
import { BrandCheck } from "./BrandCheck";



const TAB_TITLE: Record<Tab, { title: string; subtitle: string }> = {
  status: { title: "AI 노출현황", subtitle: "클라이언트별 AI 검색 노출도를 모니터링합니다" },
  competitors: { title: "경쟁분석", subtitle: "미노출 항목과 경쟁사 언급 빈도를 분석합니다" },
  trends: { title: "추이 분석", subtitle: "모니터링 실행 기록에 따른 언급률 변화를 확인합니다" },
  brand: { title: "AI 평판", subtitle: "병원 이름으로 물었을 때 AI가 뭐라고 답하는지 확인합니다" },
  hira: { title: "심평원 분석", subtitle: "건강보험심사평가원 질병 통계로 환자 추세와 AI 추천을 함께 봅니다" },
  siteaudit: { title: "홈페이지 분석", subtitle: "홈페이지가 AI 검색엔진에 얼마나 잘 노출될 수 있는지 진단합니다" },
  usage: { title: "비용 현황", subtitle: "API 호출 횟수와 예상 비용을 확인합니다" },
  accounts: { title: "계정 관리", subtitle: "로그인 계정과 클라이언트 접근 권한을 관리합니다" },
};

export function Dashboard() {
  const [clients, setClients] = useState<Client[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [keywords, setKeywords] = useState<Keyword[]>([]);
  const [runs, setRuns] = useState<MonitoringRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [results, setResults] = useState<ResultWithKeyword[]>([]);
  const [naverResults, setNaverResults] = useState<NaverResult[]>([]);
  const [tab, setTab] = useState<Tab>("status");
  const [isRunning, setIsRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runWarnings, setRunWarnings] = useState<string[]>([]);
  const [clientFormMode, setClientFormMode] = useState<"none" | "create" | "edit">("none");
  const [sendingReport, setSendingReport] = useState(false);
  const [reportMessage, setReportMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const [competitorData, setCompetitorData] = useState<{
    unexposed: ResultWithKeyword[];
    competitorFrequency: CompetitorFrequencyEntry[];
    sourceFrequency: SourceFrequencyEntry[];
    totalResults: number;
    selfExposure: SelfExposure;
    metrics?: VisibilityMetrics;
    demand?: DemandSummary;
    basis?: Basis | null;
    selfRegistry?: RegistryInfo | null;
  }>({
    unexposed: [],
    competitorFrequency: [],
    sourceFrequency: [],
    totalResults: 0,
    selfExposure: { count: 0, total: 0, byProvider: {} },
  });

  const [trends, setTrends] = useState<TrendPoint[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [me, setMe] = useState<{ username: string; isAdmin: boolean } | null>(null);

  useEffect(() => {
    api.listClients().then(setClients).catch((e) => setError(e.message));
    api.getMe().then(setMe).catch(() => {});
  }, []);

  async function handleLogout() {
    await api.logout();
    window.location.href = "/login";
  }

  const [resetKey, setResetKey] = useState<string | null>(null);
  if (selectedClientId !== resetKey) {
    setResetKey(selectedClientId);
    setResults([]);
    setNaverResults([]);
    setSelectedRunId(null);
  }

  // 각 데이터가 어느 병원(또는 실행)의 것인지 기억한다. 지금 고른 것과 다르면 '불러오는 중'으로 보여 준다.
  // 예전에는 불러오는 동안 "질문 0개", "결과가 없습니다"나 직전 병원의 숫자가 그대로 보여서 데이터가 없는 것처럼 보였다.
  const [keywordsFor, setKeywordsFor] = useState<string | null>(null);
  const [runsFor, setRunsFor] = useState<string | null>(null);
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const [competitorsFor, setCompetitorsFor] = useState<string | null>(null);
  const [trendsFor, setTrendsFor] = useState<string | null>(null);
  const keywordsLoading = !!selectedClientId && keywordsFor !== selectedClientId;
  const runsLoading = !!selectedClientId && runsFor !== selectedClientId;
  const resultsLoading = runsLoading || (!!selectedRunId && resultsFor !== selectedRunId);
  const competitorsLoading = !!selectedClientId && competitorsFor !== selectedClientId;
  const trendsLoading = !!selectedClientId && trendsFor !== selectedClientId;

  useEffect(() => {
    if (!selectedClientId) return;
    const clientId = selectedClientId;

    api
      .listKeywords(clientId)
      .then((list) => {
        setKeywords(list);
        setKeywordsFor(clientId);
      })
      .catch((e) => setError(e.message));
    api
      .listRuns(clientId)
      .then((list) => {
        setRuns(list);
        setRunsFor(clientId);
        if (list.length > 0) setSelectedRunId(list[0].id);
      })
      .catch((e) => setError(e.message));
  }, [selectedClientId]);

  useEffect(() => {
    if (!selectedRunId) return;
    const runId = selectedRunId;
    api
      .getRun(runId)
      .then((data) => {
        setResults(data.results);
        setNaverResults(data.naver ?? []);
        setResultsFor(runId);
      })
      .catch((e) => setError(e.message));
  }, [selectedRunId]);

  useEffect(() => {
    if (tab !== "competitors" || !selectedClientId) return;
    const clientId = selectedClientId;
    api
      .getCompetitorAnalysis(clientId)
      .then((data) => {
        setCompetitorData(data);
        setCompetitorsFor(clientId);
      })
      .catch((e) => setError(e.message));
  }, [tab, selectedClientId]);

  // AI 노출현황 맨 위 요약. 새 측정이 끝나면(최신 실행이 바뀌면) 다시 불러온다.
  const [summary, setSummary] = useState<{ for: string; data: ClientSummary } | null>(null);
  const latestRunId = runs[0]?.id ?? null;
  useEffect(() => {
    if (tab !== "status" || !selectedClientId) return;
    const clientId = selectedClientId;
    api
      .getSummary(clientId)
      .then((data) => setSummary({ for: clientId, data }))
      .catch(() => {}); // 요약이 안 나와도 아래 화면은 그대로 쓸 수 있다
  }, [tab, selectedClientId, latestRunId]);

  useEffect(() => {
    if (tab !== "trends" || !selectedClientId) return;
    const clientId = selectedClientId;
    api
      .getTrends(clientId)
      .then((data) => {
        setTrends(data);
        setTrendsFor(clientId);
      })
      .catch((e) => setError(e.message));
  }, [tab, selectedClientId]);

  useEffect(() => {
    if (tab !== "usage") return;
    api.getUsage().then(setUsage).catch((e) => setError(e.message));
  }, [tab]);

  const selectedClient = clients.find((c) => c.id === selectedClientId) ?? null;

  async function handleCreateClient(input: ClientInput) {
    const client = await api.createClient(input);
    setClients((prev) => [...prev, client].sort((a, b) => a.name.localeCompare(b.name, "ko")));
    setSelectedClientId(client.id);
  }

  async function handleUpdateClient(input: ClientInput) {
    if (!selectedClientId) return;
    const updated = await api.updateClient(selectedClientId, input);
    setClients((prev) =>
      prev.map((c) => (c.id === updated.id ? updated : c)).sort((a, b) => a.name.localeCompare(b.name, "ko"))
    );
  }

  async function handleUpdateClientWebsiteUrl(client: Client, url: string) {
    const updated = await api.updateClient(client.id, {
      name: client.name,
      client_type: client.client_type,
      region: client.region ?? undefined,
      department: client.department ?? undefined,
      director_name: client.director_name ?? undefined,
      is_specialist: client.is_specialist,
      contact_email: client.contact_email ?? undefined,
      website_url: url || undefined,
    });
    setClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  }

  async function handleDeleteClient() {
    if (!selectedClient) return;
    const confirmed = window.confirm(
      `"${selectedClient.name}" 클라이언트를 삭제하시겠습니까?\n등록된 질문과 모니터링 기록이 모두 함께 삭제되며 되돌릴 수 없습니다.`
    );
    if (!confirmed) return;
    setDeleting(true);
    try {
      await api.deleteClient(selectedClient.id);
      setClients((prev) => prev.filter((c) => c.id !== selectedClient.id));
      setSelectedClientId(null);
      setClientFormMode("none");
    } finally {
      setDeleting(false);
    }
  }

  async function handleAddKeyword(text: string) {
    if (!selectedClientId) return;
    const keyword = await api.addKeyword(selectedClientId, text);
    setKeywords((prev) => [...prev, keyword]);
  }

  async function handleAddKeywordsBulk(texts: string[]) {
    if (!selectedClientId) return;
    const added = await api.addKeywordsBulk(selectedClientId, texts);
    setKeywords((prev) => [...prev, ...added]);
  }

  async function handleDeleteKeyword(id: string) {
    await api.deleteKeyword(id);
    setKeywords((prev) => prev.filter((k) => k.id !== id));
  }

  async function handleRunMonitoring() {
    if (!selectedClientId) return;
    setIsRunning(true);
    setError(null);
    setRunWarnings([]);
    try {
      const data = await api.runMonitoring(selectedClientId);
      const keywordMap = new Map(data.keywords.map((k) => [k.id, k]));
      const withKeyword = data.results.map((r) => ({
        ...r,
        keywords: { text: (r.keyword_id ? keywordMap.get(r.keyword_id)?.text : null) ?? r.keyword_text ?? "" },
      }));
      setResults(withKeyword);
      setNaverResults([]);
      setRuns((prev) => [data.run, ...prev]);
      setResultsFor(data.run.id);
      setSelectedRunId(data.run.id);
      // 실행하면서 채운 대표 검색어·검색량을 질문 목록에도 반영
      api.listKeywords(selectedClientId).then(setKeywords).catch(() => {});
      // 일부 제공자만 실패한 경우: 결과는 저장하되 무엇이 빠졌는지 반드시 알려야 합니다.
      setRunWarnings(data.warnings ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsRunning(false);
    }
  }

  async function handleSendReport() {
    if (!selectedClientId) return;
    setSendingReport(true);
    setReportMessage(null);
    try {
      const res = await api.sendReport(selectedClientId);
      setReportMessage({
        type: "ok",
        text: res.attached
          ? `${res.sentTo}로 리포트를 PDF로 첨부해 발송했습니다.`
          : `${res.sentTo}로 리포트를 발송했습니다 (PDF를 만들지 못해 본문에 실었습니다).`,
      });
    } catch (e) {
      setReportMessage({ type: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSendingReport(false);
    }
  }

  async function handleDownloadPdf() {
    if (!selectedClientId || !selectedClient) return;
    setDownloadingPdf(true);
    setReportMessage(null);

    try {
      await api.downloadReportPdf(selectedClientId, `${selectedClient.name}_AI노출리포트.pdf`);
    } catch (e) {
      setReportMessage({ type: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setDownloadingPdf(false);
    }
  }

  const { title, subtitle } = TAB_TITLE[tab];

  return (
    <div className="flex flex-1 h-screen overflow-hidden bg-background">
      <Sidebar
        clients={clients}
        selectedClientId={selectedClientId}
        onSelectClient={setSelectedClientId}
        onOpenCreateForm={() => setClientFormMode("create")}
        onOpenEditForm={() => setClientFormMode("edit")}
        onRunMonitoring={handleRunMonitoring}
        isRunning={isRunning}
        canRun={!!selectedClientId && !keywordsLoading && keywords.length > 0}
        tab={tab}
        onTabChange={setTab}
        username={me?.username ?? null}
        isAdmin={me?.isAdmin ?? false}
        onLogout={handleLogout}
      />

      <main className="flex-1 overflow-y-auto">
        {/* 카드를 두 줄로 나란히 놓을 수 있게 폭을 넓혔다(4xl → 6xl, 2026-12 디자인 정리) */}
        <div className="max-w-6xl mx-auto w-full px-8 py-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
              <p className="text-sm text-gray-500 mt-1">{subtitle}</p>
            </div>

            {selectedClientId && tab !== "usage" && tab !== "accounts" && tab !== "siteaudit" && (
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <div className="flex gap-2">
                  <button
                    className="flex items-center gap-1.5 text-xs font-medium text-gray-700 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50 whitespace-nowrap"
                    disabled={downloadingPdf}
                    onClick={handleDownloadPdf}
                  >
                    <IconDownload className="w-3.5 h-3.5 text-gray-400" />
                    {downloadingPdf ? "생성 중..." : "PDF 다운로드"}
                  </button>
                  <button
                    className="flex items-center gap-1.5 text-xs font-medium text-gray-700 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50 whitespace-nowrap"
                    disabled={sendingReport}
                    onClick={handleSendReport}
                  >
                    <IconMail className="w-3.5 h-3.5 text-gray-400" />
                    {sendingReport ? "발송 중..." : "리포트 발송"}
                  </button>
                </div>
                {reportMessage && (
                  <span className={`text-xs ${reportMessage.type === "ok" ? "text-green-600" : "text-red-500"}`}>
                    {reportMessage.text}
                  </span>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-2">
              {error}
            </div>
          )}

          {runWarnings.some((w) => w.startsWith("네이버")) && (
            <div className="mb-4 text-sm text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-4 py-3">
              <div className="font-medium mb-1">네이버 연동을 확인해 주세요</div>
              <ul className="list-disc pl-4 space-y-0.5 text-xs leading-relaxed">
                {runWarnings
                  .filter((w) => w.startsWith("네이버"))
                  .map((w) => (
                    <li key={w}>{w}</li>
                  ))}
              </ul>
              <div className="text-xs text-sky-700/80 mt-2">AI 노출 결과는 정상적으로 저장됐습니다.</div>
            </div>
          )}

          {runWarnings.some((w) => !w.startsWith("네이버")) && (
            <div className="mb-4 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
              <div className="font-medium mb-1">일부 AI 응답을 받지 못했습니다</div>
              <ul className="list-disc pl-4 space-y-0.5 text-xs leading-relaxed">
                {runWarnings.filter((w) => !w.startsWith("네이버")).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <div className="text-xs text-amber-600/80 mt-2">
                해당 제공자의 결과는 &lsquo;미노출&rsquo;이 아니라 &lsquo;확인 실패&rsquo;입니다. 노출률 계산에서
                실제보다 낮게 보일 수 있습니다.
              </div>
            </div>
          )}

          {tab === "usage" ? (
            <UsageDashboard usage={usage} />
          ) : tab === "accounts" ? (
            <AccountManagement clients={clients} currentUsername={me?.username ?? null} />
          ) : tab === "siteaudit" ? (
            <SiteAudit
              clientId={selectedClientId}
              savedClientName={selectedClient?.name ?? null}
              savedUrl={selectedClient?.website_url ?? null}
              client={selectedClient}
              onSaveUrl={selectedClient ? (url) => handleUpdateClientWebsiteUrl(selectedClient, url) : undefined}
            />
          ) : !selectedClientId ? (
            <div className="card flex flex-col items-center justify-center py-20 text-gray-400">
              <div className="font-medium text-gray-600">클라이언트를 선택해주세요</div>
              <div className="text-sm">왼쪽에서 클라이언트를 선택하거나 새로 추가하세요</div>
            </div>
          ) : (
            <>
              {tab === "status" && (
                <>
                  <div className="space-y-4 mb-4">
                    <SummaryCard
                      summary={summary?.for === selectedClientId ? summary.data : null}
                      clientName={selectedClient?.name ?? ""}
                      keywords={keywordsLoading ? [] : keywords}
                      onOpenCompetitors={() => setTab("competitors")}
                    />
                    <LocationCheckCard check={summary?.for === selectedClientId ? summary.data.locationCheck : null} />
                  </div>
                  <KeywordManager
                    clientId={selectedClientId}
                    keywords={keywords}
                    loading={keywordsLoading}
                    onAddKeyword={handleAddKeyword}
                    onAddKeywordsBulk={handleAddKeywordsBulk}
                    onDeleteKeyword={handleDeleteKeyword}
                  />
                  <ExposureStatus
                    clientName={selectedClient?.name ?? ""}
                    clientAliases={selectedClient?.aliases ?? []}
                    naverResults={naverResults}
                    clientType={selectedClient?.client_type ?? "hospital"}
                    results={results}
                    loading={resultsLoading}
                    runs={runs}
                    selectedRunId={selectedRunId}
                    onSelectRun={setSelectedRunId}
                    basisTallies={summary?.for === selectedClientId ? summary.data.keywords : undefined}
                    basisWeeks={summary?.for === selectedClientId ? Math.round(summary.data.windowDays / 7) : undefined}
                  />
                </>
              )}

              {tab === "competitors" && competitorsLoading && <LoadingBox label="경쟁 분석을 불러오는 중입니다" />}

              {tab === "competitors" && !competitorsLoading && (
                <CompetitorAnalysis
                  clientId={selectedClientId ?? ""}
                  clientName={selectedClient?.name ?? ""}
                  clientType={selectedClient?.client_type ?? "hospital"}
                  unexposed={competitorData.unexposed}
                  competitorFrequency={competitorData.competitorFrequency}
                  sourceFrequency={competitorData.sourceFrequency}
                  totalResults={competitorData.totalResults}
                  selfExposure={competitorData.selfExposure}
                  metrics={competitorData.metrics}
                  demand={competitorData.demand}
                  basis={competitorData.basis}
                  selfRegistry={competitorData.selfRegistry}
                />
              )}

              {tab === "brand" && selectedClient && <BrandCheck client={selectedClient} />}

              {tab === "hira" &&
                (selectedClient?.client_type === "business" ? (
                  <div className="card py-16 text-center text-sm text-gray-400">심평원 질병 통계는 병원 클라이언트에서만 볼 수 있습니다</div>
                ) : (
                  <DiseaseTrendCard
                    clientId={selectedClientId}
                    clientName={selectedClient?.name ?? ""}
                    onAddKeyword={handleAddKeyword}
                  />
                ))}

              {tab === "trends" &&
                (trendsLoading ? (
                  <LoadingBox label="추이를 불러오는 중입니다" />
                ) : (
                  <>
                    <TrendChart data={trends} />
                    {selectedClientId && <ReferenceReportsCard clientId={selectedClientId} />}
                  </>
                ))}
            </>
          )}
        </div>
      </main>

      {clientFormMode === "create" && (
        <Modal onClose={() => setClientFormMode("none")}>
          <NewClientForm onSubmit={handleCreateClient} onClose={() => setClientFormMode("none")} />
        </Modal>
      )}

      {clientFormMode === "edit" && selectedClient && (
        <Modal onClose={() => setClientFormMode("none")}>
          <NewClientForm
            client={selectedClient}
            onSubmit={handleUpdateClient}
            onClose={() => setClientFormMode("none")}
            onDelete={handleDeleteClient}
            deleting={deleting}
            canDelete={me?.isAdmin ?? false}
          />
        </Modal>
      )}
    </div>
  );
}
