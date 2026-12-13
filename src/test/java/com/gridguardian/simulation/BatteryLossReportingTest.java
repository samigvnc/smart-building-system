
package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

public class BatteryLossReportingTest {

    private static final double EPSILON = 0.0001;

    private List<HourlyInput> createInputs() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int hour = 0; hour < 24; hour++) {
            inputs.add(new HourlyInput(
                    hour,
                    hour == 1 ? 500 : 0,
                    hour == 0 ? 500 : 0,
                    true,
                    4
            ));
        }

        return inputs;
    }

    @Test
    void shouldReportChargingAndDischargingLosses() {
        StrategyComparisonResult result =
                new StrategyComparisonService().compare(
                        createInputs(),
                        List.of(),
                        1000,
                        0,
                        new SmartStrategyConfig(0, 2.5, 3),
                        new CustomStrategyConfig(
                                0, 2.5, 3, true, true
                        ),
                        BatteryConfig.realistic()
                );

        for (StrategySimulationResult strategy :
                List.of(result.basic(), result.smart(), result.custom())) {

            assertEquals(
                    25,
                    strategy.hourlyResults().get(0).batteryLossKwh(),
                    EPSILON
            );

            assertEquals(
                    23.75,
                    strategy.hourlyResults().get(1).batteryLossKwh(),
                    EPSILON
            );

            assertEquals(
                    48.75,
                    strategy.summary().totalBatteryLossKwh(),
                    EPSILON
            );
        }
    }

    @Test
    void idealBatteryShouldReportZeroLoss() {
        List<HourlyResult> results =
                new SimulationEngine().run(
                        createInputs(),
                        BatteryConfig.ideal().createBattery(1000, 0),
                        new BasicStrategy()
                );

        SimulationSummary summary =
                new SimulationMetricsCalculator()
                        .calculate("Basic", results);

        assertEquals(
                0,
                summary.totalBatteryLossKwh(),
                EPSILON
        );
    }
}
