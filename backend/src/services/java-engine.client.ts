import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ENV } from '../config/env';
import { AppError } from '../middlewares/error.middleware';
import {
  BuildingLoad,
  HourlyResult,
  SimulationEngineRequest,
  SimulationEngineResponse,
  SmartStrategyConfig,
  CustomStrategyConfig,
} from '../types/simulation-contract';
import { hourlyResultSchema } from '../validators/simulation.validator';
import { SimulationEngineClient, parseEngineResponse } from './core-engine.client';

const BRIDGE_CLASS = 'com.gridguardian.backend.BackendEngineBridge';

/** İsteği köprünün okuduğu satır tabanlı biçime çevirir (backend/engine/BackendEngineBridge.java). */
export function encodeEngineRequest(request: SimulationEngineRequest): string {
  const smart = request.smartStrategyConfig;
  const lines = [
    `task ${request.taskId}`,
    `battery ${request.batteryCapacityKwh} ${request.initialBatterySocKwh}`,
    `smart ${smart.minimumReservePercent} ${smart.highPriceThreshold} ${smart.outageLookAheadHours} ${smart.gridChargingEnabled ?? false}`,
    ...request.criticalBuildings.map((type) => `critical ${type}`),
    ...request.scenarioConditions.map((c) => `scenario ${c.type} ${c.startHour} ${c.endHour} ${c.factor}`),
  ];
  if (request.batteryConfig) {
    const battery = request.batteryConfig;

    lines.push(
      `batteryConfig ${battery.maxChargePowerKw} ${battery.maxDischargePowerKw} ${battery.chargeEfficiency} ${battery.dischargeEfficiency}`
    );
  }
  if (request.customStrategyConfig) {
    const custom = request.customStrategyConfig;

    lines.push(
      `custom ${custom.minimumReservePercent} ${custom.highPriceThreshold} ${custom.outagePreparationHours} ${custom.useBatteryForHighPrice} ${custom.prioritizeCriticalBuildings}`
    );
  }
  for (const h of request.hourlyInputs) {
    lines.push(
      `hour ${h.hour} ${h.solarGenerationKwh} ${h.gridAvailable} ${h.batteryAvailable} ${h.gridPricePerKwh}`,
      ...h.buildingLoads.map((l) => `load ${l.buildingType} ${l.critical} ${l.demandKwh}`)
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Tek saatlik adım (frontend'in simulate-step isteği). */
export interface EngineStepRequest {
  taskId: string;
  strategy: 'BASIC' | 'SMART' | 'CUSTOM';
customStrategyConfig?: CustomStrategyConfig;
  batteryCapacityKwh: number;
  batterySocKwh: number;
  smartStrategyConfig: SmartStrategyConfig;
  solarGenerationKwh: number;
  gridAvailable: boolean;
  gridPricePerKwh: number;
  buildingLoads: BuildingLoad[];
}

export interface EngineStepResponse {
  taskId: string;
  status: 'OK' | 'ERROR';
  errorMessage?: string;
  result?: HourlyResult;
}

export function encodeStepRequest(request: EngineStepRequest): string {
  const smart = request.smartStrategyConfig;
  const custom = request.customStrategyConfig;

  return [
    `task ${request.taskId}`,
    `step ${request.strategy}`,
    `battery ${request.batteryCapacityKwh} ${request.batterySocKwh}`,
    `smart ${smart.minimumReservePercent} ${smart.highPriceThreshold} ${smart.outageLookAheadHours} ${smart.gridChargingEnabled ?? false}`,
    ...(custom ? [
      `custom ${custom.minimumReservePercent} ${custom.highPriceThreshold} ${custom.outagePreparationHours} ${custom.useBatteryForHighPrice} ${custom.prioritizeCriticalBuildings}`
    ] : []),
    `hour 0 ${request.solarGenerationKwh} ${request.gridAvailable} true ${request.gridPricePerKwh}`,
    ...request.buildingLoads.map((l) => `load ${l.buildingType} ${l.critical} ${l.demandKwh}`),
    '',
  ].join('\n');
}

/**
 * Java simülasyon motorunu yerel bir süreç olarak çalıştırır: her istek için `java` başlatılır,
 * istek stdin'den verilir, yanıt stdout'tan okunur. Mesaj kuyruğu veya ayrı bir servis gerekmez.
 */
export class JavaProcessSimulationEngineClient implements SimulationEngineClient {
  constructor(
    private readonly classesDir: string = ENV.SIMULATION.ENGINE_CLASSES_DIR,
    private readonly javaBin: string = ENV.SIMULATION.JAVA_BIN,
    private readonly timeoutMs: number = ENV.SIMULATION.CORE_ENGINE_TIMEOUT_MS
  ) {}

  public async run(request: SimulationEngineRequest): Promise<SimulationEngineResponse> {
    return parseEngineResponse(await this.call(encodeEngineRequest(request)));
  }

  public async runStep(request: EngineStepRequest): Promise<EngineStepResponse> {
    const raw = (await this.call(encodeStepRequest(request))) as EngineStepResponse;
    if (raw.status === 'ERROR') return raw;
    const result = hourlyResultSchema.safeParse(raw.result);
    if (!result.success) {
      throw new AppError('Simülasyon motoru beklenmeyen biçimde yanıt verdi.', 502);
    }
    return { taskId: raw.taskId, status: 'OK', result: result.data as HourlyResult };
  }

  private async call(input: string): Promise<unknown> {
    const classFile = path.join(this.classesDir, ...BRIDGE_CLASS.split('.')) + '.class';
    if (!fs.existsSync(classFile)) {
      throw new AppError('Simülasyon motoru derlenmemiş. backend klasöründe `npm run engine:build` çalıştırın.', 503);
    }
    const output = await this.execute(input);

    try {
      return JSON.parse(output);
    } catch {
      throw new AppError('Simülasyon motoru geçerli JSON döndürmedi.', 502, { output: output.slice(0, 500) });
    }
  }

  private execute(input: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.javaBin, ['-cp', this.classesDir, BRIDGE_CLASS], { windowsHide: true });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];

      const timer = setTimeout(() => {
        child.kill();
        reject(new AppError(`Simülasyon motoru ${this.timeoutMs} ms içinde yanıt vermedi.`, 504));
      }, this.timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
      // Süreç erken kapanırsa stdin yazımı EPIPE verir; asıl hata 'close' içinde raporlanır
      child.stdin.on('error', () => undefined);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new AppError('Java çalıştırılamadı. JDK kurulu mu, JAVA_BIN doğru mu?', 503, { reason: err.message }));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve(Buffer.concat(stdout).toString('utf-8'));
          return;
        }
        reject(
          new AppError('Simülasyon motoru hata ile kapandı.', 502, {
            exitCode: code,
            reason: Buffer.concat(stderr).toString('utf-8').slice(0, 500),
          })
        );
      });

      child.stdin.end(input);
    });
  }
}
