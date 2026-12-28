import { useState, type Ref } from 'react';
import type { PlannerBrand } from '../../utils/plannerService';

/** What the planner page (public/planner, built from planner/) reads when it opens. */
export interface PlannerSetup {
  brand: PlannerBrand;
  cat: unknown[];
  /** A finished plan, to look at only. */
  plan: unknown;
  ai: string;
  lib: string;
  team?: {
    /** Names the draft kept on this device before the first save. */
    key: string;
    /** Set once the plan is in Stocky: no draft is kept any more. */
    plan: string | null;
    state: string | null;
    view: unknown;
    number: string;
    ask: () => void;
    change: () => void;
    failed: () => void;
  };
}

/** What the planner offers to the page around it. */
export interface PlannerHandle {
  state: () => string;
  plan: () => unknown;
  problems: () => { misplaced: unknown; empty: boolean };
  /** False while the questions are still being answered. */
  ready: () => boolean;
  /** Replaces a product by another of the same need; false when it does not fit. */
  swap: (from: string, to: string) => boolean;
}

declare global {
  interface Window { stockyPlanner?: PlannerSetup; planner?: PlannerHandle }
}

/** `setup` is read once, when the page loads: change `key` to load it again. */
export function PlannerFrame({ setup, frameRef, onLoad }: { setup: PlannerSetup; frameRef?: Ref<HTMLIFrameElement>; onLoad?: () => void }) {
  // Once only: another planner may open over this one, with its own setup.
  useState(() => { window.stockyPlanner = setup; });
  return <iframe ref={frameRef} src="/planner/index.html" title="Planificateur de cuisine" allow="fullscreen" onLoad={onLoad} className="block h-full w-full border-0 bg-white" />;
}
