package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class BuildingScaleSimulationTest {

    private static final double EPS = 1e-6;

    @Test
    void hospitalShouldProtectCriticalLoadsDuringOutage() {
        List<HourlyInput> inputs = new ArrayList<>();

        List<BuildingLoad> loads = List.of(
                new BuildingLoad(BuildingType.LABORATORY, true, 140),
                new BuildingLoad(BuildingType.DORMITORY, false, 20),
                new BuildingLoad(BuildingType.LIBRARY, false, 20),
                new BuildingLoad(BuildingType.CAFETERIA, false, 20)
        );

        for (int h = 0; h < 24; h++) {
            inputs.add(new HourlyInput(
                    h, 200, loads, 0, true, true, 1));
        }

        List<ScenarioCondition> outages =
                List.of(ScenarioCondition.gridOutage(0, 2));

        List<HourlyResult> basic = new SimulationEngine().run(
                inputs, new Battery(1000, 600, 500, 150, 0.95, 0.95),
                new BasicStrategy(), outages);

        List<HourlyResult> smart = new SimulationEngine().run(
                inputs, new Battery(1000, 600, 500, 150, 0.95, 0.95),
                new SmartStrategy(), outages);

        List<HourlyResult> custom = new SimulationEngine().run(
                inputs, new Battery(1000, 600, 500, 150, 0.95, 0.95),
                new CustomStrategy(), outages);

        for (int h = 0; h < 3; h++) {
            assertEquals(105, criticalServed(basic.get(h)), EPS);
            assertEquals(140, criticalServed(smart.get(h)), EPS);
            assertEquals(140, criticalServed(custom.get(h)), EPS);

            assertEquals(50, smart.get(h).unservedEnergyKwh(), EPS);
            assertEquals(0, smart.get(h).gridToLoadKwh(), EPS);
            assertEquals(0, custom.get(h).gridToLoadKwh(), EPS);
        }
    }

    @Test
    void residentialEvPeakShouldBenefitFromSmartCharging() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int h = 0; h < 24; h++) {
            double demand = h >= 18 ? 60 : 20;
            double price = h < 6 ? 1 : h < 18 ? 2 : 4;
            double solar = h == 12 ? 10 : 0;

            inputs.add(new HourlyInput(h, demand, solar, true, price));
        }

        List<HourlyResult> smart = new SimulationEngine().run(
                inputs,
                new Battery(300, 75, 100, 100, 0.95, 0.95),
                new SmartStrategy(new SmartStrategyConfig(25, 3, 3, true)));

        List<HourlyResult> basic = new SimulationEngine().run(
                inputs,
                new Battery(300, 75, 100, 100, 0.95, 0.95),
                new BasicStrategy());

        assertEquals(100, smart.get(0).gridToBatteryKwh(), EPS);
        assertEquals(300, smart.get(2).batterySocEndKwh(), EPS);
        assertEquals(60, smart.get(18).batteryToLoadKwh(), EPS);
        assertEquals(0, smart.get(18).gridToLoadKwh(), EPS);
        assertEquals(75, smart.get(23).batterySocEndKwh(), EPS);

        assertTrue(smart.stream().mapToDouble(HourlyResult::cost).sum()
                < basic.stream().mapToDouble(HourlyResult::cost).sum());
    }

    @Test
    void smallBuildingShouldPreserveFractionalEnergyBalance() {
        List<BuildingLoad> loads = List.of(
                new BuildingLoad(BuildingType.LABORATORY, true, 1.2345),
                new BuildingLoad(BuildingType.DORMITORY, false, 1.111),
                new BuildingLoad(BuildingType.LIBRARY, false, 0.5678),
                new BuildingLoad(BuildingType.CAFETERIA, false, 0.2211)
        );

        double demand = loads.stream()
                .mapToDouble(BuildingLoad::demandKwh).sum();

        List<HourlyInput> inputs = new ArrayList<>();

        for (int h = 0; h < 24; h++) {
            double solar = h >= 10 && h <= 14 ? 12.3456 : 0;
            inputs.add(new HourlyInput(
                    h, demand, loads, solar, true, true, 3.17));
        }

        for (EnergyManagementStrategy strategy : strategies()) {
            List<HourlyResult> results = new SimulationEngine().run(
                    inputs,
                    new Battery(50, 20, 5, 5, 0.93, 0.91),
                    strategy,
                    List.of(ScenarioCondition.gridOutage(18, 20)));

            verifyBalance(results, 20, 50);

            for (HourlyResult result : results) {
                double charging = result.solarToBatteryKwh()
                        + result.gridToBatteryKwh();

                double expectedLoss = charging * (1 - 0.93)
                        + result.batteryToLoadKwh() * (1 / 0.91 - 1);

                assertEquals(expectedLoss, result.batteryLossKwh(), EPS);
            }
        }
    }

    @Test
    void weekendOfficeShouldCurtailSolarWhenBatteryIsFull() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int h = 0; h < 24; h++) {
            double solar = h >= 10 && h <= 13 ? 250 : 0;
            inputs.add(new HourlyInput(h, 20, solar, true, 2));
        }

        for (EnergyManagementStrategy strategy : strategies()) {
            List<HourlyResult> results = new SimulationEngine().run(
                    inputs,
                    new Battery(100, 80, 150, 150, 0.95, 0.95),
                    strategy);

            assertEquals(100, results.get(10).batterySocEndKwh(), EPS);
            assertEquals(100, results.get(11).batterySocEndKwh(), EPS);
            assertEquals(230, results.get(11).curtailedSolarKwh(), EPS);
            assertEquals(0, results.get(11).solarToBatteryKwh(), EPS);
            assertEquals(0, results.get(11).batteryLossKwh(), EPS);

            verifyBalance(results, 80, 100);
        }
    }

    private List<EnergyManagementStrategy> strategies() {
        return List.of(
                new BasicStrategy(),
                new SmartStrategy(),
                new CustomStrategy());
    }

    private double criticalServed(HourlyResult result) {
        return result.buildingResults().stream()
                .filter(BuildingEnergyResult::critical)
                .mapToDouble(BuildingEnergyResult::servedEnergyKwh)
                .sum();
    }

    private void verifyBalance(
            List<HourlyResult> results, double initialSoc, double capacity) {

        double previousSoc = initialSoc;

        assertEquals(24, results.size());

        for (HourlyResult r : results) {
            assertEquals(r.demandKwh(),
                    r.solarToLoadKwh() + r.batteryToLoadKwh()
                    + r.gridToLoadKwh() + r.unservedEnergyKwh(), EPS);

            assertEquals(r.solarAvailableKwh(),
                    r.solarToLoadKwh() + r.solarToBatteryKwh()
                    + r.curtailedSolarKwh(), EPS);

            assertEquals(r.batterySocEndKwh(),
                    previousSoc + r.solarToBatteryKwh()
                    + r.gridToBatteryKwh() - r.batteryToLoadKwh()
                    - r.batteryLossKwh(), EPS);

            assertTrue(r.batterySocEndKwh() >= 0);
            assertTrue(r.batterySocEndKwh() <= capacity + EPS);
            assertTrue(r.batteryLossKwh() >= 0);
            assertTrue(r.curtailedSolarKwh() >= 0);

            for (BuildingEnergyResult b : r.buildingResults()) {
                assertEquals(b.demandKwh(),
                        b.servedEnergyKwh() + b.unservedEnergyKwh(), EPS);
            }

            previousSoc = r.batterySocEndKwh();
        }
    }
}
