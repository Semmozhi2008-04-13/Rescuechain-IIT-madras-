import { io, type Socket } from 'socket.io-client';

export const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? 'http://localhost:4000';

let sharedSocket: Socket | null = null;

/**
 * Returns a shared Socket.IO client configured with:
 * - HttpOnly cookie handshake auth (withCredentials: true)
 * - Automatic exponential reconnection backoff
 */
export function getRescueChainSocket(): Socket {
  if (!sharedSocket) {
    sharedSocket = io(SOCKET_URL, {
      path: '/socket.io',
      withCredentials: true,
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 15_000,
      randomizationFactor: 0.4,
      transports: ['websocket', 'polling'],
    });
  }
  return sharedSocket;
}

export function disconnectRescueChainSocket(): void {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}
