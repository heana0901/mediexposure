import type {
  Client,
  ClientInput,
  Keyword,
  MonitoringRun,
  MonitoringResult,
  TrendPoint,
  UsageSummary,
  SelfExposure,
  VisibilityMetrics,
  CompetitorFrequencyEntry,
  SourceFrequencyEntry,
  AppUser,
  ContentPlan,
  AppUserInput,
  SiteAuditHistoryEntry,
  DemandSummary,
  KeywordIdea,
  NaverResult,
  RegistryInfo,
  DiseaseTrendSummary,
  ReferenceReport,
  ClientSummary,
  BrandCheckState,
  RivalReasons,
} from "./types";
import type { Basis } from "./basis";
import type { SiteComparisonResult } from "./diagnose-shared";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      window.location.href = "/login";
    }
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `요청 실패 (${res.status})`);
  }
  return res.json();
}

export const api = {
  getMe: () => fetch("/api/auth/me").then((r) => json<{ username: string; isAdmin: boolean }>(r)),

  logout: () => fetch("/api/auth/logout", { method: "POST" }).then((r) => json<{ ok: true }>(r)),

  listClients: () => fetch("/api/clients").then((r) => json<Client[]>(r)),

  createClient: (input: ClientInput) =>
    fetch("/api/clients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }).then((r) => json<Client>(r)),

  updateClient: (id: string, input: ClientInput) =>
    fetch(`/api/clients/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }).then((r) => json<Client>(r)),

  deleteClient: (id: string) =>
    fetch(`/api/clients/${id}`, { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),

  listKeywords: (clientId: string) =>
    fetch(`/api/clients/${clientId}/keywords`).then((r) => json<Keyword[]>(r)),

  addKeyword: (clientId: string, text: string) =>
    fetch(`/api/clients/${clientId}/keywords`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }).then((r) => json<Keyword>(r)),

  addKeywordsBulk: (clientId: string, texts: string[]) =>
    fetch(`/api/clients/${clientId}/keywords`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts }),
    }).then((r) => json<Keyword[]>(r)),

  deleteKeyword: (id: string) =>
    fetch(`/api/keywords/${id}`, { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),

  runMonitoring: (clientId: string) =>
    fetch("/api/monitor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId }),
    }).then((r) =>
      json<{ run: MonitoringRun; results: MonitoringResult[]; keywords: Keyword[]; warnings?: string[] }>(r)
    ),

  listRuns: (clientId: string) =>
    fetch(`/api/runs?clientId=${clientId}`).then((r) => json<MonitoringRun[]>(r)),

  getRun: (runId: string) =>
    fetch(`/api/runs/${runId}`).then((r) =>
      json<{
        run: MonitoringRun;
        results: (MonitoringResult & { keywords: { text: string } })[];
        naver?: NaverResult[];
      }>(r)
    ),

  getCompetitorAnalysis: (clientId: string) =>
    fetch(`/api/competitors?clientId=${clientId}`).then((r) =>
      json<{
        unexposed: (MonitoringResult & { keywords: { text: string } })[];
        competitorFrequency: CompetitorFrequencyEntry[];
        selfRegistry?: RegistryInfo | null;
        sourceFrequency: SourceFrequencyEntry[];
        totalResults: number;
        selfExposure: SelfExposure;
        metrics: VisibilityMetrics;
        demand?: DemandSummary;
        basis?: Basis | null;
      }>(r)
    ),

  getSummary: (clientId: string) =>
    fetch(`/api/summary?clientId=${clientId}`).then((r) => json<ClientSummary>(r)),

  getRivalReasons: (clientId: string) =>
    fetch(`/api/rival-reasons?clientId=${clientId}`).then((r) => json<RivalReasons>(r)),

  getBrandCheck: (clientId: string) =>
    fetch(`/api/brand-check?clientId=${clientId}`).then((r) => json<BrandCheckState>(r)),

  /** 병원 이름 질문을 AI에 묻는다(1~2분, AI 호출 비용이 든다) */
  runBrandCheck: (clientId: string) =>
    fetch("/api/brand-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId }),
    }).then((r) => json<BrandCheckState>(r)),

  getReferenceReports: (clientId: string) =>
    fetch(`/api/reference-reports?clientId=${clientId}`).then((r) => json<{ reports: ReferenceReport[] }>(r)),

  getDiseaseTrends: (clientId: string) =>
    fetch(`/api/disease-trends?clientId=${clientId}`).then((r) => json<DiseaseTrendSummary>(r)),

  getKeywordMonthly: (clientId: string, keyword: string, volume: number) =>
    fetch(
      `/api/disease-trends/monthly?clientId=${clientId}&keyword=${encodeURIComponent(keyword)}&volume=${volume}`
    ).then((r) => json<{ monthly: { month: string; count: number }[] | null; note: string | null }>(r)),

  setDiseaseCode: (clientId: string, keywordId: string, code: string) =>
    fetch(`/api/disease-trends?clientId=${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywordId, code }),
    }).then((r) => json<{ ok: true; code: string; name: string | null }>(r)),

  analyzeResult: (id: string) =>
    fetch(`/api/results/${id}/analyze`, { method: "POST" }).then((r) => json<MonitoringResult>(r)),

  getContentPlan: (clientId: string) =>
    fetch(`/api/clients/${clientId}/content-plan`).then((r) => json<ContentPlan>(r)),

  getTrends: (clientId: string) =>
    fetch(`/api/trends?clientId=${clientId}`).then((r) => json<TrendPoint[]>(r)),

  getUsage: (clientId?: string) =>
    fetch(`/api/usage${clientId ? `?clientId=${clientId}` : ""}`).then((r) => json<UsageSummary>(r)),

  listUsers: () => fetch("/api/admin/users").then((r) => json<AppUser[]>(r)),

  createUser: (input: AppUserInput) =>
    fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }).then((r) => json<{ id: string; username: string; isAdmin: boolean }>(r)),

  deleteUser: (id: string) =>
    fetch(`/api/admin/users/${id}`, { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),

  updateUserClients: (id: string, clientIds: string[]) =>
    fetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientIds }),
    }).then((r) => json<{ ok: true }>(r)),

  sendReport: (clientId: string) =>
    fetch("/api/reports/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId }),
    }).then((r) => json<{ ok: true; sentTo: string; attached: boolean; pdfError: string | null }>(r)),

  /** 메일에 첨부하는 것과 같은 리포트 PDF를 내려받는다 */
  downloadReportPdf: async (clientId: string, fallbackName: string) => {
    const res = await fetch(`/api/reports/pdf?clientId=${clientId}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error ?? `PDF를 만들지 못했습니다 (${res.status})`);
    }
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/)?.[1];
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = encoded ? decodeURIComponent(encoded) : fallbackName;
    a.click();
    URL.revokeObjectURL(url);
  },

  /** 체크가 끝나면 리포트 자동 발송 여부와 리포트에 넣을 항목 */
  updateAutoReport: (clientId: string, enabled: boolean, sections: string[]) =>
    fetch(`/api/clients/${clientId}/auto-report`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled, sections }),
    }).then((r) => json<{ id: string; auto_report_enabled: boolean; report_sections: string[] }>(r)),

  updateMonitorInterval: (clientId: string, intervalDays: number | null) =>
    fetch(`/api/clients/${clientId}/monitor-schedule`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intervalDays }),
    }).then((r) => json<{ id: string; monitor_interval_days: number | null }>(r)),

  runSiteAudit: (urls: string[], clientId?: string) =>
    fetch("/api/site-audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls, clientId }),
    }).then((r) => json<SiteComparisonResult>(r)),

  getKeywordIdeas: (clientId: string, seeds?: string) =>
    fetch(
      `/api/clients/${clientId}/keyword-ideas${seeds ? `?seeds=${encodeURIComponent(seeds)}` : ""}`
    ).then((r) => json<{ seeds: string[]; ideas: KeywordIdea[] }>(r)),

  getSiteAuditHistory: (clientId: string) =>
    fetch(`/api/site-audit/history?clientId=${clientId}`).then((r) => json<SiteAuditHistoryEntry[]>(r)),

  getLatestSiteAudit: (clientId: string) =>
    fetch(`/api/site-audit?clientId=${clientId}`).then((r) =>
      json<{ urls: string[]; result: SiteComparisonResult; created_at: string } | null>(r)
    ),
};
