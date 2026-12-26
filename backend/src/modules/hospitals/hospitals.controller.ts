import type { Request, Response } from 'express';
import { fetchNearbyOsmHospitals } from '../../integrations/overpass.client';
import { sendSuccess } from '../../utils/response';
import type { RequestActor } from '../users/users.service';
import type { HospitalsService } from './hospitals.service';
import type {
  CreateHospitalContactInput,
  CreateHospitalInput,
  ListHospitalsQuery,
  UpdateHospitalContactInput,
  UpdateHospitalInput,
  UpsertHospitalCapabilitiesInput,
  UpsertHospitalEquipmentInput,
  UpsertHospitalSpecialistsInput,
} from './hospitals.types';

function extractActor(req: Request): RequestActor {
  return {
    id: req.user!.id,
    roles: req.user!.roles,
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class HospitalsController {
  constructor(private readonly hospitalsService: HospitalsService) {}

  listCategories = async (req: Request, res: Response): Promise<void> => {
    const categories = await this.hospitalsService.listCategories();
    sendSuccess(req, res, categories, 200);
  };

  listCapabilities = async (req: Request, res: Response): Promise<void> => {
    const capabilities = await this.hospitalsService.listCapabilities();
    sendSuccess(req, res, capabilities, 200);
  };

  createCapability = async (req: Request, res: Response): Promise<void> => {
    const created = await this.hospitalsService.createCapability(
      req.body as { categoryId: string; code: string; name: string; description: string },
      extractActor(req),
    );
    sendSuccess(req, res, created, 201);
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ListHospitalsQuery;
    const { rows, total } = await this.hospitalsService.listHospitals(query);
    sendSuccess(req, res, rows, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  };

  discoverNearby = async (req: Request, res: Response): Promise<void> => {
    const q = req.query as unknown as {
      lat: number;
      lng: number;
      radiusMeters: number;
      capabilityCodes: string[];
      preferredCodes: string[];
    };
    const result = await this.hospitalsService.discoverNearby({
      lat: q.lat,
      lng: q.lng,
      radiusMeters: q.radiusMeters,
      mandatoryCapabilities: q.capabilityCodes ?? [],
      preferredCapabilities: q.preferredCodes ?? [],
    });
    sendSuccess(req, res, result, 200);
  };

  discoverOsmNearby = async (req: Request, res: Response): Promise<void> => {
    const q = req.query as unknown as {
      lat: number;
      lng: number;
      radiusMeters: number;
    };
    const result = await fetchNearbyOsmHospitals({
      latitude: q.lat,
      longitude: q.lng,
      radiusMeters: q.radiusMeters,
    });
    sendSuccess(req, res, result, 200);
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const detail = await this.hospitalsService.getHospitalById(req.params.id as string);
    sendSuccess(req, res, detail, 200);
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const created = await this.hospitalsService.createHospital(
      req.body as CreateHospitalInput,
      extractActor(req),
    );
    sendSuccess(req, res, created, 201);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.hospitalsService.updateHospital(
      req.params.id as string,
      req.body as UpdateHospitalInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };

  upsertCapabilities = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.hospitalsService.upsertCapabilities(
      req.params.id as string,
      req.body as UpsertHospitalCapabilitiesInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };

  upsertEquipment = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.hospitalsService.upsertEquipment(
      req.params.id as string,
      req.body as UpsertHospitalEquipmentInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };

  upsertSpecialists = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.hospitalsService.upsertSpecialists(
      req.params.id as string,
      req.body as UpsertHospitalSpecialistsInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };

  createContact = async (req: Request, res: Response): Promise<void> => {
    const created = await this.hospitalsService.createContact(
      req.params.id as string,
      req.body as CreateHospitalContactInput,
      extractActor(req),
    );
    sendSuccess(req, res, created, 201);
  };

  updateContact = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.hospitalsService.updateContact(
      req.params.id as string,
      req.params.contactId as string,
      req.body as UpdateHospitalContactInput,
      extractActor(req),
    );
    sendSuccess(req, res, updated, 200);
  };
}
