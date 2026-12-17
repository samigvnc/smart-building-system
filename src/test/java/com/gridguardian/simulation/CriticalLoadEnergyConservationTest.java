package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CriticalLoadEnergyConservationTest {

    private static final double EPS = 1e-6;

    @Test
    void allStrategiesShouldConserveEnergyAcrossCriticalLoadShares() {

        List<ScenarioCondition> conditions = List.of(
                ScenarioCondition.demandSpike(9, 20, 1.3),
                ScenarioCondition.gridOutage(5, 6),
                ScenarioCondition.gridOutage(18, 21),
                ScenarioCondition.batteryFailure(19, 19)
        );

        for (int share = 10; share <= 85; share++) {

            List<HourlyInput> inputs = new ArrayList<>();

            for (int h = 0; h < 24; h++) {
                double demand = 23.137 + h * 1.173;
                double critical = demand * share / 100.0;
                double standard = demand - critical;

                List<BuildingLoad> loads = List.of(
                        new BuildingLoad(
                                BuildingType.LABORATORY, true, critical),
                        new BuildingLoad(
                                BuildingType.DORMITORY, false, standard * 0.5),
                        new BuildingLoad(
                                BuildingType.LIBRARY, false, standard * 0.3),
                        new BuildingLoad(
                                BuildingType.CAFETERIA, false, standard * 0.2)
                );

                double total = loads.stream()
                        .mapToDouble(BuildingLoad::demandKwh).sum();

                double solar = h >= 8 && h <= 16
                        ? 14.27 + (h % 4) * 18.315 : 0;

                double price = h < 6 ? 1 : h < 18 ? 2 : 4;

                inputs.add(new HourlyInput(
                        h, total, loads, solar, true, true, price));
            }

            List<EnergyManagementStrategy> strategies = List.of(
                    new BasicStrategy(),
                    new SmartStrategy(
                            new SmartStrategyConfig(25, 3, 3, true)),
                    new CustomStrategy(
                            new CustomStrategyConfig(25, 3, 3, true, true))
            );

            for (EnergyManagementStrategy strategy : strategies) {

                List<HourlyResult> results = new SimulationEngine().run(
                        inputs,
                        new Battery(100, 50, 30, 25, 0.93, 0.91),
                        strategy, conditions);

                double previousSoc = 50;

                assertEquals(24, results.size());

                for (HourlyResult r : results) {

                    String context = strategy.getClass().getSimpleName()
                            + ", critical share=" + share
                            + ", hour=" + r.hour();

                    double served = r.buildingResults().stream()
                            .mapToDouble(BuildingEnergyResult::servedEnergyKwh)
                            .sum();

                    double unserved = r.buildingResults().stream()
                            .mapToDouble(BuildingEnergyResult::unservedEnergyKwh)
                            .sum();

                    assertEquals(r.demandKwh(),
                            served + unserved, EPS, context);

                    assertEquals(r.unservedEnergyKwh(),
                            unserved, EPS, context);

                    assertEquals(served,
                            r.solarToLoadKwh() + r.batteryToLoadKwh()
                            + r.gridToLoadKwh(), EPS, context);

                    assertEquals(r.solarAvailableKwh(),
                            r.solarToLoadKwh() + r.solarToBatteryKwh()
                            + r.curtailedSolarKwh(), EPS, context);

                    assertEquals(r.batterySocEndKwh(),
                            previousSoc + r.solarToBatteryKwh()
                            + r.gridToBatteryKwh() - r.batteryToLoadKwh()
                            - r.batteryLossKwh(), EPS, context);

                    assertTrue(r.batterySocEndKwh() >= 0, context);
                    assertTrue(r.batterySocEndKwh() <= 100 + EPS, context);
                    assertTrue(r.batteryLossKwh() >= 0, context);

                    for (BuildingEnergyResult b : r.buildingResults()) {
                        assertTrue(b.servedEnergyKwh() >= 0, context);
                        assertTrue(b.unservedEnergyKwh() >= 0, context);

                        assertEquals(b.demandKwh(),
                                b.servedEnergyKwh()
                                + b.unservedEnergyKwh(), EPS, context);
                    }

                    boolean outage = (r.hour() >= 5 && r.hour() <= 6)
                            || (r.hour() >= 18 && r.hour() <= 21);

                    if (outage) {
                        assertEquals(0, r.gridToLoadKwh(), EPS, context);
                        assertEquals(0, r.gridToBatteryKwh(), EPS, context);

                        double criticalDemand = r.buildingResults().stream()
                                .filter(BuildingEnergyResult::critical)
                                .mapToDouble(BuildingEnergyResult::demandKwh)
                                .sum();

                        double criticalServed = r.buildingResults().stream()
                                .filter(BuildingEnergyResult::critical)
                                .mapToDouble(BuildingEnergyResult::servedEnergyKwh)
                                .sum();

                        if (!(strategy instanceof BasicStrategy)) {
                            assertEquals(
                                    Math.min(criticalDemand, served),
                                    criticalServed, EPS, context);
                        }
                    }

                    previousSoc = r.batterySocEndKwh();
                }
            }
        }
    }
}
