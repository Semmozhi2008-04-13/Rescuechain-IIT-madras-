import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import type { Logger } from 'pino';
import type { AppEnv } from '../config/env';
import type { AmbulanceLocationBroadcastEvent } from '../modules/ambulances/ambulances.types';
import type { AuthenticatedUser } from '../modules/auth/auth.types';
import { ACCESS_COOKIE_NAME, parseCookieHeader } from '../modules/auth/cookies';
import { verifyAccessToken } from '../modules/auth/tokens';
import { getPermissionsForRoles } from '../modules/users/users.types';

export interface SocketAckResponse {
  ok: boolean;
  error?: string;
}

export interface RoomAuthorizationChecks {
  isUserActive?: (userId: string) => Promise<boolean>;
  isUserRosteredOnAmbulance?: (userId: string, ambulanceId: string) => Promise<boolean>;
  isUserAssignedToIncident?: (userId: string, incidentId: string) => Promise<boolean>;
  hospitalHasActiveReferral?: (hospitalId: string, incidentId: string) => Promise<boolean>;
}

export interface SocketServerDeps {
  httpServer: HttpServer;
  env: Pick<AppEnv, 'CORS_ALLOWED_ORIGINS' | 'JWT_ACCESS_SECRET'>;
  logger: Logger;
  checks?: RoomAuthorizationChecks;
}

interface JoinRoomPayload {
  room?: unknown;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function canJoinRoom(
  user: AuthenticatedUser,
  room: string,
  checks: RoomAuthorizationChecks = {},
): Promise<boolean> {
  if (room === 'control-room') {
    return user.roles.includes('ADMIN') || user.roles.includes('CONTROL_ROOM_OPERATOR');
  }

  if (room === 'coordinators') {
    return (
      user.roles.includes('ADMIN') ||
      user.roles.includes('CONTROL_ROOM_OPERATOR') ||
      user.roles.includes('EMERGENCY_COORDINATOR')
    );
  }

  const [prefix, id] = room.split(':');
  if (!prefix || !id || !UUID_PATTERN.test(id)) {
    return false;
  }

  if (prefix === 'hospital') {
    if (
      user.roles.includes('ADMIN') ||
      user.roles.includes('CONTROL_ROOM_OPERATOR') ||
      user.roles.includes('EMERGENCY_COORDINATOR')
    ) {
      return true;
    }
    return user.roles.includes('HOSPITAL_REPRESENTATIVE') && user.hospitalId === id;
  }

  if (prefix === 'ambulance') {
    if (
      user.roles.includes('ADMIN') ||
      user.roles.includes('CONTROL_ROOM_OPERATOR') ||
      user.roles.includes('EMERGENCY_COORDINATOR')
    ) {
      return true;
    }
    if (user.roles.includes('MEDICAL_STAFF') || user.roles.includes('AMBULANCE_DRIVER')) {
      return checks.isUserRosteredOnAmbulance
        ? checks.isUserRosteredOnAmbulance(user.id, id)
        : false;
    }
    return false;
  }

  if (prefix === 'incident') {
    if (
      user.roles.includes('ADMIN') ||
      user.roles.includes('CONTROL_ROOM_OPERATOR') ||
      user.roles.includes('EMERGENCY_COORDINATOR')
    ) {
      return true;
    }
    if (user.roles.includes('MEDICAL_STAFF') || user.roles.includes('AMBULANCE_DRIVER')) {
      const assigned = checks.isUserAssignedToIncident
        ? await checks.isUserAssignedToIncident(user.id, id)
        : false;
      if (assigned) return true;
    }
    if (user.roles.includes('HOSPITAL_REPRESENTATIVE') && user.hospitalId) {
      return checks.hospitalHasActiveReferral
        ? checks.hospitalHasActiveReferral(user.hospitalId, id)
        : false;
    }
    return false;
  }

  return false;
}

export function createSocketServer(deps: SocketServerDeps): SocketIOServer {
  const { httpServer, env, logger, checks } = deps;

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: env.CORS_ALLOWED_ORIGINS,
      credentials: true,
      methods: ['GET', 'POST'],
    },
    serveClient: false,
    pingTimeout: 20_000,
    pingInterval: 25_000,
  });

  // Authenticate every WebSocket upgrade handshake using the HttpOnly JWT cookie.
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const token = cookies[ACCESS_COOKIE_NAME];
      if (!token) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }

      const claims = verifyAccessToken(token, env.JWT_ACCESS_SECRET);
      if (checks?.isUserActive) {
        const active = await checks.isUserActive(claims.sub);
        if (!active) {
          next(new Error('ACCOUNT_INACTIVE'));
          return;
        }
      }

      const user: AuthenticatedUser = {
        id: claims.sub,
        email: claims.email,
        roles: claims.roles,
        permissions: getPermissionsForRoles(claims.roles),
        hospitalId: claims.hospitalId,
        canAuthorClinicalRequirements: claims.canAuthorClinicalRequirements,
      };
      socket.data.user = user;
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as AuthenticatedUser;
    logger.info({ socketId: socket.id, userId: user.id }, 'Authenticated Socket.IO client connected');

    socket.on(
      'room:join',
      async (payload: JoinRoomPayload, ack?: (response: SocketAckResponse) => void) => {
        const room = typeof payload?.room === 'string' ? payload.room.trim() : '';
        if (!room) {
          ack?.({ ok: false, error: 'INVALID_ROOM' });
          return;
        }

        try {
          const allowed = await canJoinRoom(user, room, checks);
          if (!allowed) {
            logger.warn({ socketId: socket.id, userId: user.id, room }, 'Denied Socket.IO room:join');
            ack?.({ ok: false, error: 'FORBIDDEN' });
            return;
          }

          await socket.join(room);
          ack?.({ ok: true });
        } catch (error) {
          logger.error(
            {
              socketId: socket.id,
              userId: user.id,
              err: error instanceof Error ? { name: error.name, message: error.message } : error,
            },
            'Error authorising Socket.IO room:join',
          );
          ack?.({ ok: false, error: 'INTERNAL_ERROR' });
        }
      },
    );

    socket.on(
      'room:leave',
      async (payload: JoinRoomPayload, ack?: (response: SocketAckResponse) => void) => {
        const room = typeof payload?.room === 'string' ? payload.room.trim() : '';
        if (room) {
          await socket.leave(room);
        }
        ack?.({ ok: true });
      },
    );

    socket.on('disconnect', (reason) => {
      logger.info({ socketId: socket.id, userId: user.id, reason }, 'Socket.IO client disconnected');
    });

    socket.on('error', (error) => {
      logger.error(
        { socketId: socket.id, userId: user.id, err: { name: error.name, message: error.message } },
        'Socket.IO socket error',
      );
    });
  });

  return io;
}

export async function closeSocketServer(io: SocketIOServer): Promise<void> {
  await new Promise<void>((resolve) => {
    io.close(() => resolve());
  });
}

/**
 * Broadcasts a committed, validated ambulance location update ONLY to authorised rooms.
 */
export function emitAmbulanceLocationUpdated(
  io: SocketIOServer,
  event: AmbulanceLocationBroadcastEvent,
): void {
  const rooms = ['control-room', 'coordinators', `ambulance:${event.ambulanceId}`];
  if (event.incidentId) {
    rooms.push(`incident:${event.incidentId}`);
  }
  io.to(rooms).emit('ambulance:location_updated', event);
}

export interface IncidentRealtimeEvent {
  type:
    | 'incident:created'
    | 'incident:status_changed'
    | 'ambulance:assigned'
    | 'assignment:status_changed';
  incidentId: string;
  incidentCode?: string;
  ambulanceId?: string | null;
  previousAmbulanceId?: string | null;
  hospitalId?: string | null;
  assignmentId?: string;
  status?: string;
  fromStatus?: string | null;
  toStatus?: string;
  severityLevel?: string;
  isSimulated?: boolean;
  timestamp: string;
}

/**
 * Broadcasts committed incident and assignment lifecycle events ONLY to authorised rooms.
 */
export function emitIncidentRealtimeEvent(
  io: SocketIOServer,
  event: IncidentRealtimeEvent,
): void {
  const rooms = new Set<string>(['control-room', 'coordinators', `incident:${event.incidentId}`]);
  if (event.ambulanceId) {
    rooms.add(`ambulance:${event.ambulanceId}`);
  }
  if (event.previousAmbulanceId) {
    rooms.add(`ambulance:${event.previousAmbulanceId}`);
  }
  if (event.hospitalId) {
    rooms.add(`hospital:${event.hospitalId}`);
  }
  io.to([...rooms]).emit(event.type, event);
}

export interface WorkflowRealtimeEvent {
  type:
    | 'clinical_requirement:submitted'
    | 'verification:recorded'
    | 'recommendation:generated'
    | 'referral:created'
    | 'referral:sent'
    | 'referral:responded'
    | 'referral:withdrawn'
    | 'destination:selected'
    | 'transfer:updated';
  incidentId: string;
  hospitalId?: string | null;
  referralId?: string | null;
  status?: string;
  timestamp: string;
}

/**
 * Broadcasts committed clinical, verification, recommendation, referral, destination,
 * and transfer workflow events ONLY to authorised rooms.
 */
export function emitWorkflowRealtimeEvent(
  io: SocketIOServer,
  event: WorkflowRealtimeEvent,
): void {
  const rooms = new Set<string>(['control-room', 'coordinators', `incident:${event.incidentId}`]);
  if (event.hospitalId) {
    rooms.add(`hospital:${event.hospitalId}`);
  }
  io.to([...rooms]).emit(event.type, event);
}
