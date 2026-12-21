import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { LiveDemandModelService } from './src/live/live-demand-model.service';

const desktop = path.join(os.homedir(), 'Desktop');
const data = JSON.parse(fs.readFileSync(
    path.join(desktop, 'GridGuardian_bdg2_validation_input.json'), 'utf8'
));

const model = new LiveDemandModelService();
const actual: number[] = [];
const predicted: number[] = [];
const rows = ['date,hour,temperatureC,measuredKwh,predictedKwh'];

const config = {
    type: 'OFFICE' as const,
    areaSqm: data.areaSqm,
    hasElevator: false,
    elevatorCount: 0,
    hvacSystem: 'AC_COOLING_GAS_HEATING' as const,
    insulationLevel: 'MEDIUM' as const,
    evChargerCount: 0,
    hasCriticalInfra: false
};

for (const day of data.days) {
    const result = model.generate({
        date: day.date,
        buildingConfig: config,
        temperaturesC: day.temperatures
    });

    for (let h = 0; h < 24; h++) {
        const a = day.measured[h];
        const p = result.hourlyTotalKwh[h];

        actual.push(a);
        predicted.push(p);

        rows.push([
            day.date, h, day.temperatures[h], a, p
        ].join(','));
    }
}

const n = actual.length;

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

const positive = actual.map((a, i) => a > 0
    ? Math.abs((a - predicted[i]) / a) : null)
    .filter((v): v is number => v !== null);

const meanA = sum(actual) / n;
const meanP = sum(predicted) / n;

let cross = 0;
let varianceA = 0;
let varianceP = 0;

for (let i = 0; i < n; i++) {
    const a = actual[i] - meanA;
    const p = predicted[i] - meanP;

    cross += a * p;
    varianceA += a * a;
    varianceP += p * p;
}

const correlationDenominator = Math.sqrt(varianceA * varianceP);

const output = {
    modelCommit: execSync('git rev-parse HEAD').toString().trim(),
    buildingId: data.buildingId,
    siteId: data.siteId,
    year: data.year,
    areaSqm: data.areaSqm,
    validDays: data.days.length,
    validHours: n,
    config,
    measuredKwh: sum(actual),
    predictedKwh: sum(predicted),
    mapeSamples: positive.length,
    mapePercent: positive.length
        ? sum(positive) / positive.length * 100 : null,
    maeKwh: sum(actual.map((a, i) =>
        Math.abs(a - predicted[i]))) / n,
    rmseKwh: Math.sqrt(sum(actual.map((a, i) =>
        (a - predicted[i]) ** 2)) / n),
    correlation: correlationDenominator > 0
        ? cross / correlationDenominator : null
};

fs.writeFileSync(
    path.join(desktop, 'GridGuardian_bdg2_validation_metrics.json'),
    JSON.stringify(output, null, 2) + '\n'
);

fs.writeFileSync(
    path.join(desktop, 'GridGuardian_bdg2_validation_hourly.csv'),
    rows.join('\n') + '\n'
);

console.log(JSON.stringify(output, null, 2));
console.log('CROSS-VALIDATION: COMPLETED');
