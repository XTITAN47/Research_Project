// Everything the views read comes through here: the list of studies, the one
// selected in the sidebar, its results, and the event logs of its runs.
// Finished runs are cached, so moving between views does not refetch them.
// A run that is still going streams new events over its WebSocket.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, liveSocket } from "./api";
import type { ActiveStudy, Arm, Health, Manifest, Results, RunEvent, SelfModelSnapshot, Skill, StudyDetail, WorldInfo } from "./types";

interface Lab {
  health: Health | null;
  studies: Manifest[];
  studyId: string | null;
  setStudyId: (id: string) => void;
  study: StudyDetail | null;
  results: Results | null;
  resultsError: string | null;
  active: ActiveStudy | null;
  error: string | null;
  refresh: () => void;
  reanalyze: () => Promise<void>;
  /** The run shown on Live run, Skill library and Self-model. */
  seed: number | null;
  arm: Arm | null;
  setRun: (seed: number, arm: Arm) => void;
  runId: string | null;
}

const LabContext = createContext<Lab | null>(null);

export function useLab(): Lab {
  const lab = useContext(LabContext);
  if (!lab) throw new Error("useLab must be used inside <LabProvider>");
  return lab;
}

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};

export function LabProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [studies, setStudies] = useState<Manifest[]>([]);
  const [studyId, setStudyIdState] = useState<string | null>(() => store.get("lab.study"));
  const [study, setStudy] = useState<StudyDetail | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [resultsError, setResultsError] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveStudy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [sel, setSel] = useState<{ seed: number; arm: Arm } | null>(null);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  // A study picked right after it was started is not in the polled list yet;
  // this keeps the effect below from switching away from it meanwhile.
  const picked = useRef<string | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => undefined);
  }, []);

  // The study list, and which study is running, are polled so a study
  // started elsewhere (CLI or another tab) shows up on its own.
  useEffect(() => {
    let stop = false;
    const load = () => {
      Promise.all([api.studies(), api.active()])
        .then(([list, act]) => {
          if (stop) return;
          if (list.some((s) => s.study_id === picked.current)) picked.current = null;
          setStudies(list);
          setActive(act);
          setError(null);
        })
        .catch((e) => !stop && setError(`Could not reach the API: ${e.message}. Is "grounded-agent serve" running?`));
    };
    load();
    const t = setInterval(load, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [tick]);

  // Pick a sensible study if none is chosen or the stored one is gone.
  useEffect(() => {
    if (!studies.length) return;
    if (studyId && (studyId === picked.current || studies.some((s) => s.study_id === studyId))) return;
    const running = studies.find((s) => s.active);
    const withResults = studies.find((s) => s.has_results);
    setStudyIdState((running ?? withResults ?? studies[0]).study_id);
  }, [studies, studyId]);

  const setStudyId = useCallback((id: string) => {
    store.set("lab.study", id);
    picked.current = id;
    setStudyIdState(id);
    setSel(null);
    setStudy(null);
    setResults(null);
  }, []);

  // `study.active` covers the gap after the last run ends while the server is
  // still analysing; `active.running` makes the detail reload once it stops.
  const running = !!studyId && !!study && (study.active || Object.values(study.runs).some((r) => r.status === "running"));
  const serverBusy = !!active?.running;

  // Study detail: refreshed while any of its runs is still going.
  useEffect(() => {
    if (!studyId) return;
    let stop = false;
    const load = () =>
      api
        .study(studyId)
        .then((s) => !stop && setStudy(s))
        .catch((e) => !stop && setError(String(e.message ?? e)));
    load();
    if (!running) return () => void (stop = true);
    const t = setInterval(load, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [studyId, running, serverBusy, tick]);

  // Results: computed by the backend once at least one run has finished.
  const finishedRuns = study ? study.runs_detail.filter((r) => r.status === "finished").length : 0;
  useEffect(() => {
    if (!studyId || !study) return;
    if (!finishedRuns) {
      setResults(null);
      setResultsError(null);
      return;
    }
    let stop = false;
    api
      .results(studyId)
      .then((r) => {
        if (stop) return;
        setResults(r);
        setResultsError(null);
      })
      .catch((e) => !stop && setResultsError(String(e.message ?? e)));
    return () => void (stop = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyId, finishedRuns, tick]);

  const reanalyze = useCallback(async () => {
    if (!studyId) return;
    const r = await api.analyze(studyId);
    setResults(r);
    setResultsError(null);
  }, [studyId]);

  // The selected run defaults to arm D in the first world that has one.
  useEffect(() => {
    if (!study) return;
    const runs = study.runs_detail;
    if (sel && runs.some((r) => r.seed === sel.seed && r.arm === sel.arm)) return;
    const stored = store.get(`lab.run.${study.study_id}`);
    const fromStore = stored ? runs.find((r) => r.run_id === stored) : undefined;
    const pick = fromStore ?? runs.find((r) => r.arm === "D") ?? runs[0];
    if (pick) setSel({ seed: pick.seed, arm: pick.arm });
  }, [study, sel]);

  const setRun = useCallback(
    (seed: number, arm: Arm) => {
      setSel({ seed, arm });
      if (studyId) store.set(`lab.run.${studyId}`, `${seed}-${arm}`);
    },
    [studyId],
  );

  const runId = sel && study?.runs_detail.some((r) => r.seed === sel.seed && r.arm === sel.arm) ? `${sel.seed}-${sel.arm}` : null;

  const value: Lab = {
    health,
    studies,
    studyId,
    setStudyId,
    study: study && study.study_id === studyId ? study : null,
    results: results && results.study_id === studyId ? results : null,
    resultsError,
    active,
    error,
    refresh,
    reanalyze,
    seed: sel?.seed ?? null,
    arm: sel?.arm ?? null,
    setRun,
    runId,
  };
  return <LabContext.Provider value={value}>{children}</LabContext.Provider>;
}

// ------------------------------------------------------------------ runs

export interface RunData {
  events: RunEvent[];
  world: WorldInfo | null;
  skills: Skill[];
  snapshots: SelfModelSnapshot[];
  live: boolean;
  loading: boolean;
  error: string | null;
}

const EMPTY: RunData = { events: [], world: null, skills: [], snapshots: [], live: false, loading: true, error: null };
const finishedCache = new Map<string, RunData>();
const worldCache = new Map<string, Promise<WorldInfo>>();

export function loadWorld(seed: number, studyId: string): Promise<WorldInfo> {
  const key = `${studyId}/${seed}`;
  if (!worldCache.has(key)) {
    const p = api.world(seed, studyId);
    p.catch(() => worldCache.delete(key));
    worldCache.set(key, p);
  }
  return worldCache.get(key)!;
}

const isEnd = (e: RunEvent) => e.kind === "run_finished" || e.kind === "run_failed";

/** Events, world, skills and self-model history of one run, kept up to date while it runs. */
export function useRunData(studyId: string | null, runId: string | null): RunData {
  const key = studyId && runId ? `${studyId}/${runId}` : null;
  const [data, setData] = useState<RunData>(() => (key && finishedCache.get(key)) || EMPTY);
  const refreshTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!key || !studyId || !runId) {
      setData({ ...EMPTY, loading: false });
      return;
    }
    const cached = finishedCache.get(key);
    if (cached) {
      setData(cached);
      return;
    }
    setData(EMPTY);
    let closed = false;
    let socket: WebSocket | null = null;

    const memory = () =>
      Promise.all([api.skills(studyId, runId).catch(() => []), api.selfModel(studyId, runId).catch(() => [])]).then(([skills, snapshots]) => {
        if (!closed) setData((d) => ({ ...d, skills, snapshots }));
        return { skills, snapshots };
      });
    const memorySoon = () => {
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(memory, 800);
    };

    api
      .events(studyId, runId)
      .then(async (past) => {
        if (closed) return;
        const start = past.find((e) => e.kind === "run_started");
        const world = start ? await loadWorld(start.seed, studyId).catch(() => null) : null;
        const mem = await memory();
        if (closed) return;
        const ended = past.some(isEnd);
        const full: RunData = { events: past, world, ...mem, live: false, loading: false, error: null };
        setData(full);
        if (ended) {
          finishedCache.set(key, full);
          return;
        }
        // Still running: stream everything after the last event we have.
        socket = liveSocket(studyId, runId, past.length ? past[past.length - 1].seq : 0);
        socket.onopen = () => setData((d) => ({ ...d, live: true }));
        socket.onclose = () => setData((d) => ({ ...d, live: false }));
        socket.onmessage = (msg) => {
          const ev = JSON.parse(msg.data) as RunEvent;
          setData((d) => ({ ...d, events: [...d.events, ev] }));
          if (ev.kind === "run_started") loadWorld(ev.seed, studyId).then((w) => !closed && setData((d) => ({ ...d, world: w })));
          if (ev.kind === "skill_learned" || ev.kind === "task_finished") memorySoon();
          if (isEnd(ev)) memory();
        };
      })
      .catch((e) => !closed && setData({ ...EMPTY, loading: false, error: String(e.message ?? e) }));

    return () => {
      closed = true;
      window.clearTimeout(refreshTimer.current);
      socket?.close();
    };
  }, [key, studyId, runId]);

  return data;
}

/** Events of several runs at once, for the views that compare arms. */
export function useManyEvents(studyId: string | null, runIds: string[]): { events: Record<string, RunEvent[]>; loading: boolean } {
  const ids = runIds.join(",");
  const [state, setState] = useState<{ key: string; events: Record<string, RunEvent[]>; loading: boolean }>({ key: "", events: {}, loading: true });
  useEffect(() => {
    if (!studyId || !ids) {
      setState({ key: ids, events: {}, loading: false });
      return;
    }
    let stop = false;
    setState((s) => ({ ...s, loading: true }));
    Promise.all(
      ids.split(",").map((r) => {
        const cached = finishedCache.get(`${studyId}/${r}`);
        return cached ? Promise.resolve([r, cached.events] as const) : api.events(studyId, r).then((ev) => [r, ev] as const).catch(() => [r, [] as RunEvent[]] as const);
      }),
    ).then((pairs) => {
      if (!stop) setState({ key: ids, events: Object.fromEntries(pairs), loading: false });
    });
    return () => void (stop = true);
  }, [studyId, ids]);
  return useMemo(() => ({ events: state.events, loading: state.loading || state.key !== ids }), [state, ids]);
}
