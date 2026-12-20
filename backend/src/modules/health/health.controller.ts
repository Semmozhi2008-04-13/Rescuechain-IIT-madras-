import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';
import type { HealthService } from './health.service';

export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  getHealth = (req: Request, res: Response): void => {
    sendSuccess(req, res, this.healthService.getLiveness(), 200);
  };

  getLive = (req: Request, res: Response): void => {
    sendSuccess(req, res, this.healthService.getLiveness(), 200);
  };

  getReady = async (req: Request, res: Response): Promise<void> => {
    const { httpStatus, body } = await this.healthService.getReadiness();
    sendSuccess(req, res, body, httpStatus);
  };
}
