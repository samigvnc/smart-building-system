package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class EnergyPrecisionRegressionTest {

    @Test
    void tinyNegativeRoundingErrorShouldBecomeZero() {
        BuildingEnergyResult result = new BuildingEnergyResult(
                BuildingType.LABORATORY, true, 100, 100, -1e-15);

        assertEquals(0.0, result.unservedEnergyKwh());
    }

    @Test
    void actualNegativeEnergyShouldStillBeRejected() {
        assertThrows(IllegalArgumentException.class,
                () -> new BuildingEnergyResult(
                        BuildingType.LABORATORY, true, 100, 101, -1));

        assertThrows(IllegalArgumentException.class,
                () -> new BuildingEnergyResult(
                        BuildingType.LABORATORY, true, 100, Double.NaN, 0));
    }

    @Test
    void decimalDemandSpikeShouldPreserveEnergyBalance() {
        List<HourlyInput> inputs = new ArrayList<>();

        List<BuildingLoad> loads = List.of(
                new BuildingLoad(BuildingType.LABORATORY, true, 48.137),
                new BuildingLoad(BuildingType.DORMITORY, false, 76.213),
                new BuildingLoad(BuildingType.LIBRARY, false, 25.571),
                new BuildingLoad(BuildingType.CAFETERIA, false, 19.683)
        );

        double demand = loads.stream()
                .mapToDouble(BuildingLoad::demandKwh).sum();

        for (int h = 0; h < 24; h++) {
            double solar = h >= 8 && h <= 16 ? 93.1234567 : 0;

            inputs.add(new HourlyInput(
                    h, demand, loads, solar, true, true, 3.17));
        }

        List<ScenarioCondition> conditions = List.of(
                ScenarioCondition.demandSpike(8, 22, 1.3),
                ScenarioCondition.gridOutage(10, 12),
                ScenarioCondition.gridOutage(18, 21)
        );

        for (EnergyManagementStrategy strategy : List.of(
                new BasicStrategy(),
                new SmartStrategy(),
                new CustomStrategy())) {

            List<HourlyResult> results = new SimulationEngine().run(
                    inputs,
                    new Battery(1000, 500, 123.456, 98.765, 0.93, 0.91),
                    strategy,
                    conditions);

            assertEquals(24, results.size());

            for (HourlyResult r : results) {
                assertTrue(r.unservedEnergyKwh() >= 0);
                assertTrue(r.batteryLossKwh() >= 0);

                assertEquals(r.demandKwh(),
                        r.solarToLoadKwh() + r.batteryToLoadKwh()
                        + r.gridToLoadKwh() + r.unservedEnergyKwh(),
                        1e-6);

                for (BuildingEnergyResult b : r.buildingResults()) {
                    assertTrue(b.servedEnergyKwh() >= 0);
                    assertTrue(b.unservedEnergyKwh() >= 0);

                    assertEquals(b.demandKwh(),
                            b.servedEnergyKwh() + b.unservedEnergyKwh(),
                            1e-6);
                }
            }
        }
    }
}
