package com.gridguardian.simulation;

public record BuildingEnergyResult(
        BuildingType buildingType,
        boolean critical,
        double demandKwh,
        double servedEnergyKwh,
        double unservedEnergyKwh
) {

    private static final double EPSILON = 1e-9;

    public BuildingEnergyResult {
        if (buildingType == null) {
            throw new IllegalArgumentException(
                    "Building type cannot be null.");
        }

        demandKwh = normalizeEnergy(demandKwh);
        servedEnergyKwh = normalizeEnergy(servedEnergyKwh);
        unservedEnergyKwh = normalizeEnergy(unservedEnergyKwh);
    }

    private static double normalizeEnergy(double value) {
        if (!Double.isFinite(value)) {
            throw new IllegalArgumentException(
                    "Energy values must be finite.");
        }

        if (value < -EPSILON) {
            throw new IllegalArgumentException(
                    "Energy values cannot be negative.");
        }

        return value <= 0.0 ? 0.0 : value;
    }
}
