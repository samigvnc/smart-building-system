package com.gridguardian.simulation;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class GridChargingTest {

    private static final double EPSILON = 0.0001;

    private List<HourlyInput> createInputs(boolean solarSurplus) {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int hour = 0; hour < 24; hour++) {
            double price = hour < 6 ? 1.0 : hour < 18 ? 2.0 : 4.0;
            double demand = hour == 18 ? 500.0 : 100.0;
            double solar = solarSurplus && hour == 12 ? 400.0 : 0.0;

            inputs.add(new HourlyInput(
                hour, demand, solar, true, true, price
            ));
        }

        return inputs;
    }

    private SmartStrategy enabledStrategy() {
        return new SmartStrategy(
            new SmartStrategyConfig(25, 3, 3, true)
        );
    }

    @Test
    void shouldChargeAtLowPriceAndDischargeAtHighPrice() {
        List<HourlyResult> results = new SimulationEngine().run(
            createInputs(false),
            new Battery(1000, 250),
            enabledStrategy()
        );

        HourlyResult cheap = results.get(0);
        HourlyResult expensive = results.get(18);

        assertEquals(750, cheap.gridToBatteryKwh(), EPSILON);
        assertEquals(1000, cheap.batterySocEndKwh(), EPSILON);
        assertEquals(850, cheap.cost(), EPSILON);

        assertEquals(500, expensive.batteryToLoadKwh(), EPSILON);
        assertEquals(0, expensive.gridToLoadKwh(), EPSILON);
        assertEquals(0, expensive.gridToBatteryKwh(), EPSILON);
        assertEquals(500, expensive.batterySocEndKwh(), EPSILON);
    }

    @Test
    void shouldLeaveSpaceForSolarEnergy() {
        List<HourlyResult> results = new SimulationEngine().run(
            createInputs(true),
            new Battery(1000, 250),
            enabledStrategy()
        );

        assertEquals(450, results.get(0).gridToBatteryKwh(), EPSILON);
        assertEquals(700, results.get(0).batterySocEndKwh(), EPSILON);
        assertEquals(300, results.get(12).solarToBatteryKwh(), EPSILON);
        assertEquals(1000, results.get(12).batterySocEndKwh(), EPSILON);
    }

    @Test
    void shouldNotChargeDuringGridOutage() {
        List<HourlyResult> results = new SimulationEngine().run(
            createInputs(false),
            new Battery(1000, 250),
            enabledStrategy(),
            List.of(ScenarioCondition.gridOutage(0, 0))
        );

        assertEquals(0, results.get(0).gridToBatteryKwh(), EPSILON);
    }

    @Test
    void shouldNotChargeWhenBatteryFails() {
        List<HourlyResult> results = new SimulationEngine().run(
            createInputs(false),
            new Battery(1000, 250),
            enabledStrategy(),
            List.of(ScenarioCondition.batteryFailure(0, 0))
        );

        assertEquals(0, results.get(0).gridToBatteryKwh(), EPSILON);
        assertEquals(250, results.get(0).batterySocEndKwh(), EPSILON);
    }

    @Test
    void shouldIncludeGridChargingInSummary() {
        List<HourlyResult> results = new SimulationEngine().run(
            createInputs(false),
            new Battery(1000, 250),
            enabledStrategy()
        );

        SimulationSummary summary =
            new SimulationMetricsCalculator().calculate("Smart", results);

        double expectedGrid = 0;
        double expectedCost = 0;

        for (HourlyResult result : results) {
            double grid = result.gridToLoadKwh()
                + result.gridToBatteryKwh();

            expectedGrid += grid;
            expectedCost += grid
                * createInputs(false).get(result.hour()).gridPricePerKwh();
        }

        assertEquals(expectedGrid, summary.gridUsageKwh(), EPSILON);
        assertEquals(expectedCost, summary.totalCost(), EPSILON);
    }

    @Test
    void oldStrategyShouldNotChargeFromGrid() {
        List<HourlyResult> results = new SimulationEngine().run(
            createInputs(false),
            new Battery(1000, 250),
            new SmartStrategy(25, 3, 3)
        );

        assertTrue(results.stream().allMatch(
            result -> result.gridToBatteryKwh() == 0.0
        ));
    }
}
