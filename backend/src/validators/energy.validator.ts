/** Frontend'in (index.html) kullandığı /api/energy/* istek şemaları. */
import { z } from 'zod';
import { BuildingType } from '../types/energy.types';
import { customStrategyConfigSchema } from './simulation.validator';

const nonNegative = z.number().finite().min(0);

const buildingDemandSchema = z.object({
  id: z.string().min(1, 'Bina ID zorunludur.'),
  name: z.string().min(1, 'Bina adı zorunludur.'),
  type: z.nativeEnum(BuildingType, {
    errorMap: () => ({ message: `Geçersiz bina tipi. Değerler: ${Object.values(BuildingType).join(', ')}` }),
  }),
  isCritical: z.boolean(),
  demandKWh: nonNegative,
});

const batteryStateSchema = z
  .object({
    currentCapacityKWh: nonNegative,
    maxCapacityKWh: z.number().finite().positive(),
    minReservePercent: z.number().min(0).max(100).default(20),
  })
  .refine((v) => v.currentCapacityKWh <= v.maxCapacityKWh, {
    path: ['currentCapacityKWh'],
    message: 'Batarya mevcut kapasitesi maksimum kapasiteyi aşamaz.',
  });

export const simulateStepSchema = z.object({
  strategy: z.enum(['BASIC', 'SMART', 'CUSTOM'], {
    errorMap: () => ({ message: 'Strateji BASIC, SMART veya CUSTOM olmalıdır.' }),
  }),
  customStrategyConfig: customStrategyConfigSchema.optional(),
  environment: z.object({
    timestamp: z.string(),
    solarGenerationKWh: nonNegative,
    buildings: z.array(buildingDemandSchema).min(1, 'En az bir bina verisi gereklidir.'),
    battery: batteryStateSchema,
    isGridAvailable: z.boolean(),
    gridElectricityPrice: nonNegative,
    priceThresholdCheap: nonNegative.optional(),
  }),
});

export const runScenarioSchema = z
  .object({
    scenarioName: z.string().max(200).default('24 Saatlik Basic / Smart Karşılaştırması'),
    // Core Engine tam 24 saatlik girdi ister
    durationHours: z.literal(24, { errorMap: () => ({ message: 'Simülasyon süresi 24 saat olmalıdır.' }) }).default(24),
    gridOutageStartHour: z.number().int().min(0).max(23).optional(),
    gridOutageDurationHours: z.number().int().min(0).max(24).optional(),
    cloudyDayFactor: z.number().min(0).max(1).default(1),
    batteryCapacityKWh: z.number().finite().positive().default(120),
    initialBatteryKWh: nonNegative.default(60),
    priceModel: z.enum(['FLAT', 'TIME_OF_USE']).default('TIME_OF_USE'),
  })
  .refine((v) => v.initialBatteryKWh <= v.batteryCapacityKWh, {
    path: ['initialBatteryKWh'],
    message: 'Başlangıç batarya seviyesi batarya kapasitesini aşamaz.',
  });

export type SimulateStepBody = z.infer<typeof simulateStepSchema>;
export type RunScenarioBody = z.infer<typeof runScenarioSchema>;
