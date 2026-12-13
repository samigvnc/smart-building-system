# Realistic Battery Model

## Overview

The battery model supports configurable charging and
discharging power limits, energy efficiency and energy losses.

The same battery configuration is applied independently to
Basic, Smart and Custom strategies.

## Example Configuration

| Parameter | Value |
|---|---:|
| Battery capacity | 2000 kWh |
| Initial stored energy | 1000 kWh |
| Maximum charging power | 500 kW |
| Maximum discharging power | 500 kW |
| Charging efficiency | 95% |
| Discharging efficiency | 95% |
| Round-trip efficiency | 90.25% |
| Simulation time step | 1 hour |

These values are illustrative simulation parameters,
not specifications of a measured physical battery.

## Energy Model

Stored energy = Charging energy * Charging efficiency

Withdrawn energy = Delivered energy / Discharging efficiency

Charging loss = Charging energy - Stored energy

Discharging loss = Withdrawn energy - Delivered energy

The battery state of charge remains between zero and
the configured battery capacity.

## API Integration

The optional batteryConfig object is supported by:

- POST /api/simulation/run
- POST /api/live/plan

Example:

```json
{
  "batteryConfig": {
    "maxChargePowerKw": 500,
    "maxDischargePowerKw": 500,
    "chargeEfficiency": 0.95,
    "dischargeEfficiency": 0.95
  }
}
```

New reporting fields:

- batteryLossKwh
- totalBatteryLossKwh

Requests without batteryConfig continue to use the ideal
battery model for backward compatibility.

## Experimental Evaluation

Historical simulation date: 2017-07-12.

Five scenarios were evaluated using three strategies
and two battery models, producing 30 experiment results.

Scenarios:

- Normal day
- Cloudy day
- Grid outage
- Demand spike
- Battery failure

Results:

- experiments/battery_baseline.csv
- experiments/battery_realistic.csv

Under the realistic battery model, Smart reduced
normal-day cost by approximately 5.28% compared to Basic.

During the outage scenario, Smart reduced unserved
energy from 2340.12 kWh to 440.12 kWh,
an improvement of approximately 81.19%.

## Validation

- 59 Java tests passed.
- 50 backend tests passed.
- TypeScript compilation passed.
- Java engine compilation passed.
- Live API battery configuration test passed.

## Limitations

The historical experiments cover one representative day.
Different final battery states affect cost comparisons.

Battery degradation, temperature effects and physical
battery measurements are not included.

The frontend does not yet expose battery configuration.
The legacy single-step simulation retains the ideal model.

The model uses configurable rule-based strategies,
not machine learning.
