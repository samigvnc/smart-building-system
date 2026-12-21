import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { LiveDemandModelService } from './src/live/live-demand-model.service';
import { recommendSystemScale, type BuildingConfigInput } from './src/live/building-profiles';

const model = new LiveDemandModelService();

const scenarios: {
    name: string;
    date: string;
    temp: number;
    sunshine: number;
    sunrise: number;
    sunset: number;
    config: BuildingConfigInput;
}[] = [
    {
        name: 'Antalya Commercial',
        date: '2026-07-15',
        temp: 35,
        sunshine: 0.8,
        sunrise: 6,
        sunset: 20,
        config: {
            type: 'COMMERCIAL',
            areaSqm: 10000,
            hasElevator: true,
            elevatorCount: 4,
            hvacSystem: 'AC_COOLING_GAS_HEATING',
            insulationLevel: 'LOW',
            evChargerCount: 0
        }
    },
    {
        name: 'Erzurum Residential',
        date: '2026-01-14',
        temp: -5,
        sunshine: 0.35,
        sunrise: 8,
        sunset: 17,
        config: {
            type: 'RESIDENTIAL',
            areaSqm: 5000,
            hasElevator: true,
            elevatorCount: 2,
            hvacSystem: 'ELECTRIC_HEAT_PUMP',
            insulationLevel: 'MEDIUM',
            evChargerCount: 4
        }
    },
    {
        name: 'Istanbul Healthcare',
        date: '2026-12-16',
        temp: 8,
        sunshine: 0.45,
        sunrise: 8,
        sunset: 17,
        config: {
            type: 'HEALTHCARE',
            areaSqm: 10000,
            hasElevator: true,
            elevatorCount: 2,
            hvacSystem: 'AC_COOLING_GAS_HEATING',
            insulationLevel: 'MEDIUM',
            evChargerCount: 0,
            hasCriticalInfra: true
        }
    }
];

const rows: Record<string, any>[] = [];
const raw: any[] = [];

for (const s of scenarios) {
    const demand = model.generate({
        date: s.date,
        temperaturesC: Array(24).fill(s.temp),
        buildingConfig: s.config
    });

    const scale = recommendSystemScale(demand.config.areaSqm);
    const capacity = scale.batteryCapacityKwh;
    const power = capacity / 4;

    const lines = [
        'task validation',
        `battery ${capacity} ${capacity / 2}`,
        `batteryConfig ${power} ${power} 0.95 0.95`,
        'smart 25 3 3 true',
        'custom 25 3 3 true true',
        'critical LABORATORY',
        'scenario GRID_OUTAGE 18 20 1'
    ];

    let solarTotal = 0;

    for (let h = 0; h < 24; h++) {
        const solar = h > s.sunrise && h < s.sunset
            ? scale.solarKwp * 0.8 * s.sunshine *
              Math.sin(Math.PI * (h - s.sunrise) /
              (s.sunset - s.sunrise))
            : 0;

        const price = h < 6 ? 1.5 : h < 18 ? 2.5 : 4.5;

        solarTotal += solar;

        lines.push(`hour ${h} ${solar} true true ${price}`);

        for (const [type, values] of demand.byBuilding) {
            const load = Math.round(values[h] * 256) / 256;
            lines.push(`load ${type} ${type === 'LABORATORY'} ${load}`);
        }
    }

    const enginePath = path.join(
        os.homedir(), 'GridGuardian-github/backend/engine/out'
    );

    const execution = spawnSync('java', [
        '-cp', enginePath,
        'com.gridguardian.backend.BackendEngineBridge'
    ], {
        input: lines.join('\n') + '\n',
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024
    });

    if (execution.status !== 0) {
        throw new Error(execution.stderr);
    }

    const response = JSON.parse(execution.stdout);

    if (response.status !== 'OK') {
        throw new Error(response.errorMessage);
    }

    const highInsulation = s.name === 'Antalya Commercial'
        ? model.generate({
            date: s.date,
            temperaturesC: Array(24).fill(s.temp),
            buildingConfig: { ...s.config, insulationLevel: 'HIGH' }
        }).breakdown
        : null;

    console.log('\nSCENARIO:', s.name);
    console.log('DEMAND:', demand.breakdown);
    console.log('BATTERY:', capacity, 'kWh');
    console.log('SOLAR:', solarTotal.toFixed(2), 'kWh');

    if (highInsulation) {
        console.log('HIGH INSULATION DEMAND:', highInsulation);
    }

    raw.push({
        scenario: s,
        demand: demand.breakdown,
        batteryCapacityKwh: capacity,
        solarKwh: solarTotal,
        highInsulation,
        response
    });

    for (const strategy of ['basic', 'smart', 'custom']) {
        const result = response.result[strategy];

        const criticalUnserved = result.hourlyResults.reduce(
            (total: number, h: any) => total +
            h.buildingResults
                .filter((b: any) => b.critical)
                .reduce((a: number, b: any) => a + b.unservedEnergyKwh, 0),
            0
        );

        const row = {
            scenario: s.name,
            strategy,
            demandKwh: demand.breakdown.totalKwh,
            criticalSharePercent: demand.breakdown.criticalSharePercent,
            solarKwh: +solarTotal.toFixed(2),
            costTl: +result.summary.totalCost.toFixed(2),
            unservedKwh: +result.summary.unservedEnergyKwh.toFixed(2),
            criticalUnservedKwh: +criticalUnserved.toFixed(2),
            batteryLossKwh: +result.summary.totalBatteryLossKwh.toFixed(2),
            finalSocKwh: +result.summary.finalBatterySocKwh.toFixed(2)
        };

        rows.push(row);
        console.log(row);
    }
}

const desktop = path.join(os.homedir(), 'Desktop');
const keys = Object.keys(rows[0]);

fs.writeFileSync(
    path.join(desktop, 'GridGuardian_building_scenarios.csv'),
    keys.join(',') + '\n' +
    rows.map(row => keys.map(key => row[key]).join(',')).join('\n') + '\n'
);

fs.writeFileSync(
    path.join(desktop, 'GridGuardian_building_scenarios.json'),
    JSON.stringify(raw, null, 2) + '\n'
);

console.log('\nSCENARIO VALIDATION: COMPLETED');
