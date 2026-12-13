// The shell from the design: a dark sidebar with the seven views, and the
// study every view reads from. The tour opens first, for anyone new to the project.
import { LabProvider, useLab } from "./data";
import { useView, VIEW_TITLES, type View } from "./router";
import TourView from "./views/TourView";
import LiveView from "./views/LiveView";
import SkillsView from "./views/SkillsView";
import SelfView from "./views/SelfView";
import ExperimentsView from "./views/ExperimentsView";
import HallucinationView from "./views/HallucinationView";
import ConclusionsView from "./views/ConclusionsView";

const LAB: View[] = ["live", "skills", "self", "experiments", "halluc", "conclusions"];

export default function App() {
  return (
    <LabProvider>
      <Shell />
    </LabProvider>
  );
}

function Shell() {
  const view = useView();
  const { studies, studyId, setStudyId, health } = useLab();
  const link = (v: View) => (
    <a key={v} href={`#${v}`} aria-current={view === v ? "page" : undefined}>
      {VIEW_TITLES[v]}
    </a>
  );
  return (
    <div className="shell">
      <nav className="side" aria-label="Views">
        <div className="brand">
          Grounded Agent Lab
          <small>Observation-grounded self-modeling</small>
        </div>
        {link("tour")}
        <span className="navh">Lab (details)</span>
        {LAB.map(link)}
        <label className="pick">
          Study
          <select value={studyId ?? ""} onChange={(e) => setStudyId(e.target.value)} disabled={!studies.length}>
            {!studies.length && <option value="">No studies yet</option>}
            {studies.map((s) => (
              <option key={s.study_id} value={s.study_id}>
                {s.active ? "● " : ""}
                {s.study_id}
              </option>
            ))}
          </select>
        </label>
        <div className="note">
          Every number here comes from the event logs in <b>runs/</b>.
          {health && (
            <>
              <br />
              <br />
              Provider <b>{health.provider ?? "anthropic"}</b>
              <br />
              Model <b>{health.model_primary}</b>
            </>
          )}
        </div>
      </nav>
      <main>
        {view === "tour" && <TourView />}
        {view === "live" && <LiveView />}
        {view === "skills" && <SkillsView />}
        {view === "self" && <SelfView />}
        {view === "experiments" && <ExperimentsView />}
        {view === "halluc" && <HallucinationView />}
        {view === "conclusions" && <ConclusionsView />}
      </main>
    </div>
  );
}
