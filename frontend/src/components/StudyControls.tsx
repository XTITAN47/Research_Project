// Start, stop and resume studies from the dashboard. Only a study started
// from this dashboard can be stopped here; one started with
// `grounded-agent run` in a terminal is stopped with Ctrl+C there.
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { useLab } from "../data";
import { ARM_NAMES, ARMS } from "../format";

const CONFIGS = [
  { path: "config/pilot.yaml", label: "Pilot (few tasks, short budget)" },
  { path: "config/experiment.yaml", label: "Full (24 tasks per world)" },
];

export default function StudyControls() {
  const { health, active, study, studyId, setStudyId, refresh } = useLab();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const running = !!active?.running;
  const runningHere = running && active?.study_id === studyId;
  const total = study ? study.seeds.length * study.arms.length : 0;
  const finished = study ? study.runs_detail.filter((r) => r.status === "finished").length : 0;
  const canResume = !!study && !running && !study.active && finished < total;
  const currentRun = runningHere ? study?.runs_detail.find((r) => r.status === "running")?.run_id : undefined;
  // The lab polls every 5 s; while a stop is on its way, check every second
  // so the buttons change as soon as it has gone through.
  useEffect(() => {
    if (!active?.stopping) return;
    const t = setInterval(refresh, 1000);
    return () => clearInterval(t);
  }, [active?.stopping, refresh]);

  const lastLine = active?.log.filter((l) => !l.startsWith("Traceback")).slice(-1)[0];

  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      refresh();
    } catch (e: any) {
      setErr(String(e.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const stopNow = () => {
    const which = currentRun ? `Run ${currentRun}` : "The run in progress";
    if (!window.confirm(`Stop now?\n\n${which} is thrown away and starts again from its first task when you resume. Runs that already finished are kept.`)) return;
    act(() => api.stop("now"));
  };

  return (
    <div className="card ctl">
      <h3>Study controls</h3>
      <div className="row">
        <span className="grow">
          {running ? (
            <>
              {active?.stopping ? <span className="pill bad">stopping</span> : <span className="pill live">running</span>} <b>{active?.study_id}</b>
              {currentRun && <> · now on run {currentRun}</>}
              {active?.stopping === "after_run" && <> · will stop when this run finishes</>}
              {active?.stopping === "now" && <> · stopping at the next model call</>}
              {lastLine && <div className="small">{lastLine}</div>}
            </>
          ) : active?.study_id && (active.stopped || active.error) ? (
            <>
              <span className="pill bad">{active.stopped ? "stopped" : "failed"}</span> <b>{active.study_id}</b>
              {active.stopped && " · finished runs are kept; resume to run the rest"}
            </>
          ) : (
            <>No study is running. {canResume ? "The selected study has runs left and can be resumed." : "Start a new one below."}</>
          )}
        </span>
        {running ? (
          <>
            <button className="b" type="button" disabled={busy || !!active?.stopping} onClick={() => act(() => api.stop("after_run"))}
              title="Let the current arm finish its run, then stop. Nothing is lost.">
              Stop after this run
            </button>
            <button className="b warn" type="button" disabled={busy || active?.stopping === "now"} onClick={stopNow}
              title="Stop at the next model call. The unfinished run starts over on resume.">
              Stop now
            </button>
          </>
        ) : (
          <>
            {canResume && (
              <button className="b pri" type="button" disabled={busy} onClick={() => act(() => api.start({ study_id: studyId! }))}>
                Resume {studyId} ({total - finished} of {total} runs left)
              </button>
            )}
            <button className={`b${canResume ? "" : " pri"}`} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? "Hide new study" : "New study…"}
            </button>
          </>
        )}
      </div>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
      {active?.error && !running && <div className="err" style={{ marginTop: 10 }}>{active.error}</div>}
      {open && !running && (
        <NewStudy
          provider={health?.provider}
          available={health?.arms}
          primary={health?.model_primary}
          small={health?.model_small}
          busy={busy}
          onStart={(body) =>
            act(async () => {
              const r = await api.start(body);
              setStudyId(r.study_id);
              setOpen(false);
            })
          }
        />
      )}
    </div>
  );
}

interface StartBody {
  config_path: string;
  model: string;
  seeds: number[];
  arms: string[];
}

function NewStudy(props: { provider?: string; available?: string[]; primary?: string; small?: string; busy: boolean; onStart: (b: StartBody) => void }) {
  // Only offer the arms this server can actually run.
  const offered = ARMS.filter((a) => !props.available || props.available.includes(a));
  const [seeds, setSeeds] = useState("101");
  const [arms, setArms] = useState<string[]>(() => [...offered]);
  const [model, setModel] = useState("primary");
  const [config, setConfig] = useState(CONFIGS[0].path);
  const [err, setErr] = useState<string | null>(null);

  const toggle = (a: string, on: boolean) => setArms((x) => (on ? [...x, a] : x.filter((y) => y !== a)));
  const order = offered.filter((a) => arms.includes(a));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const list = seeds.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!list.length || list.some((s) => !Number.isInteger(s))) return setErr("Give at least one world seed: whole numbers, separated by spaces.");
    if (!order.length) return setErr("Choose at least one arm.");
    props.onStart({ config_path: config, model, seeds: list, arms: order });
  };

  return (
    <form onSubmit={submit}>
      <div className="row armpick">
        <span className="small">Arms to test</span>
        {offered.map((a) => (
          <label key={a} className={`f${arms.includes(a) ? " on" : ""}`}>
            <input type="checkbox" checked={arms.includes(a)} onChange={(e) => toggle(a, e.target.checked)} />
            {ARM_NAMES[a]}
          </label>
        ))}
      </div>
      <div className="row">
        <label className="f">
          World seeds <input type="text" value={seeds} onChange={(e) => setSeeds(e.target.value)} style={{ width: 140 }} placeholder="101 102 103" />
        </label>
        <label className="f">
          Model
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="primary">{props.primary ? `Primary · ${props.primary}` : "Primary"}</option>
            <option value="small">{props.small ? `Small · ${props.small}` : "Small"}</option>
          </select>
        </label>
        <label className="f">
          Setup
          <select value={config} onChange={(e) => setConfig(e.target.value)}>
            {CONFIGS.map((c) => (
              <option key={c.path} value={c.path}>{c.label}</option>
            ))}
          </select>
        </label>
        <button className="b pri" type="submit" disabled={props.busy}>
          Start study
        </button>
      </div>
      <p className="help" style={{ margin: "8px 0 0" }}>
        {order.length ? `Runs in this order in each world: ${order.join(", ")}.` : ""} Tasks per world, step budget and arm B's token budget come from the setup file.
        {props.provider && ` Provider: ${props.provider}.`} Arm B keeps revising until it uses its token budget, so try one world first.
      </p>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </form>
  );
}
