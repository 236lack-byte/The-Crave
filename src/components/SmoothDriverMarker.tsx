import React, { useEffect, useRef } from 'react';
import { Marker } from 'react-leaflet';
import L from 'leaflet';

interface SmoothDriverMarkerProps {
  key?: string | number;
  position: [number, number];
  icon: L.DivIcon | L.Icon;
  durationMs?: number;
  zIndexOffset?: number;
  children?: React.ReactNode;
}

export default function SmoothDriverMarker({
  position,
  icon,
  durationMs = 700,
  zIndexOffset = 500,
  children
}: SmoothDriverMarkerProps) {
  const markerRef = useRef<L.Marker | null>(null);
  const currentPosRef = useRef<[number, number]>(position);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) {
      currentPosRef.current = position;
      return;
    }

    const [startLat, startLng] = currentPosRef.current;
    const [endLat, endLng] = position;

    if (
      Math.abs(startLat - endLat) < 1e-7 &&
      Math.abs(startLng - endLng) < 1e-7
    ) {
      return;
    }

    // Respect reduced motion or snap immediately across large jumps (> ~2km)
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const largeJump = Math.abs(startLat - endLat) > 0.02 || Math.abs(startLng - endLng) > 0.02;

    if (prefersReducedMotion || largeJump || durationMs <= 0) {
      marker.setLatLng([endLat, endLng]);
      currentPosRef.current = [endLat, endLng];
      return;
    }

    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    const startTime = performance.now();
    const animate = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // Smooth ease-out cubic
      const eased = 1 - Math.pow(1 - t, 3);

      const lat = startLat + (endLat - startLat) * eased;
      const lng = startLng + (endLng - startLng) * eased;

      marker.setLatLng([lat, lng]);
      currentPosRef.current = [lat, lng];

      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(animate);
      } else {
        animFrameRef.current = null;
      }
    };

    animFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [position[0], position[1], durationMs]);

  useEffect(() => {
    if (markerRef.current) {
      markerRef.current.setIcon(icon);
    }
  }, [icon]);

  return (
    <Marker
      ref={markerRef}
      position={currentPosRef.current}
      icon={icon}
      zIndexOffset={zIndexOffset}
    >
      {children}
    </Marker>
  );
}
