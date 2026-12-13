// Self-model inspector: what arm D believes about the hidden rules, how its
// forecasts compare with what really happened, and whether its stated
// confidence can be trusted.
import { useMemo, useState } from "react";
import { useLab, useRunData } from "../data";
import { accuracy, actText, brier, forecastsOf, parseKey, runInfo } from "../derive";
import { f2, pct } from "../format";
import BeliefHeatmap, { CompetenceBars } from "../components/BeliefHeatmap";
import { Calibration, LineChart, rolling } from "../components/Charts";
import { IconKey } from "../components/TypeIcon";
import RunPicker from "../components/RunPicker";
import { NoRun, NoStudy } from "./common";

export default function SelfView() {
  const { study, studyId, runId, arm } = useLab();
  if (!study) return <NoStudy />;
  return (
    <section>
      <div className="head">
        <div>
          <h1>Self-model inspector</h1>
          <p className="sub">What arm D believes about the hidden rules, how well its forecasts match reality, and whether its confidence can be trusted.</p>
        </div>
      </div>
      <div className="bar">
        <RunPicker arms={["D"]} />
      </div>
      {!runId ? <NoRun /> : arm !== "D" ? (
        <div className="empty">Only arm D keeps a self-model. Choose arm D above.</div>
      ) : (
        <Inspector key={`${studyId}/${runId}`} />
      )}
    </section>
  );
}

function Inspector() {
  const { studyId, runId } = useLab();
  const data = useRunData(studyId, runId);
  const info = useMemo(() => runInfo(data.events, data.world), [data.events, data.world]);
  const fc = useMemo(() => forecastsOf(data.events), [data.events]);
  const [snapAt, setSnapAt] = useState<number | null>(null);
  if (data.loading) return <p className="small">Loading run {runId}…</p>;

  const snaps = data.snapshots;
  const snap = snaps.length ? snaps[Math.min(snapAt ?? snaps.length - 1, snaps.length - 1)] : null;
  const rules = info.world?.rules;
  let agree = 0;
  let tried = 0;
  if (snap && rules) {
    for (const f of snap.fuse) {
      if (!f.n) continue;
      const truth = rules.fuse.find((r) => Math.min(r.a, r.b) === f.a && Math.max(r.a, r.b) === f.b);
      if (!truth) continue;
      tried++;
      if ((f.p_works >= 0.5) === truth.works) agree++;
    }
  }
  const wrong = fc.filter((f) => (f.p >= 0.5) !== (f.y === 1));
  const revisions = fc.filter((f) => f.revision);
  const toward = revisions.filter((f) => f.revision.moved_toward_truth).length;

  return (
    <>
      {info.world && <IconKey types={info.world.rules.types} />}
      <div className="kpis">
        <div className="kpi">
          <b>{fc.length}</b>
          <span>Forecasts checked against reality</span>
        </div>
        <div className="kpi">
          <b>{fc.length ? pct(accuracy(fc)) : "–"}</b>
          <span>Forecast accuracy</span>
        </div>
        <div className="kpi">
          <b>{fc.length ? f2(brier(fc)) : "–"}</b>
          <span>Brier score (.25 = no knowledge)</span>
        </div>
        <div className="kpi">
          <b>{tried ? `${agree} / ${tried}` : "–"}</b>
          <span>Tried type pairs where belief matches the hidden rule</span>
        </div>
        <div className="kpi">
          <b>{revisions.length ? `${toward} / ${revisions.length}` : "–"}</b>
          <span>Wrong forecasts whose belief moved toward the truth</span>
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Beliefs, with the hidden truth</h3>
          {snap ? (
            <>
              {snaps.length > 1 && (
                <label className="f" style={{ marginBottom: 8, display: "flex" }}>
                  After task {snap.task_index + 1}
                  <input className="wide" type="range" min={0} max={snaps.length - 1} value={snapAt ?? snaps.length - 1} onChange={(e) => setSnapAt(Number(e.target.value))} />
                </label>
              )}
              <BeliefHeatmap snapshot={snap} rules={rules} />
              <h3 style={{ marginTop: 12 }}>Competence by task family</h3>
              <CompetenceBars snapshot={snap} />
            </>
          ) : (
            <p className="small">The first snapshot is saved when task 1 finishes.</p>
          )}
        </div>
        <div className="card">
          <h3>Forecast accuracy over time (rolling 20)</h3>
          {fc.length >= 5 ? (
            <LineChart
              label="Rolling share of right forecasts across the run"
              series={[{ points: rolling(fc), color: "var(--u)", width: 2 }]}
              yMax={1}
              yTicks={[0, 0.5, 1]}
              xLabel={`${fc.length} forecasts`}
            />
          ) : (
            <p className="small">Needs at least 5 checked forecasts.</p>
          )}
        </div>
        <div className="card">
          <h3>Calibration: stated confidence against real success</h3>
          {fc.length ? <Calibration forecasts={fc} label="Reliability diagram of stated probability against observed frequency" /> : <p className="small">No forecasts yet.</p>}
          <div className="small">Points on the dashed line mean the agent's confidence can be trusted. Bigger points hold more forecasts.</div>
        </div>
        <div className="card">
          <h3>Latest forecasts</h3>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th className="n">Task</th>
                  <th>Action</th>
                  <th className="n">p(works)</th>
                  <th>Actual</th>
                </tr>
              </thead>
              <tbody>
                {fc
                  .slice(-10)
                  .reverse()
                  .map((f, i) => {
                    const a = parseKey(f.key);
                    return (
                      <tr key={i}>
                        <td className="n">
                          {f.task + 1}·{f.step}
                        </td>
                        <td>
                          <code>{actText(a.op, a.inputs, info.names)}</code>
                        </td>
                        <td className="n">{f2(f.p)}</td>
                        <td>
                          {f.y ? <span className="res-ok">works</span> : <span className="res-no">nothing</span>}
                          {(f.p >= 0.5) !== (f.y === 1) && " · surprise"}
                        </td>
                      </tr>
                    );
                  })}
                {!fc.length && (
                  <tr>
                    <td colSpan={4} className="small">
                      No forecasts yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card mt">
        <h3>Belief revisions after wrong forecasts ({wrong.length} wrong so far)</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th className="n">Task</th>
                <th>Action</th>
                <th className="n">Said</th>
                <th>Happened</th>
                <th className="n">Belief before → after</th>
                <th>Toward the truth?</th>
              </tr>
            </thead>
            <tbody>
              {revisions
                .slice(-12)
                .reverse()
                .map((f, i) => {
                  const a = parseKey(f.key);
                  return (
                    <tr key={i}>
                      <td className="n">
                        {f.task + 1}·{f.step}
                      </td>
                      <td>
                        <code>{actText(a.op, a.inputs, info.names)}</code>
                      </td>
                      <td className="n">{f2(f.p)}</td>
                      <td>{f.y ? <span className="res-ok">works</span> : <span className="res-no">nothing</span>}</td>
                      <td className="n">
                        {f2(f.revision.belief_before)} → {f2(f.revision.belief_after)}
                      </td>
                      <td>{f.revision.moved_toward_truth ? <span className="res-ok">yes</span> : <span className="res-no">no</span>}</td>
                    </tr>
                  );
                })}
              {!revisions.length && (
                <tr>
                  <td colSpan={6} className="small">
                    No wrong forecasts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
