/** Frontend'in (index.html) kullandığı adresler. Hesaplar Java Core Engine'de yapılır. */
import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { AppError } from '../middlewares/error.middleware';
import { saveStepDecision } from '../repositories/step-decision.repository';
import { toDecision, toStepRequest } from '../services/energy-step.service';
import { JavaProcessSimulationEngineClient } from '../services/java-engine.client';
import { ScenarioService } from '../services/scenario.service';
import { runScenarioSchema, simulateStepSchema } from '../validators/energy.validator';

export class EnergyController {
  // Tek adım hesabı yalnızca yerel Java köprüsünde var (kuyruk sözleşmesi 24 saatliktir)
  private stepEngine = new JavaProcessSimulationEngineClient();
  private scenarioService = new ScenarioService();

  /** POST /api/energy/simulate-step */
  public simulateStep = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = simulateStepSchema.parse(req.body);
      const response = await this.stepEngine.runStep(toStepRequest(randomUUID(), body));
      if (response.status === 'ERROR' || !response.result) {
        throw new AppError(`Core Engine adımı reddetti: ${response.errorMessage ?? 'sonuç yok'}`, 422);
      }
      const decision = toDecision(body, response.result);

      // Veritabanı kapalıysa hesaplanan karar yine de döndürülür
      let persisted = true;
      await saveStepDecision(body, decision).catch((err) => {
        persisted = false;
        console.warn('[Database] Karar kaydedilemedi:', err.message);
      });

      res.status(200).json({ success: true, persisted, data: decision });
    } catch (error) {
      next(error);
    }
  };

  /** POST /api/energy/run-scenario */
  public runScenario = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = runScenarioSchema.parse(req.body ?? {});
      res.status(200).json({ success: true, ...(await this.scenarioService.run(body)) });
    } catch (error) {
      next(error);
    }
  };
}
