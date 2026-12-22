import React, { useEffect, useRef, useState } from 'react';

export interface TimelineReferences {
  peaks?: number[];
  hasAudio?: boolean;
  thumbnails?: { time: number; url: string }[];
  duration?: number;
  waveformStatus?: string;
  thumbnailStatus?: string;
}

/** Aggregate visible bins per CSS pixel; canvas allocation never scales with zoom/duration. */
export function visiblePeaks(peaks: number[], start: number, end: number, pixels: number): number[] {
  return Array.from({ length: pixels }, (_, x) => {
    const first = Math.max(0, Math.floor((start + (end - start) * x / pixels) * peaks.length));
    const last = Math.min(peaks.length, Math.max(first + 1, Math.ceil((start + (end - start) * (x + 1) / pixels) * peaks.length)));
    let peak = 0;
    for (let i = first; i < last; i++) peak = Math.max(peak, peaks[i]);
    return peak;
  });
}

export function TimelineWaveform({ peaks, zoom, host, track, duration, mediaDuration }: {
  peaks: number[]; zoom: number; host: React.RefObject<HTMLDivElement>; track: React.RefObject<HTMLDivElement>; duration: number; mediaDuration: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewport, setViewport] = useState({ left: 0, width: 1 });
  useEffect(() => {
    const scroller = host.current;
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setViewport({ left: scroller.scrollLeft, width: Math.max(1, scroller.clientWidth - 156) }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    scroller.addEventListener('scroll', update, { passive: true });
    update();
    return () => { observer.disconnect(); scroller.removeEventListener('scroll', update); cancelAnimationFrame(frame); };
  }, [host, zoom]);
  useEffect(() => {
    const node = canvas.current;
    const fullWidth = track.current?.clientWidth || 1;
    if (!node) return;
    const width = Math.min(4096, Math.ceil(viewport.width));
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    node.width = width * ratio; node.height = 28 * ratio;
    const ctx = node.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = '#14b8a6';
    const scale = duration / Math.max(.001, mediaDuration);
    const values = visiblePeaks(peaks, viewport.left / fullWidth * scale, (viewport.left + viewport.width) / fullWidth * scale, width);
    values.forEach((peak, x) => ctx.fillRect(x, 14 - peak * 13, 1, Math.max(.6, peak * 26)));
  }, [peaks, viewport, zoom, duration, mediaDuration, track]);
  return <canvas ref={canvas} aria-label="Forma de onda real do áudio" className="absolute top-0 h-7 pointer-events-none" style={{ left: viewport.left, width: viewport.width }} />;
}
