
package com.gridguardian.simulation;

public class Battery {

    private final double capacityKwh;
    private final double maxChargePowerKw;
    private final double maxDischargePowerKw;
    private final double chargeEfficiency;
    private final double dischargeEfficiency;

    private double socKwh;
    private double chargedThisHour;
    private double dischargedThisHour;
    private double energyLossThisHour;

    public Battery(double capacityKwh, double initialSocKwh) {
        this(
                capacityKwh,
                initialSocKwh,
                Double.POSITIVE_INFINITY,
                Double.POSITIVE_INFINITY,
                1.0,
                1.0
        );
    }

    public Battery(
            double capacityKwh,
            double initialSocKwh,
            double maxChargePowerKw,
            double maxDischargePowerKw,
            double chargeEfficiency,
            double dischargeEfficiency
    ) {
        if (!Double.isFinite(capacityKwh) || capacityKwh < 0) {
            throw new IllegalArgumentException("Invalid battery capacity.");
        }

        if (!Double.isFinite(initialSocKwh)
                || initialSocKwh < 0
                || initialSocKwh > capacityKwh) {
            throw new IllegalArgumentException("Invalid initial battery energy.");
        }

        if (!(maxChargePowerKw > 0)
                || !(maxDischargePowerKw > 0)) {
            throw new IllegalArgumentException("Invalid battery power limit.");
        }

        if (!(chargeEfficiency > 0 && chargeEfficiency <= 1)
                || !(dischargeEfficiency > 0 && dischargeEfficiency <= 1)) {
            throw new IllegalArgumentException("Invalid battery efficiency.");
        }

        this.capacityKwh = capacityKwh;
        this.socKwh = initialSocKwh;
        this.maxChargePowerKw = maxChargePowerKw;
        this.maxDischargePowerKw = maxDischargePowerKw;
        this.chargeEfficiency = chargeEfficiency;
        this.dischargeEfficiency = dischargeEfficiency;
    }
    public double getMaxChargePowerKw() {
        return maxChargePowerKw;
    }

    public double getMaxDischargePowerKw() {
        return maxDischargePowerKw;
    }

    public void beginHour() {
        chargedThisHour = 0.0;
        dischargedThisHour = 0.0;
        energyLossThisHour = 0.0;
    }

    public double charge(double requestedEnergyKwh) {
        if (!Double.isFinite(requestedEnergyKwh)
                || requestedEnergyKwh < 0) {
            throw new IllegalArgumentException("Invalid charge energy.");
        }

        double availableSpace = Math.max(0.0, capacityKwh - socKwh);

        double remainingLimit = Math.max(
                0.0, maxChargePowerKw - chargedThisHour
        );

        double acceptedEnergy = Math.min(
                requestedEnergyKwh,
                Math.min(remainingLimit, availableSpace / chargeEfficiency)
        );

        double storedEnergy = acceptedEnergy * chargeEfficiency;

        socKwh = Math.min(capacityKwh, socKwh + storedEnergy);
        chargedThisHour += acceptedEnergy;
        energyLossThisHour += acceptedEnergy - storedEnergy;

        return acceptedEnergy;
    }

    public double discharge(double requestedEnergyKwh) {
        if (!Double.isFinite(requestedEnergyKwh)
                || requestedEnergyKwh < 0) {
            throw new IllegalArgumentException("Invalid discharge energy.");
        }

        double remainingLimit = Math.max(
                0.0, maxDischargePowerKw - dischargedThisHour
        );

        double deliveredEnergy = Math.min(
                requestedEnergyKwh,
                Math.min(remainingLimit, socKwh * dischargeEfficiency)
        );

        double withdrawnEnergy = deliveredEnergy / dischargeEfficiency;

        socKwh = Math.max(0.0, socKwh - withdrawnEnergy);
        dischargedThisHour += deliveredEnergy;
        energyLossThisHour += withdrawnEnergy - deliveredEnergy;

        return deliveredEnergy;
    }

    public double getCapacityKwh() {
        return capacityKwh;
    }

    public double getSocKwh() {
        return socKwh;
    }

    public double getChargeEfficiency() {
        return chargeEfficiency;
    }

    public double getDischargeEfficiency() {
        return dischargeEfficiency;
    }

    public double getEnergyLossThisHour() {
        return energyLossThisHour;
    }

    public double getSocPercentage() {
        if (capacityKwh == 0) {
            return 0;
        }

        return (socKwh / capacityKwh) * 100.0;
    }
}
