
package com.gridguardian.simulation;

import java.util.List;

public class StrategyComparisonService {

    private final SimulationEngine simulationEngine;
    private final SimulationMetricsCalculator metricsCalculator;

    public StrategyComparisonService() {
        this.simulationEngine = new SimulationEngine();
        this.metricsCalculator = new SimulationMetricsCalculator();
    }

    public StrategyComparisonResult compare(
            List<HourlyInput> inputs,
            List<ScenarioCondition> conditions,
            double batteryCapacityKwh,
            double initialBatterySocKwh
    ) {
        return compare(
                inputs,
                conditions,
                batteryCapacityKwh,
                initialBatterySocKwh,
                SmartStrategyConfig.defaultConfig(),
                CustomStrategyConfig.defaultConfig()
        );
    }

    public StrategyComparisonResult compare(
            List<HourlyInput> inputs,
            List<ScenarioCondition> conditions,
            double batteryCapacityKwh,
            double initialBatterySocKwh,
            SmartStrategyConfig smartStrategyConfig
    ) {
        return compare(
                inputs,
                conditions,
                batteryCapacityKwh,
                initialBatterySocKwh,
                smartStrategyConfig,
                CustomStrategyConfig.defaultConfig()
        );
    }

    public StrategyComparisonResult compare(
            List<HourlyInput> inputs,
            List<ScenarioCondition> conditions,
            double batteryCapacityKwh,
            double initialBatterySocKwh,
            SmartStrategyConfig smartStrategyConfig,
            CustomStrategyConfig customStrategyConfig
    ) {
        return compare(
                inputs,
                conditions,
                batteryCapacityKwh,
                initialBatterySocKwh,
                smartStrategyConfig,
                customStrategyConfig,
                BatteryConfig.ideal()
        );
    }

    public StrategyComparisonResult compare(
            List<HourlyInput> inputs,
            List<ScenarioCondition> conditions,
            double batteryCapacityKwh,
            double initialBatterySocKwh,
            SmartStrategyConfig smartStrategyConfig,
            CustomStrategyConfig customStrategyConfig,
            BatteryConfig batteryConfig
    ) {
        if (batteryConfig == null) {
            throw new IllegalArgumentException("Battery config cannot be null.");
        }

        Battery basicBattery = batteryConfig.createBattery(
                batteryCapacityKwh,
                initialBatterySocKwh
        );

        Battery smartBattery = batteryConfig.createBattery(
                batteryCapacityKwh,
                initialBatterySocKwh
        );

        Battery customBattery = batteryConfig.createBattery(
                batteryCapacityKwh,
                initialBatterySocKwh
        );

        List<HourlyResult> basicResults = simulationEngine.run(
                inputs,
                basicBattery,
                new BasicStrategy(),
                conditions
        );

        List<HourlyResult> smartResults = simulationEngine.run(
                inputs,
                smartBattery,
                new SmartStrategy(smartStrategyConfig),
                conditions
        );

        List<HourlyResult> customResults = simulationEngine.run(
                inputs,
                customBattery,
                new CustomStrategy(customStrategyConfig),
                conditions
        );

        SimulationSummary basicSummary = metricsCalculator.calculate(
                "Basic Strategy",
                basicResults
        );

        SimulationSummary smartSummary = metricsCalculator.calculate(
                "Smart Strategy",
                smartResults
        );

        SimulationSummary customSummary = metricsCalculator.calculate(
                "Custom Strategy",
                customResults
        );

        return new StrategyComparisonResult(
                new StrategySimulationResult(
                        basicSummary,
                        basicResults
                ),
                new StrategySimulationResult(
                        smartSummary,
                        smartResults
                ),
                new StrategySimulationResult(
                        customSummary,
                        customResults
                )
        );
    }
}
