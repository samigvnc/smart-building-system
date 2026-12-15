/** Canlı mod uçları. Hesaplar Java Core Engine'de, veri çekme live/ modüllerinde yapılır. */
import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { getLiveServices } from '../live/live.container';
import { listLocationsResponse, LocationSelector } from '../live/locations';
import { addDays, trDateString } from '../live/time';
import { batteryConfigSchema, customStrategyConfigSchema } from '../validators/simulation.validator';

export const customLocationSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  lat: z
    .number()
    .finite()
    .min(-90, 'Enlem -90 ile 90 arasında olmalıdır.')
    .max(90, 'Enlem -90 ile 90 arasında olmalıdır.'),
  lon: z
    .number()
    .finite()
    .min(-180, 'Boylam -180 ile 180 arasında olmalıdır.')
    .max(180, 'Boylam -180 ile 180 arasında olmalıdır.'),
  province: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
});

const optionalQueryNumber = z.preprocess((v) => {
  if (v === undefined || v === null || v === '') return undefined;
  return Number(v);
}, z.number().finite().optional());

export const locationQuerySchema = z
  .object({
    locationId: z.string().trim().min(1).max(80).optional(),
    lat: optionalQueryNumber,
    lon: optionalQueryNumber,
    name: z.string().trim().min(1).max(100).optional(),
    province: z.string().trim().max(100).optional(),
    district: z.string().trim().max(100).optional(),
  })
  .superRefine((val, ctx) => {
    const hasLat = val.lat !== undefined;
    const hasLon = val.lon !== undefined;
    if (hasLat !== hasLon) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasLat ? 'lon' : 'lat'],
        message: 'Özel koordinat için enlem (lat) ve boylam (lon) birlikte verilmelidir.',
      });
    }
    if (hasLat && (val.lat! < -90 || val.lat! > 90)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lat'], message: 'Enlem -90 ile 90 arasında olmalıdır.' });
    }
    if (hasLon && (val.lon! < -180 || val.lon! > 180)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lon'], message: 'Boylam -180 ile 180 arasında olmalıdır.' });
    }
  });

export const planSchema = z.object({
  locationId: z.string().trim().min(1).max(80).optional(),
  location: customLocationSchema.optional(),
  batteryConfig: batteryConfigSchema.optional(),
  customStrategyConfig: customStrategyConfigSchema.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tarih YYYY-MM-DD biçiminde olmalıdır.').optional(),
  batteryCapacityKwh: z.number().finite().positive().optional(),
  initialSocPercent: z.number().min(0).max(100).optional(),
  outage: z
    .object({ startHour: z.number().int().min(0).max(23), durationHours: z.number().int().min(1).max(24) })
    .optional(),
});

export const syncSchema = z.object({
  locationId: z.string().trim().min(1).max(80).optional(),
  location: customLocationSchema.optional(),
});

export function parseLocationQuery(query: Request['query']): LocationSelector {
  const parsed = locationQuerySchema.parse(query);
  if (parsed.lat !== undefined && parsed.lon !== undefined) {
    return {
      location: {
        name: parsed.name,
        lat: parsed.lat,
        lon: parsed.lon,
        province: parsed.province,
        district: parsed.district,
      },
    };
  }
  return { locationId: parsed.locationId };
}

export class LiveController {
  /** GET /api/live/locations */
  public locations = (_req: Request, res: Response): void => {
    res.status(200).json({ success: true, ...listLocationsResponse() });
  };

  /** GET /api/live/status?locationId=... */
  public status = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const selector = parseLocationQuery(req.query);
      res.status(200).json({ success: true, ...(await getLiveServices().status.status(new Date(), selector)) });
    } catch (error) {
      next(error);
    }
  };

  /** POST /api/live/plan  (gövde isteğe bağlı; locationId veya özel location desteklenir) */
  public plan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = planSchema.parse(req.body ?? {});
      res.status(200).json({ success: true, ...(await getLiveServices().plan.plan(body)) });
    } catch (error) {
      next(error);
    }
  };

  /** GET /api/live/yesterday?locationId=...: dünün gerçekleşmiş verisiyle geriye dönük sonuç */
  public yesterday = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const selector = parseLocationQuery(req.query);
      const date = addDays(trDateString(), -1);
      res.status(200).json({ success: true, ...(await getLiveServices().plan.plan({ date, ...selector })) });
    } catch (error) {
      next(error);
    }
  };

  /** POST /api/live/sync: veriyi hemen yenile (isteğe bağlı locationId / location ile) */
  public sync = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const fromQuery = parseLocationQuery(req.query);
      const fromBody = syncSchema.parse(req.body ?? {});
      const selector: LocationSelector =
        fromBody.location || fromBody.locationId ? fromBody : fromQuery;
      res.status(200).json({ success: true, reports: await getLiveServices().sync.syncRecent(new Date(), selector) });
    } catch (error) {
      next(error);
    }
  };
}
