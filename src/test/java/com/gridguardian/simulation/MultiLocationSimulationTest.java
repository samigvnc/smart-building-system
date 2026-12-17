package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class MultiLocationSimulationTest {

    private static final double EPS = 1e-6;

    @Test
    void sunnyProfileShouldRespectBatteryCapacityAndChargeLimit() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int h = 0; h < 24; h++) {
            double solar = h >= 10 && h <= 13 ? 900 : 0;
            inputs.add(new HourlyInput(h, 100, solar, true, 2));
        }

        for (EnergyManagementStrategy strategy : List.of(
                new BasicStrategy(),
                new SmartStrategy(),
                new CustomStrategy())) {

            Battery battery = new Battery(
                    1000, 0, 500, 500, 0.95, 0.95);

            List<HourlyResult> results =
                    new SimulationEngine().run(inputs, battery, strategy);

            assertEquals(500, results.get(10).solarToBatteryKwh(), EPS);
            assertEquals(300, results.get(10).curtailedSolarKwh(), EPS);
            assertEquals(475, results.get(10).batterySocEndKwh(), EPS);
            assertEquals(25, results.get(10).batteryLossKwh(), EPS);

            assertEquals(950, results.get(11).batterySocEndKwh(), EPS);
            assertEquals(50 / 0.95,
                    results.get(12).solarToBatteryKwh(), EPS);
            assertEquals(1000, results.get(12).batterySocEndKwh(), EPS);

            assertEquals(800, results.get(13).curtailedSolarKwh(), EPS);
            assertEquals(0, results.get(13).batteryLossKwh(), EPS);

            assertEnergyBalance(results, 0, 1000, 500, 500);
        }
    }

    @Test
    void cloudyProfileShouldEnableSmartGridCharging() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int h = 0; h < 24; h++) {
            double price = h < 6 ? 1 : h < 18 ? 2 : 4;
            double solar = h == 12 ? 0.1 : 0;

            inputs.add(new HourlyInput(h, 100, solar, true, price));
        }

        Battery battery = new Battery(
                1000, 250, 500, 500, 0.95, 0.95);

        SmartStrategy smart = new SmartStrategy(
                new SmartStrategyConfig(25, 3, 3, true));

        List<HourlyResult> results =
                new SimulationEngine().run(inputs, battery, smart);

        assertEquals(500, results.get(0).gridToBatteryKwh(), EPS);
        assertEquals(725, results.get(0).batterySocEndKwh(), EPS);

        assertEquals(1000, results.get(1).batterySocEndKwh(), EPS);
        assertEquals(100, results.get(18).batteryToLoadKwh(), EPS);
        assertEquals(0, results.get(18).gridToLoadKwh(), EPS);

        assertEquals(0, results.stream()
                .mapToDouble(HourlyResult::unservedEnergyKwh)
                .sum(), EPS);

        assertEnergyBalance(results, 250, 1000, 500, 500);
    }

    @Test
    void multipleOutagesShouldPreserveCriticalBuildingPriority() {
        List<HourlyInput> inputs = new ArrayList<>();

        List<BuildingLoad> loads = List.of(
                new BuildingLoad(BuildingType.LABORATORY, true, 40),
                new BuildingLoad(BuildingType.DORMITORY, false, 30),
                new BuildingLoad(BuildingType.LIBRARY, false, 20),
                new BuildingLoad(BuildingType.CAFETERIA, false, 10)
        );

        for (int h = 0; h < 24; h++) {
            inputs.add(new HourlyInput(
                    h, 100, loads, h == 12 ? 500 : 0,
                    true, true, 4));
        }

        List<ScenarioCondition> outages = List.of(
                ScenarioCondition.gridOutage(6, 7),
                ScenarioCondition.gridOutage(18, 19)
        );

        List<HourlyResult> basic = new SimulationEngine().run(
                inputs, new Battery(1000, 400, 500, 60, 0.95, 0.95),
                new BasicStrategy(), outages);

        List<HourlyResult> smart = new SimulationEngine().run(
                inputs, new Battery(1000, 400, 500, 60, 0.95, 0.95),
                new SmartStrategy(25, 2.5, 3), outages);

        List<HourlyResult> custom = new SimulationEngine().run(
                inputs, new Battery(1000, 400, 500, 60, 0.95, 0.95),
                new CustomStrategy(
                        new CustomStrategyConfig(25, 2.5, 3, true, true)),
                outages);

        for (List<HourlyResult> results : List.of(smart, custom)) {
            assertEquals(0, results.get(3).batteryToLoadKwh(), EPS);
            assertEquals(0, results.get(15).batteryToLoadKwh(), EPS);

            for (int h : new int[]{6, 7, 18, 19}) {
                HourlyResult result = results.get(h);

                assertEquals(0, result.gridToLoadKwh(), EPS);
                assertEquals(60, result.batteryToLoadKwh(), EPS);
                assertEquals(40, result.unservedEnergyKwh(), EPS);
                assertEquals(40, laboratoryServed(result), EPS);
            }
        }

        assertTrue(basic.get(3).batteryToLoadKwh() > 0);

        for (int h : new int[]{6, 7, 18, 19}) {
            assertEquals(0, basic.get(h).gridToLoadKwh(), EPS);
            assertEquals(
                    basic.get(h).batteryToLoadKwh() * 0.4,
                    laboratoryServed(basic.get(h)), EPS);
        }

        for (List<HourlyResult> results : List.of(basic, smart, custom)) {
            assertEnergyBalance(results, 400, 1000, 500, 60);
        }
    }

    private double laboratoryServed(HourlyResult result) {
        return result.buildingResults().stream()
                .filter(b -> b.buildingType() == BuildingType.LABORATORY)
                .findFirst().orElseThrow().servedEnergyKwh();
    }

    private void assertEnergyBalance(
            List<HourlyResult> results, double initialSoc,
            double capacity, double chargeLimit, double dischargeLimit) {

        assertEquals(24, results.size());
        double previousSoc = initialSoc;

        for (HourlyResult r : results) {
            double charging = r.solarToBatteryKwh() + r.gridToBatteryKwh();

            assertEquals(r.demandKwh(),
                    r.solarToLoadKwh() + r.batteryToLoadKwh()
                    + r.gridToLoadKwh() + r.unservedEnergyKwh(), EPS);

            assertEquals(r.solarAvailableKwh(),
                    r.solarToLoadKwh() + r.solarToBatteryKwh()
                    + r.curtailedSolarKwh(), EPS);

            assertEquals(r.batterySocEndKwh(),
                    previousSoc + charging - r.batteryToLoadKwh()
                    - r.batteryLossKwh(), EPS);

            assertTrue(charging <= chargeLimit + EPS);
            assertTrue(r.batteryToLoadKwh() <= dischargeLimit + EPS);
            assertTrue(r.batterySocEndKwh() >= -EPS);
            assertTrue(r.batterySocEndKwh() <= capacity + EPS);
            assertTrue(r.batteryLossKwh() >= -EPS);

            previousSoc = r.batterySocEndKwh();
        }
    }
}
