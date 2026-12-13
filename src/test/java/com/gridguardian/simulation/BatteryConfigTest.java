
package com.gridguardian.simulation;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import org.junit.jupiter.api.Test;

public class BatteryConfigTest {

    private static final double EPSILON = 0.0001;

    @Test
    void idealConfigShouldPreserveOldBehavior() {
        Battery battery = BatteryConfig.ideal()
                .createBattery(2000, 1000);

        assertEquals(1000, battery.charge(1000), EPSILON);
        assertEquals(2000, battery.getSocKwh(), EPSILON);
        assertEquals(0, battery.getEnergyLossThisHour(), EPSILON);
    }

    @Test
    void realisticConfigShouldApplyPowerAndEfficiencyLimits() {
        Battery battery = BatteryConfig.realistic()
                .createBattery(2000, 1000);

        assertEquals(500, battery.charge(1000), EPSILON);
        assertEquals(1475, battery.getSocKwh(), EPSILON);
        assertEquals(25, battery.getEnergyLossThisHour(), EPSILON);
    }

    @Test
    void allStrategiesShouldUseSameBatteryConfiguration() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int hour = 0; hour < 24; hour++) {
            inputs.add(new HourlyInput(
                    hour, 600, 0, true, 4
            ));
        }

        StrategyComparisonResult result =
                new StrategyComparisonService().compare(
                        inputs,
                        List.of(),
                        2000,
                        1500,
                        new SmartStrategyConfig(25, 3, 3),
                        new CustomStrategyConfig(
                                25, 2.5, 3, true, true
                        ),
                        BatteryConfig.realistic()
                );

        List<StrategySimulationResult> strategies = List.of(
                result.basic(),
                result.smart(),
                result.custom()
        );

        for (StrategySimulationResult strategy : strategies) {
            HourlyResult firstHour = strategy.hourlyResults().get(0);

            assertEquals(
                    500,
                    firstHour.batteryToLoadKwh(),
                    EPSILON
            );

            assertEquals(
                    100,
                    firstHour.gridToLoadKwh(),
                    EPSILON
            );

            assertEquals(
                    1500 - 500 / 0.95,
                    firstHour.batterySocEndKwh(),
                    EPSILON
            );
        }
    }

    @Test
    void invalidConfigurationShouldBeRejected() {
        assertThrows(
                IllegalArgumentException.class,
                () -> new BatteryConfig(500, 500, 1.5, 0.95)
        );

        assertThrows(
                IllegalArgumentException.class,
                () -> new BatteryConfig(-500, 500, 0.95, 0.95)
        );
    }
}
