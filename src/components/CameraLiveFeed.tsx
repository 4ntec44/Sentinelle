import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import type { CameraDevice } from '../types/alarm';
import { useHaBridge } from '../services/haBridge';

interface CameraLiveFeedProps {
  camera: CameraDevice;
  /** Number of cameras displayed simultaneously on screen (used to avoid HTTP/1.1 connection saturation). */
  concurrentCount?: number;
  /** Force continuous MJPEG stream regardless of concurrentCount (e.g. inside a single-camera modal). */
  forceStream?: boolean;
  className?: string;
}

function withCacheBuster(url: string, ts: number): string {
  if (!url) return '';
  if (!url.startsWith('/api/camera_proxy/')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}_t=${ts}`;
}

/**
 * Reliable live camera video feed for Home Assistant:
 * - Always renders the camera snapshot immediately underneath (no black box or broken icon).
 * - Uses Home Assistant's direct MJPEG stream (/api/camera_proxy_stream/<entity_id>?token=...)
 *   when forced (modal), on HTTPS (HTTP/2), or with <= 4 concurrent cameras.
 * - Falls back automatically to flicker-free double-buffered live frame refresh (~1 fps)
 *   if MJPEG errors/times out or when > 4 cameras share a plain HTTP/1.1 origin.
 */
export const CameraLiveFeed: React.FC<CameraLiveFeedProps> = ({
  camera,
  concurrentCount = 1,
  forceStream = false,
  className = '',
}) => {
  const haBridge = useHaBridge();

  const liveState = haBridge?.isHaEmbedded ? haBridge.hass?.states?.[camera.entityId] : undefined;
  const snapshotBaseUrl = useMemo(() => {
    const livePic = liveState?.attributes?.entity_picture;
    if (typeof livePic === 'string' && livePic.trim()) return livePic.trim();
    return camera.snapshotUrl || '';
  }, [liveState?.attributes?.entity_picture, camera.snapshotUrl]);

  const mjpegUrl = useMemo(() => {
    const liveToken = liveState?.attributes?.access_token;
    if (typeof liveToken === 'string' && liveToken.trim()) {
      return `/api/camera_proxy_stream/${camera.entityId}?token=${encodeURIComponent(liveToken.trim())}`;
    }
    if (camera.streamUrl) return camera.streamUrl;
    if (snapshotBaseUrl.startsWith('/api/camera_proxy/')) {
      return snapshotBaseUrl.replace('/api/camera_proxy/', '/api/camera_proxy_stream/');
    }
    return '';
  }, [liveState?.attributes?.access_token, camera.entityId, camera.streamUrl, snapshotBaseUrl]);

  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const canTryMjpeg = Boolean(
    camera.online &&
      mjpegUrl &&
      (forceStream || isHttps || concurrentCount <= 4)
  );

  const [mjpegFailed, setMjpegFailed] = useState(false);
  const [mjpegLoaded, setMjpegLoaded] = useState(false);
  const [displayedSnap, setDisplayedSnap] = useState<string>(snapshotBaseUrl);
  const [snapError, setSnapError] = useState(false);
  const loadingFrameRef = useRef<HTMLImageElement | null>(null);

  // Reset MJPEG state when camera or stream URL changes
  useEffect(() => {
    setMjpegFailed(false);
    setMjpegLoaded(false);
    setSnapError(false);
    setDisplayedSnap(snapshotBaseUrl);
  }, [camera.entityId, mjpegUrl, camera.online]);

  // Keep snapshot poster updated if base URL changes (e.g. token rotation)
  useEffect(() => {
    if (snapshotBaseUrl && !displayedSnap) {
      setDisplayedSnap(snapshotBaseUrl);
      setSnapError(false);
    }
  }, [snapshotBaseUrl, displayedSnap]);

  // Timeout fallback: if MJPEG stream does not emit load within 8s, switch to live-frame refresh
  useEffect(() => {
    if (!canTryMjpeg || mjpegFailed || mjpegLoaded) return;
    const timer = window.setTimeout(() => {
      setMjpegFailed(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [canTryMjpeg, mjpegFailed, mjpegLoaded]);

  const useMjpeg = canTryMjpeg && !mjpegFailed;
  const shouldPollFrames = Boolean(
    camera.online &&
      !useMjpeg &&
      snapshotBaseUrl.startsWith('/api/camera_proxy/')
  );

  // Double-buffered live frame polling (zero flicker, pauses when tab is hidden)
  useEffect(() => {
    if (!shouldPollFrames) return;
    let cancelled = false;
    let timer: number | null = null;
    const intervalMs = forceStream ? 700 : 1200;

    const loadNextFrame = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.hidden) {
        timer = window.setTimeout(loadNextFrame, 2000);
        return;
      }
      const nextUrl = withCacheBuster(snapshotBaseUrl, Date.now());
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      loadingFrameRef.current = img;
      img.onload = () => {
        if (cancelled) return;
        setDisplayedSnap(nextUrl);
        setSnapError(false);
        timer = window.setTimeout(loadNextFrame, intervalMs);
      };
      img.onerror = () => {
        if (cancelled) return;
        timer = window.setTimeout(loadNextFrame, Math.max(intervalMs, 2500));
      };
      img.src = nextUrl;
    };

    timer = window.setTimeout(loadNextFrame, 300);

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (loadingFrameRef.current) {
        loadingFrameRef.current.onload = null;
        loadingFrameRef.current.onerror = null;
        loadingFrameRef.current = null;
      }
    };
  }, [shouldPollFrames, snapshotBaseUrl, forceStream]);

  const filterClass = camera.nightVision ? 'contrast-105' : '';

  return (
    <div className={`relative w-full h-full bg-slate-900 overflow-hidden ${className}`}>
      {/* Fallback icon when no frame is available */}
      <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500">
        <Camera className="w-7 h-7 mb-1" />
        <span className="text-xs">{camera.name}</span>
      </div>

      {/* Base layer: live-refreshed snapshot poster (never blank while stream connects) */}
      {displayedSnap && !snapError && (
        <img
          src={displayedSnap}
          alt={camera.name}
          referrerPolicy="no-referrer"
          onError={() => setSnapError(true)}
          className={`absolute inset-0 z-10 w-full h-full object-cover ${filterClass}`}
        />
      )}

      {/* Top layer: continuous MJPEG live stream (fades in once first frame loads) */}
      {useMjpeg && (
        <img
          src={mjpegUrl}
          alt={camera.name}
          referrerPolicy="no-referrer"
          onLoad={() => setMjpegLoaded(true)}
          onError={() => setMjpegFailed(true)}
          className={`absolute inset-0 z-[15] w-full h-full object-cover transition-opacity duration-200 ${
            mjpegLoaded ? 'opacity-100' : 'opacity-0'
          } ${filterClass}`}
        />
      )}
    </div>
  );
};
