import React from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useStore, type EdgeProps } from '@xyflow/react';

export type PillEdgeData = {
  variant?: 'normal' | 'unresolved' | 'composition';
  /** Staggered-entrance step (0..8) when this edge arrived in a batch; -1/undefined otherwise. */
  enter?: number;
};

const zoomSelector = (s: { transform: [number, number, number] }) => s.transform[2];

/** Keep role labels readable when the canvas is zoomed out: counter-scale the pill below 0.85x zoom. */
export function pillScale(zoom: number) {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom >= 0.85) return 1;
  return Math.min(2.4, 0.85 / zoom);
}

export function PillEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  label,
  selected,
  data
}: EdgeProps) {
  const zoom = useStore(zoomSelector);
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const d = (data ?? {}) as PillEdgeData;
  const variant = d.variant ?? 'normal';
  const enter = typeof d.enter === 'number' ? d.enter : -1;
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={20} />
      {label ? (
        <EdgeLabelRenderer>
          <div
            className={
              'v2-edge-pill nodrag nopan is-' +
              variant +
              (selected ? ' is-selected' : '') +
              (enter >= 0 ? ' v2-enter v2-enter-' + enter : '')
            }
            data-edge-id={id}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${pillScale(zoom)})`,
              opacity: typeof style?.opacity === 'number' ? Math.max(style.opacity, 0.35) : undefined
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
