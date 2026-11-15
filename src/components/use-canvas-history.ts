"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HISTORY_LIMIT, snapshotKey, snapshotOf, type CanvasSnapshot } from "@/lib/canvas-history";

/** Changes closer together than this (a drag, typing in a setting) undo as one step. */
const BURST_MS = 600;

type Graph<N, E> = { nodes: N[]; edges: E[] };

/**
 * Undo and redo for the canvas. Watches the graph and records the state before each burst of changes, so every
 * kind of edit (moving, connecting, deleting, changing settings) can be undone without touching each handler.
 * Run status and selection are ignored. Call `reset` after loading a different flow.
 */
export function useCanvasHistory<N extends CanvasSnapshot["nodes"][number], E extends CanvasSnapshot["edges"][number]>(
  nodes: N[],
  edges: E[],
  apply: (graph: Graph<N, E>) => void,
) {
  const snapshot = useMemo(() => snapshotOf(nodes, edges), [nodes, edges]);
  const key = useMemo(() => snapshotKey(snapshot), [snapshot]);
  const past = useRef<CanvasSnapshot<N, E>[]>([]);
  const future = useRef<CanvasSnapshot<N, E>[]>([]);
  const last = useRef<{ snapshot: CanvasSnapshot<N, E>; key: string } | null>(null);
  const lastChange = useRef(0);
  const skip = useRef<string | null>(null);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const sync = () => setCounts({ undo: past.current.length, redo: future.current.length });

  useEffect(() => {
    const previous = last.current;
    last.current = { snapshot, key };
    if (!previous || previous.key === key) return;
    // A change made by undo or redo itself.
    if (skip.current === key) { skip.current = null; return; }
    const now = Date.now();
    if (now - lastChange.current > BURST_MS) {
      past.current = [...past.current, previous.snapshot].slice(-HISTORY_LIMIT);
      future.current = [];
      sync();
    }
    lastChange.current = now;
  }, [key, snapshot]);

  const move = useCallback((from: typeof past, to: typeof past) => {
    const target = from.current.at(-1);
    if (!target || !last.current) return false;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, last.current.snapshot].slice(-HISTORY_LIMIT);
    skip.current = snapshotKey(target);
    lastChange.current = 0;
    apply({ nodes: target.nodes, edges: target.edges });
    sync();
    return true;
  }, [apply]);

  const undo = useCallback(() => move(past, future), [move]);
  const redo = useCallback(() => move(future, past), [move]);
  const reset = useCallback(() => {
    past.current = [];
    future.current = [];
    last.current = null;
    lastChange.current = 0;
    sync();
  }, []);

  return { undo, redo, reset, canUndo: counts.undo > 0, canRedo: counts.redo > 0 };
}
