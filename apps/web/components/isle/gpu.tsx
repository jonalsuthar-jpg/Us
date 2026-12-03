'use client';

/**
 * Fitting the board to the computer's graphics. A laptop often runs the
 * browser on its built-in chip (Intel UHD and the like) even when it has a
 * strong one: there the board's edge smoothing (MSAA) cost a third of each
 * frame and stalled it for 50–70 ms at times, which felt like lag; without
 * it the same board ran smoothly. So the board asks which chip it's on
 * before it starts drawing, and leaves the smoothing off on a built-in or
 * software one. While it runs, it also drops the resolution a step if
 * frames keep coming slowly, and raises it again once there's room.
 */
import { useFrame } from '@react-three/fiber';
import type { Quality } from '@us/shared/house';
import { useRef } from 'react';

export type GpuTier = 'strong' | 'built-in' | 'software';

export interface GpuFit {
  tier: GpuTier;
  antialias: boolean;
  /** The most pixels per screen pixel to draw. */
  maxDpr: number;
  quality: Quality;
}

let known: GpuFit | null = null;

/** Which chip draws WebGL here, worked out once per visit. */
export function gpuFit(): GpuFit {
  if (known) return known;
  let name = '';
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2', { powerPreference: 'high-performance' }) ??
      canvas.getContext('webgl', { powerPreference: 'high-performance' })) as WebGLRenderingContext | null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    // No answer: treat it as a built-in chip, which is safe either way.
  }
  const tier: GpuTier = /swiftshader|llvmpipe|software|basic render/i.test(name)
    ? 'software'
    : /nvidia|geforce|quadro|radeon (rx|pro)|amd radeon(?! graphics)|apple|intel.*arc/i.test(name)
      ? 'strong'
      : 'built-in';
  known =
    tier === 'strong'
      ? { tier, antialias: true, maxDpr: 2, quality: 'medium' }
      : tier === 'built-in'
        ? { tier, antialias: false, maxDpr: 1.5, quality: 'medium' }
        : { tier, antialias: false, maxDpr: 1, quality: 'low' };
  // A phone (even one with a strong chip) has a small, dense screen and a chip that heats and slows: no
  // antialiasing, at most 1.5x.
  if (window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 500) {
    known = { ...known, antialias: false, maxDpr: Math.min(known.maxDpr, 1.5) };
  }
  return known;
}

/** How long a frame may take before the resolution steps down (ms), and how quick before it steps up. */
const SLOW_MS = 18;
const QUICK_MS = 11;

/** The resolution to start at: the screen's own, at most the chip's limit. */
export const startDpr = (fit: GpuFit) => Math.min(fit.maxDpr, Math.max(1, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));

/**
 * Inside the Canvas: watches the frame time over a couple of seconds and
 * asks for the resolution a quarter step down when it's slow, or back up
 * (to the screen's own, at most maxDpr) when there's plenty of room. The
 * screen holds the resolution and hands it to the Canvas as a number: the
 * Canvas puts back whatever its dpr prop says each time it renders, so a
 * change made only inside it wouldn't last past the next move.
 */
export function AdaptiveResolution({ dpr, maxDpr, onChange }: { dpr: number; maxDpr: number; onChange: (dpr: number) => void }) {
  const window_ = useRef({ start: -1, frames: 0, quickRuns: 0 });
  useFrame(({ clock }) => {
    const w = window_.current;
    const now = clock.elapsedTime;
    if (w.start < 0) w.start = now;
    w.frames++;
    if (now - w.start < 2) return;
    const ms = ((now - w.start) * 1000) / w.frames;
    w.start = now;
    w.frames = 0;
    const top = Math.min(maxDpr, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
    if (ms > SLOW_MS && dpr > 1) {
      w.quickRuns = 0;
      onChange(Math.max(1, dpr - 0.25));
    } else if (ms < QUICK_MS && dpr < top) {
      // Only after a few quick windows in a row, so it doesn't see-saw.
      if (++w.quickRuns >= 3) {
        w.quickRuns = 0;
        onChange(Math.min(top, dpr + 0.25));
      }
    } else w.quickRuns = 0;
  });
  return null;
}
