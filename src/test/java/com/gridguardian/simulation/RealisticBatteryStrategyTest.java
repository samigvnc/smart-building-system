
package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

public class RealisticBatteryStrategyTest {

    private static final double EPSILON = 0.0001;

    @Test
    void engineShouldResetBatteryLimitsEveryHour() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int hour = 0; hour < 24; hour++) {
            inputs.add(new HourlyInput(
                    hour, 0, hour < 2 ? 600 : 0, true, 2
            ));
        }

        Battery battery = new Battery(
                2000, 0, 500, 500, 0.95, 0.95
        );

        List<HourlyResult> results =
                new SimulationEngine().run(
                        inputs, battery, new BasicStrategy()
                );

        assertEquals(500, results.get(0).solarToBatteryKwh(), EPSILON);
        assertEquals(500, results.get(1).solarToBatteryKwh(), EPSILON);
        assertEquals(950, results.get(1).batterySocEndKwh(), EPSILON);
    }

    @Test
    void smartShouldProtectReserveWithEnergyLosses() {
        Battery battery = new Battery(
                1000, 600, 500, 500, 0.95, 0.95
        );

        HourlyInput input = new HourlyInput(
                18, 500, 0, true, 4
        );

        SmartStrategy strategy = new SmartStrategy(25, 2.5, 3);

        HourlyResult result = strategy.execute(input, battery);

        assertEquals(332.5, result.batteryToLoadKwh(), EPSILON);
        assertEquals(250, result.batterySocEndKwh(), EPSILON);
        assertEquals(167.5, result.gridToLoadKwh(), EPSILON);
    }

    @Test
    void customShouldProtectReserveWithEnergyLosses() {
        Battery battery = new Battery(
                1000, 600, 500, 500, 0.95, 0.95
        );

        HourlyInput input = new HourlyInput(
                18, 500, 0, true, 4
        );

        CustomStrategy strategy = new CustomStrategy(
                new CustomStrategyConfig(
                        25, 2.5, 3, true, true
                )
        );

        HourlyResult result = strategy.execute(input, battery);

        assertEquals(332.5, result.batteryToLoadKwh(), EPSILON);
        assertEquals(250, result.batterySocEndKwh(), EPSILON);
        assertEquals(167.5, result.gridToLoadKwh(), EPSILON);
    }

    @Test
    void smartShouldConsiderEfficiencyWhenChargingFromGrid() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int hour = 0; hour < 24; hour++) {
            double price = hour < 6 ? 1 : hour < 18 ? 2 : 4;
            double solar = hour == 12 ? 400 : 0;

            inputs.add(new HourlyInput(
                    hour, 100, solar, true, price
            ));
        }

        Battery battery = new Battery(
                1000, 250, 500, 500, 0.95, 0.95
        );

        SmartStrategy strategy = new SmartStrategy(
                new SmartStrategyConfig(25, 3, 3, true)
        );

        List<HourlyResult> results =
                new SimulationEngine().run(inputs, battery, strategy);

        assertEquals(465 / 0.95, results.get(0).gridToBatteryKwh(), EPSILON);
        assertEquals(715, results.get(0).batterySocEndKwh(), EPSILON);
        assertEquals(300, results.get(12).solarToBatteryKwh(), EPSILON);
        assertEquals(1000, results.get(12).batterySocEndKwh(), EPSILON);
    }
}
