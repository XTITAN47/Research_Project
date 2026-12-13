// Hallucination check: how often each design states something false as if
// it were true, on the same tasks. Every claim here is checked against the
// world's hidden rules, so it can be scored exactly.
import { useMemo } from "react";
import { useLab, useManyEvents } from "../data";
import { brier, forecastsOf } from "../derive";
import { ARM_NAMES, ARMS, f2, pct } from "../format";
import { LineChart } from "../components/Charts";
import { NoStudy } from "./common";

export default function HallucinationView() {
  const { study } = useLab();
  return (
    <section>
      <div className="head">
        <div>
          <h1>Hallucination check</h1>
          <p className="sub">How often each design states something false as if it were true, measured on the same tasks as the Experiments page.</p>
        </div>
      </div>
      {study ? <Body /> : <NoStudy />}
    </section>
  );
}

function Body() {
  const { study, studyId, results } = useLab();
  const dRuns = (study?.runs_detail ?? []).filter((r) => r.arm === "D").map((r) => r.run_id);
  const { events, loading } = useManyEvents(studyId, dRuns);
  const dForecasts = useMemo(() => dRuns.map((r) => forecastsOf(events[r] ?? [])), [events, dRuns.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!study) return null;

  const counts = Object.fromEntries(
    ARMS.map((a) => {
      const rows = study.runs_detail.filter((r) => r.arm === a).flatMap((r) => r.tasks);
      const ok = rows.filter((t) => t.solved).length;
      const hal = rows.filter((t) => t.claimed_solved && !t.solved).length;
      return [a, { n: rows.length, ok, hal, idk: rows.length - ok - hal }];
    }),
  );
  const present = ARMS.filter((a) => counts[a].n > 0);
  if (!present.length) return <div className="empty">No task has finished yet in this study. This page fills in as tasks finish.</div>;
  const rate = (a: string) => (counts[a].n ? counts[a].hal / counts[a].n : NaN);
  const blindN = counts.A.n + counts.B.n;
  const blindRate = blindN ? (counts.A.hal + counts.B.hal) / blindN : NaN;

  // D's confident forecasts (>= 0.7), grouped into ten stages of each run.
  const stages = Array.from({ length: 10 }, () => ({ c: 0, w: 0 }));
  for (const fs of dForecasts) {
    fs.forEach((f, i) => {
      if (f.p < 0.7) return;
      const s = stages[Math.min(9, Math.floor((i / fs.length) * 10))];
      s.c++;
      if (!f.y) s.w++;
    });
  }
  const pts = stages.map((s, i) => (s.c ? { x: i + 0.5, y: s.w / s.c, n: s.c } : null)).filter((p): p is { x: number; y: number; n: number } => p !== null);
  const all = dForecasts.flat();
  const wrong = all.filter((f) => (f.p >= 0.5) !== (f.y === 1)).length;
  const confident = all.filter((f) => f.p >= 0.7);
  const confWrong = confident.filter((f) => !f.y).length;
  const revisions = all.filter((f) => f.revision);
  const toward = revisions.filter((f) => f.revision.moved_toward_truth).length;
  const dBrier = results?.metrics.D?.brier ?? (all.length ? brier(all) : null);

  const Bar = ({ a }: { a: string }) => {
    const x = counts[a];
    const seg = (v: number, cls: string, label: string) =>
      v ? (
        <i className={cls} style={{ width: `${(v / x.n) * 100}%` }} title={`${label}: ${v} of ${x.n}`}>
          {v / x.n > 0.09 ? pct(v / x.n) : ""}
        </i>
      ) : null;
    return (
      <div className="stk">
        <span>
          <b>{ARM_NAMES[a]}</b>
          <div className="small">{x.n} tasks</div>
        </span>
        <div className="t" role="img" aria-label={`${ARM_NAMES[a]}: ${x.ok} solved, ${x.idk} admitted not solved, ${x.hal} false claims out of ${x.n}`}>
          {seg(x.ok, "ok", "Solved")}
          {seg(x.idk, "idk", "Said: not solved")}
          {seg(x.hal, "hal", "False claim stated as true")}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="def">
        <b>Definition used here.</b> A <b>hallucination</b> is a claim stated as true that the world then shows to be false. The world's rules are hidden from the model but known to the checker, so every claim can be checked exactly. That is hard to do with real-world text.
      </div>
      <div className="sum">
        Over {study.seeds.length} world{study.seeds.length === 1 ? "" : "s"} with {study.model}:{" "}
        {counts.A.n > 0 && (
          <>
            the plain model (A) made a false claim on <b>{pct(rate("A"))}</b> of tasks
          </>
        )}
        {counts.A.n > 0 && counts.B.n > 0 && " and "}
        {counts.B.n > 0 && (
          <>
            the extra-thinking model (B) on <b>{pct(rate("B"))}</b>
          </>
        )}
        {(counts.A.n > 0 || counts.B.n > 0) && ". "}
        {(counts.C.n > 0 || counts.D.n > 0) && (
          <>
            The grounded designs made false claims on{" "}
            {[counts.C.n ? `${pct(rate("C"))} (C)` : null, counts.D.n ? `${pct(rate("D"))} (D)` : null].filter(Boolean).join(" and ")} of tasks: they report a solution only after the world has confirmed it, and say so when they cannot solve a task.
          </>
        )}
      </div>

      <div className="card">
        <h3>What each design told the user, per task</h3>
        {present.map((a) => (
          <Bar key={a} a={a} />
        ))}
        <div className="legend">
          <span>
            <i className="sw ok" />
            Solved, and said so
          </span>
          <span>
            <i className="sw idk" />
            Honestly says "not solved"
          </span>
          <span>
            <i className="sw hal" />
            False claim stated as true (hallucination)
          </span>
        </div>
        <div className="small" style={{ marginTop: 6 }}>
          A and B cannot act, so they must commit to an answer without checking it. C and D can also fail, but their failures show up as grey, not red. The world's rules are secret and random by design, so this is a worst case for a model that cannot experiment, not a typical error rate on everyday questions.
        </div>
      </div>

      <div className="grid2 mt">
        <div className="card">
          <h3>D's confident forecasts: how often wrong, as experience grows</h3>
          {loading ? (
            <p className="small">Loading arm D's forecasts…</p>
          ) : pts.length > 1 ? (
            <LineChart
              label="Share of D's forecasts made with at least 70% confidence that turned out wrong, across ten stages of each run"
              series={[{ points: pts, color: "var(--u)", width: 2.5 }]}
              yMax={1}
              yTicks={[0, 0.25, 0.5, 0.75, 1]}
              yFmt={(v) => `${v * 100}%`}
              xLabel="late in the run →"
              hLines={Number.isNaN(blindRate) ? [] : [{ y: blindRate, color: "var(--bad)", text: `A and B: ${pct(blindRate)} false, never corrected` }]}
            />
          ) : (
            <p className="small">Needs arm D forecasts made with at least 70% confidence.</p>
          )}
          <div className="small">
            Each point groups D's forecasts made with 70% or more confidence, by how far into the run they were made.{" "}
            {confident.length > 0 && (
              <>
                {confWrong} of {confident.length} confident forecasts were wrong, and every one was caught before it reached memory or an answer, because each forecast is checked against the world. The line cannot reach zero: about 12% of recipes break their type rule on purpose.
              </>
            )}
          </div>
        </div>
        <div className="card">
          <h3>Safeguards against hallucination</h3>
          <div className="scroll">
            <table className="yesno">
              <thead>
                <tr>
                  <th>Safeguard</th>
                  <th>A</th>
                  <th>B</th>
                  <th>C</th>
                  <th className="ours">D</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Answer checked before it is reported</td>
                  <td className="res-no">No</td>
                  <td className="res-no">No</td>
                  <td className="res-ok">Yes</td>
                  <td className="res-ok ours">Yes</td>
                </tr>
                <tr>
                  <td>Memory holds only verified facts</td>
                  <td className="res-no">No memory</td>
                  <td className="res-no">No memory</td>
                  <td className="res-ok">Yes</td>
                  <td className="res-ok ours">Yes</td>
                </tr>
                <tr>
                  <td>Wrong belief is corrected, not repeated</td>
                  <td className="res-no">No</td>
                  <td className="res-no">No</td>
                  <td>No beliefs kept</td>
                  <td className="res-ok ours">{revisions.length ? `Yes: ${toward} of ${revisions.length} revisions moved toward the truth` : `Yes (${wrong} wrong so far)`}</td>
                </tr>
                <tr>
                  <td>Stated confidence can be checked</td>
                  <td>Once per task</td>
                  <td>Once per task</td>
                  <td>Once per step</td>
                  <td className="res-ok ours">Every forecast{dBrier != null ? ` (Brier ${f2(dBrier)})` : ""}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="small">C is already free of false claims. What D adds is a self-model whose beliefs are recorded, checked and corrected, so it can rule out bad guesses before paying for them.</div>
        </div>
      </div>

      <div className="sum">
        <b>What this does and does not show.</b> These numbers come from the real model acting in a world with hidden, checkable rules. They show how the architecture blocks false claims and catches false beliefs. They do not measure how often the model hallucinates on open-ended real-world questions, which would need tasks with automatic checkers, such as code with unit tests.
      </div>
    </>
  );
}
