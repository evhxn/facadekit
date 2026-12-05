import type { Asset, Clip, Project } from "../../api/types";
import { SecondsInput } from "./ClipForm";
import { GENERATOR_LABELS } from "../../gl/generators";
import styles from "./ClipList.module.css";

export interface ClipRow {
  clip: Clip;
  trackIndex: number;
}

/** Clips sorted by track, then start time. */
export function sortedClips(project: Project): ClipRow[] {
  const rows: ClipRow[] = [];
  project.timeline.tracks.forEach((t, trackIndex) => {
    for (const clip of t.clips) rows.push({ clip, trackIndex });
  });
  return rows.sort((a, b) => a.trackIndex - b.trackIndex || a.clip.start_ms - b.clip.start_ms);
}

export function surfaceName(project: Project, surfaceId: string): string {
  if (surfaceId === "canvas") return "Whole frame";
  return project.surfaces.find((s) => s.id === surfaceId)?.name ?? "Missing surface";
}

export function assetName(project: Project, assetId: string | null): string {
  return project.assets.find((a) => a.id === assetId)?.original_name ?? "Missing file";
}

/** Label for a clip: its file name, or the effect type for generator clips. */
export function clipLabel(project: Project, clip: Clip): string {
  if (clip.generator)
    return `Effect: ${GENERATOR_LABELS[clip.generator.type] ?? clip.generator.type}`;
  return assetName(project, clip.asset_id);
}

const BEATS_HINT = "To find beats, pick a song or video under \u201cShow audio\u201d.";

/**
 * Show-level settings above the timeline (T-215). The clip table this used to hold is gone:
 * clips are seen and edited on the timeline, and their settings in the clip inspector.
 * One compact row on purpose: the bar cannot afford a second row in the 700 px tall laptop
 * walkthrough viewport, where the preview stage (at its T-214 minimum) sets the row height.
 */
export default function ShowBar({
  project,
  onAdd,
  onDuration,
  onShowAudio,
  onFindBeats,
  beats,
}: {
  project: Project;
  onAdd: () => void;
  onDuration: (ms: number) => void;
  onShowAudio: (asset: Asset | null) => void;
  onFindBeats: () => void;
  /** Beat detection state: progress 0..1 while running, an error message when it failed. */
  beats: { busy: boolean; progress: number; error: string | null };
}) {
  const noAudio = project.timeline.audio_asset_id === null;
  const eligible = project.assets.filter(
    (a) => a.kind === "audio" || (a.kind === "video" && a.has_audio),
  );
  return (
    <section className={styles.bar} aria-label="Show settings">
      <h3>Show</h3>
      <SecondsInput
        label="Timeline duration (s)"
        valueMs={project.timeline.duration_ms}
        minExclusive
        onCommit={onDuration}
      />
      <label>
        Show audio
        <select
          value={project.timeline.audio_asset_id ?? ""}
          onChange={(e) =>
            onShowAudio(project.assets.find((a) => a.id === e.target.value) ?? null)
          }
        >
          <option value="">None</option>
          {eligible.map((a) => (
            <option key={a.id} value={a.id}>
              {a.original_name}
            </option>
          ))}
        </select>
      </label>
      {/* The "pick a song first" hint takes no layout space (it would add a row); it is a
          tooltip for sighted users and screen-reader text for the disabled button. */}
      {noAudio ? (
        <span className={styles.srHint} id="show-beats-hint">
          {BEATS_HINT}
        </span>
      ) : null}
      <button
        type="button"
        onClick={onFindBeats}
        disabled={beats.busy || noAudio}
        title={noAudio ? BEATS_HINT : undefined}
        aria-describedby={noAudio ? "show-beats-hint" : undefined}
      >
        {beats.busy ? `Finding beats… ${Math.round(beats.progress * 100)} %` : "Find beats"}
      </button>
      <button type="button" onClick={onAdd}>Add clip</button>
      {beats.error ? (
        <p role="alert" className={styles.error}>
          {beats.error}
        </p>
      ) : null}
    </section>
  );
}
