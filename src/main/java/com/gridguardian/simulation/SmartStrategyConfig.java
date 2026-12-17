package com.gridguardian.simulation;

public record SmartStrategyConfig(
        double minimumReservePercent,
        double highPriceThreshold,
        int outageLookAheadHours,
        boolean gridChargingEnabled
) {

    public SmartStrategyConfig(
            double minimumReservePercent,
            double highPriceThreshold,
            int outageLookAheadHours
    ) {
        this(minimumReservePercent, highPriceThreshold,
                outageLookAheadHours, false);
    }

    public SmartStrategyConfig {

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

        if (outageLookAheadHours < 0 || outageLookAheadHours > 24) {
            throw new IllegalArgumentException(
                    "Outage look-ahead hours must be between 0 and 24."
            );
        }
    }

    public static SmartStrategyConfig defaultConfig() {
        return new SmartStrategyConfig(
                25.0,
                2.5,
                3
        );
    }
}