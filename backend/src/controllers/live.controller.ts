/** Canlı mod uçları. Hesaplar Java Core Engine'de, veri çekme live/ modüllerinde yapılır. */
import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { getLiveServices } from '../live/live.container';
import { addDays, trDateString } from '../live/time';

import { batteryConfigSchema, customStrategyConfigSchema } from '../validators/simulation.validator';

const planSchema = z.object({
  batteryConfig: batteryConfigSchema.optional(),
  customStrategyConfig: customStrategyConfigSchema.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tarih YYYY-MM-DD biçiminde olmalıdır.').optional(),
  batteryCapacityKwh: z.number().finite().positive().optional(),
  initialSocPercent: z.number().min(0).max(100).optional(),
  outage: z
    .object({ startHour: z.number().int().min(0).max(23), durationHours: z.number().int().min(1).max(24) })
    .optional(),
});

export class LiveController {
  /** GET /api/live/status */
  public status = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.status(200).json({ success: true, ...(await getLiveServices().status.status()) });
    } catch (error) {
      next(error);
    }
  };

  /** POST /api/live/plan  (gövde isteğe bağlı) */
  public plan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = planSchema.parse(req.body ?? {});
      res.status(200).json({ success: true, ...(await getLiveServices().plan.plan(body)) });
    } catch (error) {
      next(error);
    }
  };

  /** GET /api/live/yesterday: dünün gerçekleşmiş verisiyle geriye dönük sonuç */
  public yesterday = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const date = addDays(trDateString(), -1);
      res.status(200).json({ success: true, ...(await getLiveServices().plan.plan({ date })) });
    } catch (error) {
      next(error);
    }
  };

  /** POST /api/live/sync: veriyi hemen yenile (sunum öncesi elle tetiklemek için) */
  public sync = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.status(200).json({ success: true, reports: await getLiveServices().sync.syncRecent() });
    } catch (error) {
      next(error);
    }
  };
}
