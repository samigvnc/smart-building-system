package com.gridguardian.simulation;

public record CustomStrategyConfig(
        double minimumReservePercent,
        double highPriceThreshold,
        int outagePreparationHours,
        boolean useBatteryForHighPrice,
        boolean prioritizeCriticalBuildings
) {

    public CustomStrategyConfig {

        if (!Double.isFinite(minimumReservePercent)
                || minimumReservePercent < 0
                || minimumReservePercent > 100) {
            throw new IllegalArgumentException(
                    "Minimum reserve must be between 0 and 100."
            );
        }

        if (!Double.isFinite(highPriceThreshold) || highPriceThreshold < 0) {
            throw new IllegalArgumentException(
                    "High price threshold must be finite and non-negative."
            );
        }

        if (outagePreparationHours < 0 || outagePreparationHours > 24) {
            throw new IllegalArgumentException(
                    "Outage preparation hours must be between 0 and 24."
            );
        }
    }

    public static CustomStrategyConfig defaultConfig() {
        return new CustomStrategyConfig(
                25.0,
                2.5,
                3,
                true,
                true
        );
    }
}