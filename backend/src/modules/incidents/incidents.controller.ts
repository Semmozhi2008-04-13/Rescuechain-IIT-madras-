import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';
import type { RequestActor } from '../users/users.service';
import type { IncidentsService } from './incidents.service';
import type {
  AssignAmbulanceInput,
  CreateIncidentInput,
  ListIncidentsQuery,
  ReassignAmbulanceInput,
  UpdateAssignmentStatusInput,
  UpdateIncidentStatusInput,
} from './incidents.types';

function extractActor(req: Request): RequestActor {
  return {
    id: req.user!.id,
    roles: req.user!.roles,
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class IncidentsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.incidentsService.createIncident(
      req.body as CreateIncidentInput,
      extractActor(req),
    );
    sendSuccess(req, res, detail, 201);
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const user = req.user!;
    const query = req.query as unknown as ListIncidentsQuery;
    const seeAll =
      user.roles.includes('ADMIN') ||
      user.roles.includes('CONTROL_ROOM_OPERATOR') ||
      user.roles.includes('EMERGENCY_COORDINATOR');

    const { rows, total } = await this.incidentsService.listIncidents(query, {
      seeAll,
      crewUserId:
        user.roles.includes('MEDICAL_STAFF') || user.roles.includes('AMBULANCE_DRIVER')
          ? user.id
          : undefined,
      hospitalId: user.roles.includes('HOSPITAL_REPRESENTATIVE') ? user.hospitalId : null,
    });

    sendSuccess(req, res, rows, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.incidentsService.getIncidentDetails(req.params.id as string);
    sendSuccess(req, res, detail, 200);
  };

  updateStatus = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.incidentsService.updateIncidentStatus(
      req.params.id as string,
      req.body as UpdateIncidentStatusInput,
      extractActor(req),
    );
    sendSuccess(req, res, detail, 200);
  };

  assignAmbulance = async (req: Request, res: Response): Promise<void> => {
    const assignment = await this.incidentsService.assignAmbulance(
      req.params.id as string,
      req.body as AssignAmbulanceInput,
      extractActor(req),
    );
    sendSuccess(req, res, assignment, 201);
  };

  reassignAmbulance = async (req: Request, res: Response): Promise<void> => {
    const result = await this.incidentsService.reassignAmbulance(
      req.params.id as string,
      req.body as ReassignAmbulanceInput,
      extractActor(req),
    );
    sendSuccess(req, res, result, 200);
  };

  getAssignmentHistory = async (req: Request, res: Response): Promise<void> => {
    const history = await this.incidentsService.getAssignmentHistory(req.params.id as string);
    sendSuccess(req, res, history, 200);
  };

  updateAssignmentStatus = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.incidentsService.updateAssignmentStatus(
      req.params.assignmentId as string,
      req.body as UpdateAssignmentStatusInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };
}
