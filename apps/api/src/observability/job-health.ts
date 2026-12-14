import { Injectable } from '@nestjs/common';
import { scrubString } from './scrub.js';

/**
 * In-process job health (T11.07): last success/failure per
 * maintenance job, recorded by `JobsService` around every run.
 *
 * There is deliberately no job-runs table: the durable record of a
 * job's work is the work itself (rows flipped, audit entries) plus
 * the structured log line, and a runs table would need retention
 * and a writer on the hot path of 15-second jobs. What alerting
 * needs is only "is a job currently broken", which is process
 * state on the single `RUN_JOBS=true` instance — exactly where the
 * alert evaluation job runs. A restart clears it; the first run of
 * each job after boot (staggered inside ~12 minutes) repopulates
 * it, and a job that fails on that first run alerts again.
 */
export interface JobHealthEntry {
  job: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  /** Scrubbed failure message; null when the latest run succeeded. */
  lastFailureMessage: string | null;
  consecutiveFailures: number;
}

@Injectable()
export class JobHealthRegistry {
  private readonly entries = new Map<string, JobHealthEntry>();

  recordSuccess(job: string, atMs: number = Date.now()): void {
    const entry = this.entry(job);
    entry.lastSuccessAt = new Date(atMs).toISOString();
    entry.consecutiveFailures = 0;
    entry.lastFailureMessage = null;
  }

  recordFailure(job: string, error: unknown, atMs: number = Date.now()): void {
    const entry = this.entry(job);
    entry.lastFailureAt = new Date(atMs).toISOString();
    entry.lastFailureMessage = scrubString(
      error instanceof Error ? error.message : String(error),
    ).slice(0, 500);
    entry.consecutiveFailures += 1;
  }

  /** Jobs whose latest recorded run failed (not since succeeded). */
  unresolvedFailures(): Array<{ job: string; failedAt: string; message: string }> {
    return [...this.entries.values()]
      .filter(
        (entry) =>
          entry.consecutiveFailures > 0 &&
          entry.lastFailureAt !== null &&
          entry.lastFailureMessage !== null,
      )
      .map((entry) => ({
        job: entry.job,
        failedAt: entry.lastFailureAt as string,
        message: entry.lastFailureMessage as string,
      }));
  }

  snapshot(): JobHealthEntry[] {
    return [...this.entries.values()].sort((a, b) => a.job.localeCompare(b.job));
  }

  private entry(job: string): JobHealthEntry {
    let entry = this.entries.get(job);
    if (!entry) {
      entry = {
        job,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastFailureMessage: null,
        consecutiveFailures: 0,
      };
      this.entries.set(job, entry);
    }
    return entry;
  }
}
