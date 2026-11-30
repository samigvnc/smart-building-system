import { dbPool } from '../config/database';

/** Frontend'in tek adımlık simülasyonlarını saklar (tablo: step_decisions). */
export async function saveStepDecision(request: unknown, decision: unknown): Promise<void> {
  await dbPool.query(`INSERT INTO step_decisions (request, decision) VALUES ($1::jsonb, $2::jsonb)`, [
    JSON.stringify(request),
    JSON.stringify(decision),
  ]);
}
