import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import type { CameraDevice } from '../types/alarm';
import { useHaBridge } from '../services/haBridge';

interface HaCameraStreamElement extends HTMLElement {
  hass?: unknown;
  stateObj?: unknown;
  muted?: boolean;
  controls?: boolean;
  allowExoPlayer?: boolean;
}

interface CameraLiveFeedProps {
  camera: CameraDevice;
  showControls?: boolean;
  className?: string;
}

/**
 * Renders a live video stream for a camera when available in Home Assistant:
 * 1. Native <ha-camera-stream> (WebRTC / HLS / MJPEG handled by HA Frontend)
 * 2. Direct HA MJPEG stream (/api/camera_proxy_stream/<entity_id>?token=...)
 * 3. Static snapshot fallback (entity_picture)
 */
export const CameraLiveFeed: React.FC<CameraLiveFeedProps> = ({
  camera,
  showControls = false,
  className = '',
}) => {
  const haBridge = useHaBridge();
  const streamRef = useRef<HaCameraStreamElement | null>(null);
  const [fallbackLevel, setFallbackLevel] = useState<'ha_element' | 'mjpeg' | 'snapshot'>('ha_element');

  const haStateObj = haBridge?.isHaEmbedded ? haBridge.hass?.states?.[camera.entityId] : undefined;
  const hasHaStreamElement = useMemo(() => {
    if (typeof window === 'undefined' || typeof customElements === 'undefined') return false;
    return Boolean(customElements.get('ha-camera-stream'));
  }, []);

  const canUseHaElement = Boolean(
    camera.online && haBridge?.isHaEmbedded && haBridge.hass && haStateObj && hasHaStreamElement
  );

  // Reset fallback when switching camera entity or when camera comes back online
  useEffect(() => {
    setFallbackLevel('ha_element');
  }, [camera.entityId, camera.streamUrl, camera.online]);

  // Synchronize properties on native <ha-camera-stream> element
  useEffect(() => {
    const el = streamRef.current;
    if (!el || !canUseHaElement || fallbackLevel !== 'ha_element') return;
    try {
      el.hass = haBridge?.hass;
      el.stateObj = haStateObj;
      el.muted = true;
      el.controls = showControls;
      el.allowExoPlayer = false;
    } catch {
      setFallbackLevel('mjpeg');
    }
  }, [canUseHaElement, fallbackLevel, haBridge?.hass, haStateObj, showControls]);

  // Listen for error events emitted by <ha-camera-stream>
  useEffect(() => {
    const el = streamRef.current;
    if (!el || !canUseHaElement || fallbackLevel !== 'ha_element') return;
    const handleStreamError = () => {
      setFallbackLevel('mjpeg');
    };
    el.addEventListener('error', handleStreamError);
    return () => {
      el.removeEventListener('error', handleStreamError);
    };
  }, [canUseHaElement, fallbackLevel]);

  const useHaElement = canUseHaElement && fallbackLevel === 'ha_element';
  const useMjpeg =
    !useHaElement &&
    camera.online &&
    Boolean(camera.streamUrl) &&
    (fallbackLevel === 'ha_element' || fallbackLevel === 'mjpeg');

  const imgSrc = useMjpeg ? camera.streamUrl : camera.snapshotUrl;

  return (
    <div className={`relative w-full h-full bg-slate-900 overflow-hidden ${className}`}>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500">
        <Camera className="w-7 h-7 mb-1" />
        <span className="text-xs">{camera.name}</span>
      </div>

      {useHaElement ? (
        <div
          className={`relative z-10 w-full h-full bg-slate-900 ${
            camera.nightVision ? 'contrast-105' : ''
          }`}
        >
          {React.createElement('ha-camera-stream', {
            ref: streamRef,
            style: {
              width: '100%',
              height: '100%',
              display: 'block',
              objectFit: 'cover',
            },
          })}
        </div>
      ) : imgSrc ? (
        <img
          src={imgSrc}
          alt={camera.name}
          referrerPolicy="no-referrer"
          onError={() => {
            if (useMjpeg) {
              setFallbackLevel('snapshot');
            }
          }}
          className={`relative z-10 w-full h-full object-cover ${
            camera.nightVision ? 'contrast-105' : ''
          }`}
        />
      ) : null}
    </div>
  );
};
