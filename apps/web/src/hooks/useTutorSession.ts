import { useRef } from 'react';

export const WS_URL = import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000/ws/session';

export function useTutorSession() {
  const wsRef = useRef<WebSocket | null>(null);

  const sendWsMessage = (type: string, payload: Record<string, unknown>) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type, payload }));
  };

  return { wsRef, sendWsMessage };
}
