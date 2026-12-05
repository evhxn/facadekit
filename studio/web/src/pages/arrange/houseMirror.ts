import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, projectorShow, projectorStatus, projectorTransport } from "../../api/client";
import { userMessage } from "../../api/errors";
import { connectEvents } from "../../api/events";
import { useProjectStore } from "../../state/projectStore";
import type { Transport } from "./transport";

/** Where the house mirror stands: no window open, open but idle, or showing the show. */
export type HouseState = "no-projector" | "ready" | "live";

const DRIFT_INTERVAL_MS = 2000;

/**
 * Mirrors playback to the projector window (T-213, owner decision D-1): fully automatic, no
 * control rendered. Pressing Play with a projector connected shows the show on it and keeps
 * it there while paused; leaving the page blanks the output. The only visible feedback is a
 * passive note when a mirror call fails (for example the window was closed mid-play).
 */
export function useHouseMirror(transport: Transport, projectId: string, revision: number) {
  const [state, setState] = useState<HouseState>("no-projector");
  const stateRef = useRef<HouseState>("no-projector");
  const startingRef = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const [playing, setPlaying] = useState(transport.playing);

  const setStateBoth = useCallback((s: HouseState) => {
    stateRef.current = s;
    setState(s);
  }, []);

  /** A mirror call said there is no projector window: nothing more to send. */
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.code === "PROJECTOR_NOT_CONNECTED") {
        setStateBoth("no-projector");
        setNote(userMessage(e.code, e.message));
      }
    },
    [setStateBoth],
  );

  const sendTransport = useCallback(async () => {
    if (stateRef.current !== "live") return;
    const p = useProjectStore.getState().project;
    if (!p) return;
    try {
      await projectorTransport({
        project_id: projectId,
        playing: transport.playing,
        t_ms: Math.round(transport.tMs),
        revision: p.revision,
      });
    } catch (e) {
      fail(e);
    }
  }, [projectId, transport, fail]);

  /** ready -> live: the user pressed Play (never by itself). */
  const startLive = useCallback(async () => {
    // One start at a time: a second Play before the first one resolves must not show twice.
    if (startingRef.current) return;
    startingRef.current = true;
    setNote(null);
    try {
      await useProjectStore.getState().saveNow();
      await projectorShow({ mode: "compositor", project_id: projectId });
    } catch (e) {
      fail(e);
      return;
    } finally {
      startingRef.current = false;
    }
    setStateBoth("live");
    await sendTransport();
  }, [projectId, fail, setStateBoth, sendTransport]);

  // Connection: an initial poll plus the projector SSE stream.
  useEffect(() => {
    let disposed = false;
    projectorStatus()
      .then((s) => {
        if (!disposed) setStateBoth(s.connected ? "ready" : "no-projector");
      })
      .catch(() => {
        if (!disposed) setStateBoth("no-projector");
      });
    const stop = connectEvents((msg) => {
      if (msg.type !== "projector") return;
      if (msg.status.connected) {
        if (stateRef.current !== "live") setStateBoth("ready");
      } else {
        setStateBoth("no-projector");
      }
    });
    return () => {
      disposed = true;
      stop();
    };
  }, [setStateBoth]);

  // Re-render on every tick so the drift effect below follows play/pause.
  useEffect(() => transport.onTick(() => setPlaying(transport.playing)), [transport]);

  // The player is the only driver (D-1): play shows the house, pause keeps the frame.
  useEffect(
    () =>
      transport.onChange(() => {
        const s = stateRef.current;
        if (s === "no-projector") return; // nothing to send to
        if (transport.playing && s === "ready") {
          void startLive();
        } else if (s === "live") {
          void sendTransport();
        }
      }),
    [transport, startLive, sendTransport],
  );

  // A new revision re-asserts the current position on the house (not on live itself:
  // startLive already sent the first transport message).
  useEffect(() => {
    if (stateRef.current === "live") void sendTransport();
  }, [revision, sendTransport]);

  // Drift: while playing, keep the house's position in sync (tab throttling, audio lead).
  useEffect(() => {
    if (state !== "live" || !playing) return;
    const id = setInterval(() => void sendTransport(), DRIFT_INTERVAL_MS);
    return () => clearInterval(id);
  }, [state, playing, sendTransport]);

  // Leaving the page blanks the output.
  useEffect(
    () => () => {
      if (stateRef.current === "live") {
        void projectorShow({ mode: "blank" }).catch(() => {});
      }
    },
    [],
  );

  return { state, note };
}
