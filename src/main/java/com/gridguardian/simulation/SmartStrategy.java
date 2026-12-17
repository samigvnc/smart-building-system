package com.gridguardian.simulation;

import java.util.List;

public class SmartStrategy implements EnergyManagementStrategy {

    private final double minimumReservePercent;
    private final double highPriceThreshold;
    private final int outageLookAheadHours;
    private final boolean gridChargingEnabled;

    private final BuildingEnergyAllocator allocator =
            new BuildingEnergyAllocator();

    public SmartStrategy() {
        this(SmartStrategyConfig.defaultConfig());
    }

    public SmartStrategy(
            SmartStrategyConfig config
    ) {

        if (config == null) {
            throw new IllegalArgumentException(
                    "Smart strategy config cannot be null."
            );
        }

        this.minimumReservePercent =
                config.minimumReservePercent();

        this.highPriceThreshold =
                config.highPriceThreshold();

        this.outageLookAheadHours =
                config.outageLookAheadHours();

        this.gridChargingEnabled =
                config.gridChargingEnabled();
    }

    public SmartStrategy(
            double minimumReservePercent,
            double highPriceThreshold,
            int outageLookAheadHours
    ) {
        this(
                new SmartStrategyConfig(
                        minimumReservePercent,
                        highPriceThreshold,
                        outageLookAheadHours
                )
        );
    }

    @Override
    public HourlyResult execute(
            StrategyContext context,
            Battery battery
    ) {

        HourlyInput input =
                context.input();

        double demand =
                input.demandKwh();

        double solar =
                input.solarGenerationKwh();

        double solarToLoad =
                Math.min(demand, solar);

        double remainingDemand =
                demand - solarToLoad;

        double remainingSolar =
                solar - solarToLoad;

        double solarToBattery = 0.0;

        if (input.batteryAvailable()) {
            solarToBattery =
                    battery.charge(remainingSolar);
        }

        double curtailedSolar =
                remainingSolar - solarToBattery;

        double batteryToLoad = 0.0;

        if (input.batteryAvailable()) {

            if (!input.gridAvailable()) {

                batteryToLoad =
                        battery.discharge(
                                remainingDemand
                        );

            } else if (!context.hasGridOutageStartingWithin(
                    outageLookAheadHours
            )) {

                if (input.gridPricePerKwh()
                        >= highPriceThreshold) {

                    double reserveKwh =
                            battery.getCapacityKwh()
                                    * minimumReservePercent
                                    / 100.0;

                    double availableAboveReserve =
                            Math.max(
                                    0.0,
                                    battery.getSocKwh()
                                            - reserveKwh
                            );

                    batteryToLoad =
                            battery.discharge(
                                Math.min(
                                        remainingDemand,
                                        availableAboveReserve * battery.getDischargeEfficiency()
                                )
                            );
                }
            }

            remainingDemand -=
                    batteryToLoad;
        }

        double gridToLoad = 0.0;

        if (input.gridAvailable()) {
            gridToLoad =
                    remainingDemand;

            remainingDemand = 0.0;
        }

        double unservedEnergy =
                remainingDemand;

        double gridToBattery = 0.0;

        if (gridChargingEnabled
                && input.gridAvailable()
                && input.batteryAvailable()
                && batteryToLoad == 0.0
                && isCheapHour(context)) {

            double target = gridChargeTarget(context, battery);

            double requestedEnergy =
                    Math.max(0.0, target - battery.getSocKwh())
                            / battery.getChargeEfficiency();

            gridToBattery = battery.charge(
                    Math.min(requestedEnergy,
                            Math.min(battery.getMaxChargePowerKw(),
                                    Double.MAX_VALUE))
            );
        }

        double cost =
                (gridToLoad + gridToBattery)
                        * input.gridPricePerKwh();

        double servedEnergy =
                demand - unservedEnergy;

        List<BuildingEnergyResult> buildingResults;

        if (!input.gridAvailable()) {
            buildingResults =
                    allocator.allocateCriticalFirst(
                            input.buildingLoads(),
                            servedEnergy
                    );
        } else {
            buildingResults =
                    allocator.allocateProportionally(
                            input.buildingLoads(),
                            servedEnergy
                    );
        }

        return new HourlyResult(
                input.hour(),
                input.demandKwh(),
                input.solarGenerationKwh(),
                solarToLoad,
                solarToBattery,
                batteryToLoad,
                gridToLoad,
                gridToBattery,
                unservedEnergy,
                curtailedSolar,
                battery.getSocKwh(),
                cost,
                buildingResults,
                battery.getEnergyLossThisHour()
        );
    }

    private boolean isCheapHour(StrategyContext context) {
        if (context.dailyInputs().isEmpty()) {
            return false;
        }

        double[] prices = context.dailyInputs().stream()
                .mapToDouble(HourlyInput::gridPricePerKwh)
                .sorted()
                .toArray();

        double index = (prices.length - 1) * 0.25;
        int lower = (int) Math.floor(index);
        int upper = (int) Math.ceil(index);

        double cheapThreshold = prices[lower]
                + (prices[upper] - prices[lower]) * (index - lower);

        double price = context.input().gridPricePerKwh();

        return price <= cheapThreshold
                && price < highPriceThreshold;
    }

    private double gridChargeTarget(
            StrategyContext context,
            Battery battery
    ) {
        double expectedSolarSurplus = 0.0;

        for (HourlyInput future : context.dailyInputs()) {
            if (future.hour() <= context.input().hour()
                    || !future.batteryAvailable()) {
                continue;
            }

            double remainingDemand = Math.max(
                    0.0,
                    future.demandKwh() - future.solarGenerationKwh()
            );

            if (remainingDemand > 0
                    && (!future.gridAvailable()
                    || future.gridPricePerKwh() >= highPriceThreshold)) {

                return Math.max(
                        0.0,
                        battery.getCapacityKwh() - expectedSolarSurplus
                );
            }

            expectedSolarSurplus += Math.min(
                battery.getMaxChargePowerKw(),
                Math.max(
                        0.0,
                        future.solarGenerationKwh() - future.demandKwh()
                )
        ) * battery.getChargeEfficiency();
        }

        return 0.0;
    }
}
