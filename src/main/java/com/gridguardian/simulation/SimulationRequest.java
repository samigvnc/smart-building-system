
package com.gridguardian.simulation;

import java.util.List;
import java.util.Set;

public record SimulationRequest(
        double batteryCapacityKwh,
        double initialBatterySocKwh,
        Set<BuildingType> criticalBuildings,
        List<ScenarioCondition> scenarioConditions,
        SmartStrategyConfig smartStrategyConfig,
        CustomStrategyConfig customStrategyConfig,
        BatteryConfig batteryConfig
) {

    public SimulationRequest {

        if (!Double.isFinite(batteryCapacityKwh)
                || batteryCapacityKwh <= 0) {
            throw new IllegalArgumentException(
                    "Battery capacity must be greater than zero."
            );
        }

        if (!Double.isFinite(initialBatterySocKwh)
                || initialBatterySocKwh < 0
                || initialBatterySocKwh > batteryCapacityKwh) {
            throw new IllegalArgumentException(
                    "Invalid initial battery SoC."
            );
        }

        if (criticalBuildings == null) {
            throw new IllegalArgumentException(
                    "Critical buildings cannot be null."
            );
        }

        if (scenarioConditions == null) {
            throw new IllegalArgumentException(
                    "Scenario conditions cannot be null."
            );
        }

        if (smartStrategyConfig == null) {
            throw new IllegalArgumentException(
                    "Smart strategy config cannot be null."
            );
        }

        if (customStrategyConfig == null) {
            throw new IllegalArgumentException(
                    "Custom strategy config cannot be null."
            );
        }

        if (batteryConfig == null) {
            throw new IllegalArgumentException(
                    "Battery config cannot be null."
            );
        }

        criticalBuildings = Set.copyOf(criticalBuildings);
        scenarioConditions = List.copyOf(scenarioConditions);
    }

    public SimulationRequest(
            double batteryCapacityKwh,
            double initialBatterySocKwh,
            Set<BuildingType> criticalBuildings,
            List<ScenarioCondition> scenarioConditions,
            SmartStrategyConfig smartStrategyConfig,
            CustomStrategyConfig customStrategyConfig
    ) {
        this(
                batteryCapacityKwh,
                initialBatterySocKwh,
                criticalBuildings,
                scenarioConditions,
                smartStrategyConfig,
                customStrategyConfig,
                BatteryConfig.ideal()
        );
    }

    public SimulationRequest(
            double batteryCapacityKwh,
            double initialBatterySocKwh,
            Set<BuildingType> criticalBuildings,
            List<ScenarioCondition> scenarioConditions,
            SmartStrategyConfig smartStrategyConfig
    ) {
        this(
                batteryCapacityKwh,
                initialBatterySocKwh,
                criticalBuildings,
                scenarioConditions,
                smartStrategyConfig,
                CustomStrategyConfig.defaultConfig()
        );
    }
}
