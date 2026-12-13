package com.gridguardian.simulation;

public record SimulationSummary(
        String strategyName,
        double totalCost,
        double gridUsageKwh,
        double solarUsageKwh,
        double batteryUsageKwh,
        double unservedEnergyKwh,
        double renewableUtilizationPercent,
        double finalBatterySocKwh,
        double totalBatteryLossKwh
) {

    public SimulationSummary(
            String strategyName,
            double totalCost,
            double gridUsageKwh,
            double solarUsageKwh,
            double batteryUsageKwh,
            double unservedEnergyKwh,
            double renewableUtilizationPercent,
            double finalBatterySocKwh
    ) {
        this(
                strategyName, totalCost, gridUsageKwh,
                solarUsageKwh, batteryUsageKwh,
                unservedEnergyKwh,
                renewableUtilizationPercent,
                finalBatterySocKwh, 0.0
        );
    }

    public SimulationSummary {
        if (strategyName == null || strategyName.isBlank()) {
            throw new IllegalArgumentException("Strategy name cannot be empty.");
        }
    }
}
