import { useEffect, useMemo, useState } from 'react';
import {
  getAuditLogs,
  getPhilippineToday,
  msUntilManilaMidnight,
  pendingAuditWrites,
  subscribeAudit,
  summarizeAuditDay,
  verifyAuditChain,
  filterAuditLogs,
  type AuditDaySummary,
  type AuditIntegrity,
  type AuditLogEntry,
} from '../../utils/auditStore';

export interface AuditLive {
  /** Today in Asia/Manila (YYYY-MM-DD). Rolls over at Manila midnight; nothing is deleted. */
  today: string;
  /** Today's records, newest first. */
  todayLogs: AuditLogEntry[];
  summary: AuditDaySummary;
  integrity: AuditIntegrity;
  totalInChain: number;
  /** Records that could not be written to browser storage yet (storage full or blocked). */
  unsavedWrites: number;
  /** Bumps on every audit change and on every day roll-over; use as an effect dependency to re-query. */
  version: number;
}

/**
 * Live view of one company's audit chain: updates when an event is recorded in this tab, in another tab,
 * when the window regains focus, and when Manila midnight passes.
 */
export function useAuditLive(tenantId: string): AuditLive {
  const [version, setVersion] = useState(0);
  const [today, setToday] = useState(() => getPhilippineToday());

  useEffect(() => {
    const refresh = () => {
      setToday(getPhilippineToday());
      setVersion((v) => v + 1);
    };
    const off = subscribeAudit(refresh);
    // Timers are throttled in background tabs, so focus/visibility (subscribeAudit) also re-check the day.
    let timer: ReturnType<typeof setTimeout>;
    const armMidnight = () => {
      timer = setTimeout(() => { refresh(); armMidnight(); }, msUntilManilaMidnight() + 500);
    };
    armMidnight();
    return () => { off(); clearTimeout(timer); };
  }, [tenantId]);

  return useMemo(() => {
    const logs = tenantId ? getAuditLogs(tenantId) : [];
    return {
      today,
      todayLogs: filterAuditLogs(logs, { dateFrom: today, dateTo: today }).reverse(),
      summary: summarizeAuditDay(logs, today),
      integrity: verifyAuditChain(logs),
      totalInChain: logs.length,
      unsavedWrites: pendingAuditWrites(),
      version,
    };
    // version is the change signal; the chain itself lives in storage.
  }, [tenantId, today, version]);
}
