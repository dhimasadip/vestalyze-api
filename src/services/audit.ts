import { db } from '../db/client.js';
import { auditLog } from '../db/schema/audit-log.js';

export interface AuditEvent {
  userId?: string | null;
  actorIp?: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  before?: unknown;
  after?: unknown;
}

export async function recordAudit(event: AuditEvent): Promise<void> {
  await db.insert(auditLog).values({
    userId: event.userId ?? null,
    actorIp: event.actorIp ?? null,
    action: event.action,
    resourceType: event.resourceType ?? null,
    resourceId: event.resourceId ?? null,
    before: event.before ?? null,
    after: event.after ?? null,
  });
}
