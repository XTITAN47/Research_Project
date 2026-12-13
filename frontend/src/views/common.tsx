// Placeholders shown when there is nothing to draw yet.
import { useLab } from "../data";

export function NoStudy() {
  const { error, studies } = useLab();
  if (error) return <div className="err">{error}</div>;
  if (!studies.length)
    return (
      <div className="empty">
        No studies yet. Start one on the <a href="#experiments">Experiments</a> page, or from a terminal with <code>grounded-agent run</code>.
      </div>
    );
  return <p className="small">Loading study…</p>;
}

export function NoRun() {
  return <div className="empty">This study has no runs yet. They appear here as soon as the first one starts.</div>;
}

export function NoResults({ what }: { what: string }) {
  const { study, resultsError, reanalyze } = useLab();
  const finished = study?.runs_detail.filter((r) => r.status === "finished").length ?? 0;
  return (
    <div className="empty">
      {resultsError ? <div className="err">{resultsError}</div> : null}
      {finished
        ? `${what} are computed from finished runs.`
        : `${what} appear once the first run of this study finishes. Runs that are still going show up on Live run.`}{" "}
      {finished > 0 && (
        <button className="b" type="button" onClick={() => reanalyze().catch(() => undefined)}>
          Analyse now
        </button>
      )}
    </div>
  );
}
