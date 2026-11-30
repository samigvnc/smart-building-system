/**
 * Veritabanı yokken kullanılan yedek: Core Engine ekibinin geliştirme CSV'leri
 * (src/main/resources/data). `npm run seed:dev` ile DB'ye yazılan verinin aynısıdır.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BuildingType } from '../types/energy.types';
import { parseCsv, toNonNegativeNumber } from '../utils/csv';
import { DayValues, SimulationDataRepository } from './simulation-data.repository';

const DATA_DIR = path.resolve(__dirname, '../../../src/main/resources/data');

function readProfile(file: string): DayValues {
  const values: DayValues = new Array(24).fill(undefined);
  for (const row of parseCsv(fs.readFileSync(path.join(DATA_DIR, file), 'utf-8'))) {
    values[Number(row['hour'])] = toNonNegativeNumber(row['value'], `${file} value`);
  }
  return values;
}

export class CsvSimulationDataRepository implements SimulationDataRepository {
  public async getDemandForDay(): Promise<Map<BuildingType, DayValues>> {
    return new Map(
      Object.values(BuildingType).map((type) => [type, readProfile(`dev/${type.toLowerCase()}.csv`)])
    );
  }

  public async getSolarForDay(): Promise<DayValues> {
    return readProfile('solar.csv');
  }

  public async getPriceProfile(): Promise<DayValues> {
    return readProfile('price.csv');
  }

  public async findLatestCompleteDay(): Promise<string> {
    return '2026-01-01';
  }
}
