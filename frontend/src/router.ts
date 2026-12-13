// Hash routing between the seven views. The selected study and run are kept
// in the data layer, so switching views never loses them.
import { useEffect, useState } from "react";

export const VIEWS = ["tour", "live", "skills", "self", "experiments", "halluc", "conclusions"] as const;
export type View = (typeof VIEWS)[number];

export const VIEW_TITLES: Record<View, string> = {
  tour: "Guided tour",
  live: "Live run",
  skills: "Skill library",
  self: "Self-model",
  experiments: "Experiments",
  halluc: "Hallucination check",
  conclusions: "Conclusions",
};

function parse(hash: string): View {
  const v = hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return (VIEWS as readonly string[]).includes(v) ? (v as View) : "tour";
}

export function useView(): View {
  const [view, setView] = useState<View>(() => parse(location.hash));
  useEffect(() => {
    const onChange = () => {
      setView(parse(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return view;
}

export const go = (v: View) => {
  location.hash = v;
};
