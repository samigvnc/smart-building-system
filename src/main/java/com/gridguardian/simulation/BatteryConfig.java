
package com.gridguardian.simulation;

public record BatteryConfig(
        double maxChargePowerKw,
        double maxDischargePowerKw,
        double chargeEfficiency,
        double dischargeEfficiency
) {

    public BatteryConfig {
        if (!(maxChargePowerKw > 0)
                || !(maxDischargePowerKw > 0)) {
            throw new IllegalArgumentException("Invalid battery power limit.");
        }

        if (!(chargeEfficiency > 0 && chargeEfficiency <= 1)
                || !(dischargeEfficiency > 0 && dischargeEfficiency <= 1)) {
            throw new IllegalArgumentException("Invalid battery efficiency.");
        }
    }

    public static BatteryConfig ideal() {
        return new BatteryConfig(
                Double.POSITIVE_INFINITY,
                Double.POSITIVE_INFINITY,
                1.0,
                1.0
        );
    }

    public static BatteryConfig realistic() {
        return new BatteryConfig(
                500.0,
                500.0,
                0.95,
                0.95
        );
    }

    public Battery createBattery(
            double capacityKwh,
            double initialSocKwh
    ) {
        return new Battery(
                capacityKwh,
                initialSocKwh,
                maxChargePowerKw,
                maxDischargePowerKw,
                chargeEfficiency,
                dischargeEfficiency
        );
    }
}
