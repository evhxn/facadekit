import { useEffect, useRef, useState } from "react";
import {
  GENERATOR_LABELS,
  GENERATOR_TYPES,
  defaultGenerator,
  flashWarning,
  type GeneratorType,
} from "../../gl/generators";
import { EFFECT_DRAG_TYPE } from "./MediaLibrary";
import {
  THUMB_H,
  THUMB_TIME_MS,
  THUMB_W,
  renderThumb,
  renderThumbFrame,
} from "./effectThumbs";
import styles from "./EffectsLibrary.module.css";

/**
 * Strobe and flicker never animate in the library (a static still only): browsing the
 * effects must not flash the screen. The default strobe also carries the existing flash
 * warning as its caption.
 */
const NO_ANIMATE = new Set<GeneratorType>(["strobe", "flicker"]);
/** About 15 fps. */
const FRAME_MS = 66;

/** Tracks prefers-reduced-motion so tiles can skip their hover animation (absent in jsdom). */
function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(
    () => (typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false),
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export default function EffectsLibrary({ onAdd }: { onAdd: (type: GeneratorType) => void }) {
  const reduced = useReducedMotion();
  // One still per effect (12 shared renders, cached in effectThumbs) on first mount.
  const [stills] = useState<Record<string, string>>(() =>
    Object.fromEntries(GENERATOR_TYPES.map((t) => [t, renderThumb(t)])),
  );
  // One tile animates at a time: there is one shared offscreen compositor.
  const [anim, setAnim] = useState<GeneratorType | null>(null);
  const canvases = useRef(new Map<GeneratorType, HTMLCanvasElement | null>());
  const timer = useRef(0);
  const tMs = useRef(THUMB_TIME_MS);

  function stop() {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = 0;
    setAnim(null);
  }

  function start(type: GeneratorType) {
    if (reduced || NO_ANIMATE.has(type) || anim === type) return;
    if (timer.current) window.clearInterval(timer.current);
    tMs.current = THUMB_TIME_MS;
    setAnim(type);
    timer.current = window.setInterval(() => {
      const src = renderThumbFrame(type, tMs.current);
      tMs.current += FRAME_MS;
      const c = canvases.current.get(type) ?? null;
      const ctx = c ? c.getContext("2d") : null;
      if (src && ctx) ctx.drawImage(src, 0, 0, c!.width, c!.height);
    }, FRAME_MS);
  }

  useEffect(() => () => stop(), []);
  useEffect(() => {
    if (reduced) stop();
  }, [reduced]);

  return (
    <section className={styles.library} aria-label="Effects library">
      <h2>Effects</h2>
      <div className={styles.grid}>
        {GENERATOR_TYPES.map((t) => {
          const caption = flashWarning(defaultGenerator(t));
          return (
            <button
              key={t}
              type="button"
              className={styles.tile}
              aria-label={`Add ${GENERATOR_LABELS[t]} effect`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(EFFECT_DRAG_TYPE, t);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onClick={() => onAdd(t)}
              onMouseEnter={() => start(t)}
              onMouseLeave={() => {
                if (anim === t) stop();
              }}
              onFocus={() => start(t)}
              onBlur={() => {
                if (anim === t) stop();
              }}
            >
              <span className={styles.thumbBox}>
                <img src={stills[t] ?? ""} alt="" className={styles.still} />
                <canvas
                  ref={(el) => {
                    canvases.current.set(t, el);
                  }}
                  width={THUMB_W}
                  height={THUMB_H}
                  aria-hidden="true"
                  className={`${styles.animFrame} ${anim === t ? styles.animOn : ""}`}
                />
              </span>
              <span className={styles.name}>{GENERATOR_LABELS[t]}</span>
              {caption ? <span className={styles.caption}>{caption}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
