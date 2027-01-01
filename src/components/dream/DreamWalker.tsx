"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

/**
 * Side layer of the Dream Levels journey: Lunora's silhouette walking along a
 * glowing path while floating stones drift past her.
 *
 * Two layers: the stones sit behind the level cards, while Lunora and her path
 * sit in front of them at the bottom right. The cards fill nearly the full width
 * and keep their text on the left, so this is the one spot she stays visible at
 * every stop without covering any text. She faces left, toward the centre.
 *
 * It has no animation loop of its own. The journey calls `update(p)` from its
 * scroll loop, so the walk is driven purely by scrolling: she stops when the
 * page stops and turns around when it is scrolled back up. `p` is the raw scroll
 * progress (not the eased stop progress), so she keeps walking while a card
 * rests at its stop. Everything is written through refs, never React state.
 */

export interface DreamWalkerHandle {
  update: (progress: number) => void;
}

/** Steps over the whole journey. One step = half a walk cycle. */
const TOTAL_STEPS = 60;
/** Ground covered per step, in SVG units (matches the leg swing so feet don't slide). */
const STRIDE_UNITS = 74;
/** Height of the figure's viewBox. */
const FIGURE_UNITS = 236;
/** Period of the dashed path, in px; must match the CSS gradient. */
const DASH_PERIOD_PX = 92;
const THIGH_SWING_DEG = 24;

const HIP = "61 130";
const KNEE = "61 176";
const SHOULDER = "61 68";
const ELBOW = "61 102";
const WAIST = "61 102";
const HAIR_ROOT = "60 30";

type Stone = {
  /** Start position along the loop, 0..1. */
  x: number;
  /** Vertical position, % of the viewport. */
  y: number;
  /** Width in px. */
  size: number;
  depth: "far" | "mid" | "near";
  shape: 0 | 1 | 2;
  flip?: boolean;
};

const DEPTH_SPEED = { far: 0.22, mid: 0.48, near: 0.86 } as const;

const STONES: Stone[] = [
  { x: 0.04, y: 22, size: 70, depth: "far", shape: 0 },
  { x: 0.2, y: 58, size: 120, depth: "mid", shape: 1 },
  { x: 0.33, y: 14, size: 54, depth: "far", shape: 2, flip: true },
  { x: 0.46, y: 40, size: 92, depth: "mid", shape: 2 },
  { x: 0.57, y: 66, size: 190, depth: "near", shape: 0, flip: true },
  { x: 0.66, y: 26, size: 64, depth: "far", shape: 1 },
  { x: 0.78, y: 50, size: 110, depth: "mid", shape: 0 },
  { x: 0.88, y: 18, size: 150, depth: "near", shape: 1, flip: true },
  { x: 0.96, y: 62, size: 60, depth: "far", shape: 2 },
];

/** Floating rock shapes: flat, lit top and a jagged underside. */
const STONE_PATHS = [
  "M6 18 Q50 6 94 16 L88 26 L76 30 L70 44 L56 40 L48 56 L38 42 L24 40 L16 28 Z",
  "M4 22 Q44 10 96 20 L84 34 L66 36 L58 52 L44 44 L30 46 L22 32 Z",
  "M10 16 Q52 8 90 18 L82 30 L64 32 L52 60 L42 38 L26 34 Z",
];

function rotate(deg: number, pivot: string): string {
  return `rotate(${deg.toFixed(2)} ${pivot})`;
}

export const DreamWalkerScene = forwardRef<DreamWalkerHandle>(function DreamWalkerScene(_, ref) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stonesRef = useRef<HTMLDivElement | null>(null);
  const figureRef = useRef<HTMLDivElement | null>(null);
  const dashesRef = useRef<HTMLDivElement | null>(null);
  const stoneRefs = useRef<(HTMLDivElement | null)[]>([]);
  const glowRef = useRef<SVGEllipseElement | null>(null);
  const parts = useRef<Record<string, SVGGElement | null>>({});
  const size = useRef({ viewportW: 1440, figureH: 300 });
  const last = useRef<{ p: number | null; backwards: boolean }>({ p: null, backwards: false });

  // Cached so `update` never reads layout during scrolling.
  useEffect(() => {
    const root = rootRef.current;
    const figure = figureRef.current;
    if (!root || !figure) return;
    const measure = () => {
      size.current.viewportW = root.offsetWidth || size.current.viewportW;
      size.current.figureH = figure.offsetHeight || size.current.figureH;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(figure);
    return () => observer.disconnect();
  }, []);

  const part = (name: string) => (el: SVGGElement | null) => {
    parts.current[name] = el;
  };

  useImperativeHandle(ref, () => {
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const setPose = (phase: number) => {
      const p = parts.current;
      const legPose = (a: number) => ({
        thigh: -THIGH_SWING_DEG * Math.sin(a),
        // The knee folds while the leg swings forward and locks when it carries weight.
        knee: 6 + 44 * Math.pow(Math.max(0, Math.cos(a)), 1.5),
      });
      const front = legPose(phase);
      const back = legPose(phase + Math.PI);
      const sin = Math.sin(phase);

      p.frontThigh?.setAttribute("transform", rotate(front.thigh, HIP));
      p.frontShin?.setAttribute("transform", rotate(front.knee, KNEE));
      p.backThigh?.setAttribute("transform", rotate(back.thigh, HIP));
      p.backShin?.setAttribute("transform", rotate(back.knee, KNEE));

      // Arms swing against the leg on the same side.
      p.frontArm?.setAttribute("transform", rotate(18 * sin, SHOULDER));
      p.backArm?.setAttribute("transform", rotate(-18 * sin, SHOULDER));
      p.frontFore?.setAttribute("transform", rotate(-14 - 10 * Math.max(0, -sin), ELBOW));
      p.backFore?.setAttribute("transform", rotate(-14 - 10 * Math.max(0, sin), ELBOW));

      // Hips drop while the legs are spread, which keeps the planted foot on the ground.
      p.body?.setAttribute("transform", `translate(0 ${(6 * sin * sin).toFixed(2)})`);
      // Hair and hem lag behind the body.
      p.hair?.setAttribute("transform", rotate(4 + 5 * Math.sin(2 * phase - 0.8), HAIR_ROOT));
      p.skirt?.setAttribute("transform", rotate(3.5 * Math.sin(phase - 0.5), WAIST));

      glowRef.current?.setAttribute(
        "opacity",
        Math.max(0, Math.abs(sin) - 0.72).toFixed(3)
      );
    };

    return {
      update(progress) {
        const root = rootRef.current;
        if (!root) return;
        const state = last.current;
        const first = state.p === null;
        if (first) {
          root.classList.add("is-ready");
          stonesRef.current?.classList.add("is-ready");
        }

        const steps = progress * TOTAL_STEPS;
        // `reducedMotion`: a single standing pose, the world stays still.
        if (reducedMotion) {
          if (first) setPose(0);
          state.p = progress;
          return;
        }

        const delta = first ? 0 : progress - (state.p as number);
        if (Math.abs(delta) > 0.00005) {
          const backwards = delta < 0;
          if (backwards !== state.backwards) {
            state.backwards = backwards;
            root.classList.toggle("is-walking-back", backwards);
          }
        }
        state.p = progress;

        setPose(steps * Math.PI);

        const { viewportW, figureH } = size.current;
        const distance = steps * STRIDE_UNITS * (figureH / FIGURE_UNITS);

        if (dashesRef.current) {
          dashesRef.current.style.transform = `translate3d(${(distance % DASH_PERIOD_PX).toFixed(1)}px, 0, 0)`;
        }

        // Stones loop over a strip wider than the screen, so they enter and
        // leave off-screen rather than popping in.
        const loop = viewportW * 1.5;
        STONES.forEach((stone, i) => {
          const el = stoneRefs.current[i];
          if (!el) return;
          // She walks left, so the world slides past her to the right.
          const travel = stone.x * loop + distance * DEPTH_SPEED[stone.depth];
          const x = ((travel % loop) + loop) % loop;
          const bob = Math.sin(distance * 0.0016 + i * 1.7) * 12;
          el.style.transform = `translate3d(${(x - viewportW * 0.25).toFixed(1)}px, ${bob.toFixed(1)}px, 0)`;
        });
      },
    };
  }, []);

  return (
    <>
      <div ref={stonesRef} className="dream-journey-stones" aria-hidden="true">
        <svg width="0" height="0" focusable="false" style={{ position: "absolute" }}>
          <defs>
            <linearGradient id="dream-stone-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7c6bd6" />
              <stop offset="30%" stopColor="#3b2a73" />
              <stop offset="100%" stopColor="#120c28" />
            </linearGradient>
          </defs>
        </svg>
        {STONES.map((stone, i) => (
          <div
            key={i}
            ref={(el) => {
              stoneRefs.current[i] = el;
            }}
            className={`dream-journey-stone is-${stone.depth}`}
            style={{ top: `${stone.y}%`, width: stone.size }}
          >
            <svg viewBox="0 0 100 62" focusable="false" className={stone.flip ? "is-flipped" : undefined}>
              <path d={STONE_PATHS[stone.shape]} fill="url(#dream-stone-fill)" />
              <path className="dream-journey-stone-rim" d={STONE_PATHS[stone.shape].split(" L")[0]} />
            </svg>
          </div>
        ))}
      </div>

      <div ref={rootRef} className="dream-journey-walker-scene" aria-hidden="true">
        <div className="dream-journey-ground">
          <div ref={dashesRef} className="dream-journey-ground-dashes" />
        </div>

        <div ref={figureRef} className="dream-journey-walker">
          <svg viewBox="0 0 120 236" focusable="false">
            <defs>
              <linearGradient id="dream-walker-near" gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="0" y2="230">
                <stop offset="0%" stopColor="#a5f3fc" />
                <stop offset="45%" stopColor="#8b7cf6" />
                <stop offset="100%" stopColor="#4c2a9a" />
              </linearGradient>
              <linearGradient id="dream-walker-far" gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="0" y2="230">
                <stop offset="0%" stopColor="#5b6fb0" />
                <stop offset="100%" stopColor="#2c1a63" />
              </linearGradient>
            </defs>

            <ellipse ref={glowRef} cx="74" cy="230" rx="26" ry="4" fill="#67e8f9" opacity="0" />

            <g ref={part("body")}>
              {/* Far arm and leg, darker so the figure reads with depth */}
              <g fill="url(#dream-walker-far)">
                <g ref={part("backArm")}>
                  <path d="M56 68 L66 68 L64 104 L58 104 Z" />
                  <g ref={part("backFore")}>
                    <path d="M58 102 L64 102 L63 134 L59.5 134 Z" />
                    <circle cx="61" cy="137" r="4" />
                  </g>
                </g>
                <g ref={part("backThigh")}>
                  <path d="M54 130 L68 130 L66 178 L56 178 Z" />
                  <g ref={part("backShin")}>
                    <path d="M56 176 L66 176 L64.5 220 L58 220 Z" />
                    <path d="M58 218 L65 218 L78 224 L78 228 L57 228 Z" />
                  </g>
                </g>
              </g>

              <g fill="url(#dream-walker-near)">
                <g ref={part("frontThigh")}>
                  <path d="M54 130 L68 130 L66 178 L56 178 Z" />
                  <g ref={part("frontShin")}>
                    <path d="M56 176 L66 176 L64.5 220 L58 220 Z" />
                    <path d="M58 218 L65 218 L78 224 L78 228 L57 228 Z" />
                  </g>
                </g>
                <g ref={part("skirt")}>
                  <path d="M52 102 L70 102 C76 124 84 150 90 174 C76 181 44 181 32 174 C38 150 46 124 52 102 Z" />
                </g>
                <path d="M50 62 C54 56 68 56 72 62 L70 106 L52 106 Z" />
                <path d="M57 46 L66 46 L66 60 L57 60 Z" />
                <circle cx="66" cy="38" r="13" />
                <path d="M78 36 L83 41 L78 43 Z" />
                <g ref={part("hair")}>
                  <path d="M72 25 C60 19 47 26 44 44 C42 64 34 84 25 110 C38 106 48 97 54 84 C60 72 61 58 64 48 C66 40 70 32 72 25 Z" />
                </g>
                <g ref={part("frontArm")}>
                  <path d="M56 68 L66 68 L64 104 L58 104 Z" />
                  <g ref={part("frontFore")}>
                    <path d="M58 102 L64 102 L63 134 L59.5 134 Z" />
                    <circle cx="61" cy="137" r="4" />
                  </g>
                </g>
              </g>
            </g>
          </svg>
        </div>
      </div>
    </>
  );
});
