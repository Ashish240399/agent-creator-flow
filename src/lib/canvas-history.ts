// Canvas undo/redo and copy/paste helpers. Pure functions over plain node and edge objects, so they are tested
// without React Flow. The builder keeps the stacks; see useCanvasHistory in src/components/use-canvas-history.ts.

type NodeLike = {
  id: string;
  type?: string;
  position: { x: number; y: number };
  parentId?: string;
  extent?: unknown;
  selected?: boolean;
  data: Record<string, unknown> & { nodeType?: string };
  [key: string]: unknown;
};
type EdgeLike = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; selected?: boolean; [key: string]: unknown };

export type CanvasSnapshot<N extends NodeLike = NodeLike, E extends EdgeLike = EdgeLike> = { nodes: N[]; edges: E[] };

export const HISTORY_LIMIT = 100;

/** What undo restores: the graph without run status, selection or measured sizes. */
export function snapshotOf<N extends NodeLike, E extends EdgeLike>(nodes: N[], edges: E[]): CanvasSnapshot<N, E> {
  return {
    nodes: nodes.map((node) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped on purpose
      const { selected, dragging, measured, resizing, ...rest } = node as N & { dragging?: unknown; measured?: unknown; resizing?: unknown };
      const data = { ...node.data };
      delete data.status;
      return { ...rest, data } as unknown as N;
    }),
    edges: edges.map((edge) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped on purpose
      const { selected, ...rest } = edge;
      return rest as E;
    }),
  };
}

/** A string that changes only when something undo cares about changes. */
export function snapshotKey(snapshot: CanvasSnapshot): string {
  return JSON.stringify(snapshot);
}

export type Clipboard = { nodes: NodeLike[]; edges: EdgeLike[] };

/**
 * Copies the selected nodes, and the edges between them. A child whose Iteration is not copied keeps its place on
 * the canvas. The Start node and Sticky Notes' run status are left out; a flow has only one Start.
 */
export function copySelection(nodes: NodeLike[], edges: EdgeLike[]): Clipboard | null {
  const chosen = nodes.filter((node) => node.selected && node.data.nodeType !== "start");
  if (!chosen.length) return null;
  const ids = new Set(chosen.map((node) => node.id));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const copied = snapshotOf(chosen, []).nodes.map((node) => {
    if (!node.parentId || ids.has(node.parentId)) return node;
    const parent = byId.get(node.parentId);
    const { parentId: _parent, extent: _extent, ...rest } = node; // eslint-disable-line @typescript-eslint/no-unused-vars
    return { ...rest, position: { x: (parent?.position.x ?? 0) + node.position.x, y: (parent?.position.y ?? 0) + node.position.y } };
  });
  const copiedEdges = snapshotOf([], edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))).edges;
  return { nodes: copied, edges: copiedEdges };
}

/**
 * Pastes a clipboard with new IDs, offset so the copies don't sit exactly on the originals. Returns the pasted
 * nodes (selected) and edges, to add to the canvas. `newId` makes IDs; the builder passes `${kind}-xxxxxxxx`.
 */
export function pasteClipboard(clipboard: Clipboard, newId: (node: NodeLike) => string, offset = 40): { nodes: NodeLike[]; edges: EdgeLike[] } {
  const idMap = new Map<string, string>();
  for (const node of clipboard.nodes) idMap.set(node.id, newId(node));
  const nodes = clipboard.nodes.map((node) => {
    const pasted: NodeLike = { ...structuredClone(node), id: idMap.get(node.id)!, selected: true };
    if (node.parentId && idMap.has(node.parentId)) pasted.parentId = idMap.get(node.parentId);
    // Children sit relative to their Iteration, which already moves; offset only top-level nodes.
    if (!pasted.parentId) pasted.position = { x: node.position.x + offset, y: node.position.y + offset };
    return pasted;
  });
  // React Flow needs a parent before its children.
  nodes.sort((a, b) => Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)));
  const edges = clipboard.edges.map((edge) => ({
    ...structuredClone(edge),
    id: `edge-${newId({ id: edge.id, position: { x: 0, y: 0 }, data: { nodeType: "edge" } }).replace(/^edge-/, "")}`,
    source: idMap.get(edge.source)!,
    target: idMap.get(edge.target)!,
  }));
  return { nodes, edges };
}
