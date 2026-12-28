import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@dev-mainsequence/command-center-sdk/controls";
import { createApiClient, type ApiTransport, type JobRunStatus, type JobRunAccepted } from "./api";

const terminal = new Set(["SUCCEEDED", "FAILED", "CANCELED", "CANCELLED", "TIMED_OUT", "ABORTED"]);

/** Monitor a submission without replaying its POST, even on a network failure. */
export function useJobRun(transport: ApiTransport, refresh: () => void) {
  const api = useMemo(() => createApiClient(transport), [transport]);
  const [accepted, setAccepted] = useState<(JobRunAccepted & { name: string }) | null>(null);
  const [status, setStatus] = useState<JobRunStatus | null>(null);
  const [error, setError] = useState("");
  const [revision, retry] = useState(0);
  const onComplete = useRef(refresh);
  useEffect(() => { onComplete.current = refresh; }, [refresh]);

  useEffect(() => {
    if (!accepted) return;
    const run = accepted;
    const controller = new AbortController();
    const interval = Math.max(250, run.poll_after_ms || 1000);
    const deadline = Date.now() + 10 * 60 * 1000;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        if (run.status_url !== "/v1/operations/job-runs/" + encodeURIComponent(run.job_run_uid)) {
          throw new Error("The API returned an unexpected run status path.");
        }
        const result = await api.get<JobRunStatus>(run.status_url, controller.signal);
        if (controller.signal.aborted) return;
        if (result.uid !== run.job_run_uid || (result.configuration_uid && result.configuration_uid !== run.configuration_uid)) {
          throw new Error("The response belongs to a different run.");
        }
        setStatus(result);
        if (terminal.has(result.status.toUpperCase())) onComplete.current();
        else if (Date.now() >= deadline) setError("Automatic checks paused after ten minutes.");
        else timer = setTimeout(check, interval);
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Run status unavailable.");
      }
    }
    timer = setTimeout(check, interval);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, accepted, revision]);

  const finished = status && terminal.has(status.status.toUpperCase());
  return {
    pending: Boolean(accepted && !finished),
    track(name: string, run: JobRunAccepted) {
      setError("");
      setStatus(null);
      setAccepted({ ...run, name });
    },
    panel: accepted && <section className="action-result" aria-live="polite">
      <div className="section-heading">
        <h3>{accepted.name} · {status?.status ?? `Accepted · ${accepted.status}`}</h3>
        {finished && <Button variant="secondary" onClick={() => setAccepted(null)}>Dismiss</Button>}
      </div>
      {!status && !error && <p>Waiting for the first status update.</p>}
      {status?.execution_end && <p>Finished {new Date(status.execution_end).toLocaleString()}</p>}
      {status?.error && <p role="alert">{status.error.message}</p>}
      {error && <p role="alert">{error} <Button variant="secondary" onClick={() => {
        setError(""); retry(value => value + 1);
      }}>Check status</Button></p>}
    </section>,
  };
}
