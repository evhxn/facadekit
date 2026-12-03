import { useEffect, useState } from "react";
import { useHouseMirror } from "./houseMirror";
import { formatDuration } from "./MediaLibrary";
import { useTransportTime, type Transport } from "./transport";
import styles from "./PlayerBar.module.css";

interface Props {
  transport: Transport;
  /** project.timeline.duration_ms */
  durationMs: number;
  projectId: string;
  revision: number;
}

/**
 * The one transport bar of the player (T-214): play/pause, back to start, a scrubber that
 * follows the transport, current/total time, and the passive house-mirror note (T-213, D-1:
 * the house mirror itself has no control of its kind — it runs from this bar's Play).
 */
export default function PlayerBar({ transport, durationMs, projectId, revision }: Props) {
  const t = useTransportTime(transport);
  const [playing, setPlaying] = useState(transport.playing);
  useEffect(() => transport.onChange(() => setPlaying(transport.playing)), [transport]);
  const { note } = useHouseMirror(transport, projectId, revision);

  const max = Math.max(1, Math.round(durationMs));

  return (
    <div className={styles.bar}>
      {/* T-219: the controls are a nowrap row (the scrubber yields space, the row never
          wraps) so the bar's height is always one row, whatever the column width; a
          wrapping bar would grow the preview column and push the timeline below the fold.
          The mirror note rides on its own line below the row. */}
      <div className={styles.row}>
      <button
        type="button"
        className={`primary ${styles.play}`}
        onClick={() => (playing ? transport.pause() : transport.play())}
        aria-keyshortcuts="Space"
        title={playing ? "Pause (Space)" : "Play (Space)"}
      >
        <span aria-hidden="true">{playing ? "❚❚ " : "▶ "}</span>
        {playing ? "Pause" : "Play"}
      </button>
      <button
        type="button"
        onClick={() => {
          transport.pause();
          transport.seek(0);
        }}
      >
        Back to start
      </button>
      <input
        type="range"
        className={styles.scrub}
        aria-label="Playhead"
        min={0}
        max={max}
        step={10}
        value={Math.min(Math.round(t), max)}
        onInput={(e) => transport.seek(Number((e.target as HTMLInputElement).value))}
      />
      <span className={styles.time} aria-label="Time">
        {formatDuration(t)} / {formatDuration(durationMs)}
      </span>
      </div>
      {note ? (
        <p role="alert" className={styles.note}>
          {note}
        </p>
      ) : null}
    </div>
  );
}
