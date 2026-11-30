import { ENV } from '../config/env';
import { RabbitMqSimulationEngineClient, SimulationEngineClient } from './core-engine.client';
import { JavaProcessSimulationEngineClient } from './java-engine.client';

/** CORE_ENGINE_MODE ayarına göre simülasyon motoru istemcisini seçer. */
export function createSimulationEngineClient(): SimulationEngineClient {
  return ENV.SIMULATION.ENGINE_MODE === 'rabbitmq'
    ? new RabbitMqSimulationEngineClient()
    : new JavaProcessSimulationEngineClient();
}
