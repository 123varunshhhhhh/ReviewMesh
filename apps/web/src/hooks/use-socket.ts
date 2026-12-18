import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export interface SocketTraceEvent {
  type: 'run:status' | 'step:started' | 'step:completed' | 'finding:added' | 'fix:progress';
  payload: unknown;
}

export function useSocket(): {
  socket: Socket | null;
  isConnected: boolean;
} {
  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    const socket = io(SOCKET_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => {
      console.log('[Socket] Connected', socket.id);
      setIsConnected(true);
    });

    socket.on('disconnect', () => {
      console.log('[Socket] Disconnected');
      setIsConnected(false);
    });

    socket.on('error', (error) => {
      console.error('[Socket] Error:', error);
    });

    socketRef.current = socket;

    return () => {
      socket.disconnect();
    };
  }, []);

  return {
    socket: socketRef.current,
    isConnected,
  };
}

export function useRunTrace(
  runId: string | undefined,
  onEvent?: (event: SocketTraceEvent) => void,
) {
  const { socket, isConnected } = useSocket();
  const [events, setEvents] = useState<SocketTraceEvent[]>([]);

  useEffect(() => {
    if (!socket || !runId || !isConnected) return;

    // Subscribe to run updates
    socket.emit('subscribe:run', { runId });

    const handlers = {
      'run:status': (payload: unknown) => {
        const event: SocketTraceEvent = { type: 'run:status', payload };
        setEvents((prev) => [...prev, event]);
        onEvent?.(event);
      },
      'step:started': (payload: unknown) => {
        const event: SocketTraceEvent = { type: 'step:started', payload };
        setEvents((prev) => [...prev, event]);
        onEvent?.(event);
      },
      'step:completed': (payload: unknown) => {
        const event: SocketTraceEvent = { type: 'step:completed', payload };
        setEvents((prev) => [...prev, event]);
        onEvent?.(event);
      },
      'finding:added': (payload: unknown) => {
        const event: SocketTraceEvent = { type: 'finding:added', payload };
        setEvents((prev) => [...prev, event]);
        onEvent?.(event);
      },
      'fix:progress': (payload: unknown) => {
        const event: SocketTraceEvent = { type: 'fix:progress', payload };
        setEvents((prev) => [...prev, event]);
        onEvent?.(event);
      },
    };

    // Register all event listeners
    Object.entries(handlers).forEach(([event, handler]) => {
      socket.on(event, handler);
    });

    // Cleanup
    return () => {
      Object.keys(handlers).forEach((event) => {
        socket.off(event);
      });
      socket.emit('unsubscribe:run', { runId });
    };
  }, [socket, runId, isConnected, onEvent]);

  return { events, isConnected };
}
