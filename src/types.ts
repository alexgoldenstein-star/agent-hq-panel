export type Role = "owner" | "admin" | "operator" | "viewer";

export interface BrandKit {
  logo_url?: string | null;
  primary_color?: string | null;
  accent_color?: string | null;
  tone?: string | null;
  [other: string]: unknown;
}

export interface Workspace {
  id: string;
  slug: string;
  name: string;
  industry: string | null;
  home_market: string | null;
  currency: string;
  locale: string;
  timezone: string;
  brand_kit: BrandKit;
  qa_policy: Record<string, unknown>;
}

export interface QaCheck {
  rule: string;
  result: "pass" | "warn" | "block";
  detail: string;
}

export interface Approval {
  id: string;
  agent_id: string | null;
  action_type: string;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  evidence: { label: string; detail: string }[];
  risk_level: "low" | "medium" | "high";
  qa_status: "pending" | "passed" | "blocked";
  qa_report: { checks: QaCheck[] } | null;
  status: "pending" | "approved" | "rejected" | "cancelled" | "expired";
  expires_at: string | null;
  decided_at: string | null;
  execution_status: "not_started" | "queued" | "executing" | "executed" | "failed";
  execution_result: { error?: string; detail?: string; simulated?: boolean } | null;
  created_at: string;
  agents: { name: string } | null;
}

export interface Run {
  id: string;
  status: string;
  current_step: string | null;
  started_at: string | null;
  agents: { name: string } | null;
}

export interface Asset {
  id: string;
  title: string;
  script: string | null;
  caption: string | null;
  platforms: string[];
  status: "draft" | "script_ready" | "rendering" | "rendered" | "scheduled" | "publishing" | "published" | "failed";
  media_url: string | null;
  external_posts: Record<string, { url: string | null }>;
  error_message: string | null;
  is_mock: boolean;
}
