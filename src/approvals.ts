/** Las propuestas que esperan una decisión. Las usan Control y la Oficina. */
import { check, db } from "./db.ts";
import type { Approval } from "./types.ts";

export const APPROVAL_COLUMNS =
  "id, agent_id, action_type, title, summary, payload, evidence, risk_level, qa_status, qa_report, status, expires_at, decided_at, execution_status, execution_result, created_at, agents(name)";

export async function loadPending(workspaceId: string): Promise<Approval[]> {
  const { data, error } = await db
    .from("approvals")
    .select(APPROVAL_COLUMNS)
    .eq("workspace_id", workspaceId)
    .eq("status", "pending")
    .eq("qa_status", "passed")
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order("created_at")
    .limit(100)
    .returns<Approval[]>();
  check(error);
  return data ?? [];
}
