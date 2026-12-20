import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';
import type { RequestActor } from '../users/users.service';
import type { AmbulancesService } from './ambulances.service';
import type {
  AssignCrewInput,
  CreateAmbulanceInput,
  ListAmbulancesQuery,
  LocationHistoryQuery,
  RecordGpsLocationInput,
  UpdateAmbulanceInput,
} from './ambulances.types';

function extractActor(req: Request): RequestActor {
  return {
    id: req.user!.id,
    roles: req.user!.roles,
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class AmbulancesController {
  constructor(private readonly ambulancesService: AmbulancesService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ListAmbulancesQuery;
    const { rows, total } = await this.ambulancesService.list(query);
    sendSuccess(req, res, rows, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  };

  listAvailable = async (req: Request, res: Response): Promise<void> => {
    const rows = await this.ambulancesService.listAvailable();
    sendSuccess(req, res, rows, 200);
  };

  getMyActive = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.ambulancesService.getMyActiveAmbulance(req.user!.id);
    sendSuccess(req, res, detail, 200);
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.ambulancesService.getById(req.params.id as string);
    sendSuccess(req, res, detail, 200);
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const created = await this.ambulancesService.create(
      req.body as CreateAmbulanceInput,
      extractActor(req),
    );
    sendSuccess(req, res, created, 201);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.ambulancesService.update(
      req.params.id as string,
      req.body as UpdateAmbulanceInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };

  assignCrew = async (req: Request, res: Response): Promise<void> => {
    const assigned = await this.ambulancesService.assignCrew(
      req.params.id as string,
      req.body as AssignCrewInput,
      extractActor(req),
    );
    sendSuccess(req, res, assigned, 201);
  };

  endCrewShift = async (req: Request, res: Response): Promise<void> => {
    const ended = await this.ambulancesService.endCrewShift(
      req.params.id as string,
      req.params.crewAssignmentId as string,
      extractActor(req),
    );
    sendSuccess(req, res, ended, 200);
  };

  recordLocation = async (req: Request, res: Response): Promise<void> => {
    const result = await this.ambulancesService.recordLocation(
      req.params.id as string,
      req.body as RecordGpsLocationInput,
      extractActor(req),
    );
    sendSuccess(req, res, result, 201);
  };

  getLocationHistory = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as LocationHistoryQuery;
    const { rows, total } = await this.ambulancesService.getLocationHistory(
      req.params.id as string,
      query,
    );
    sendSuccess(req, res, rows, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  };
}
