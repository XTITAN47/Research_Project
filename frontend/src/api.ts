// Small fetch helpers. Errors from the API carry a `detail` message.

import type { ActiveStudy, Health, Manifest, Results, RunEvent, SelfModelSnapshot, Skill, StudyDetail, WorldInfo } from "./types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* body was not JSON */
    }
    throw new Error(`${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<Health>("/api/health"),
  studies: () => request<Manifest[]>("/api/studies"),
  study: (id: string) => request<StudyDetail>(`/api/studies/${id}`),
  results: (id: string) => request<Results>(`/api/studies/${id}/results`),
  analyze: (id: string) => request<Results>(`/api/studies/${id}/analyze`, { method: "POST" }),
  active: () => request<ActiveStudy>("/api/active"),
  start: (body: { study_id?: string; config_path?: string; model?: string; seeds?: number[]; arms?: string[] }) =>
    request<{ study_id: string }>("/api/studies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  stop: (when: "now" | "after_run") =>
    request<ActiveStudy>("/api/active/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ when }),
    }),
  events: (study: string, run: string, after = 0) => request<RunEvent[]>(`/api/studies/${study}/runs/${run}/events?after=${after}`),
  skills: (study: string, run: string) => request<Skill[]>(`/api/studies/${study}/runs/${run}/skills`),
  selfModel: (study: string, run: string) => request<SelfModelSnapshot[]>(`/api/studies/${study}/runs/${run}/self-model`),
  world: (seed: number, study?: string) => request<WorldInfo>(`/api/worlds/${seed}${study ? `?study_id=${study}` : ""}`),
};

export function liveSocket(study: string, run: string, after: number): WebSocket {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return new WebSocket(`${proto}://${location.host}/api/studies/${study}/runs/${run}/live?after=${after}`);
}
