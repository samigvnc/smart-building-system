package com.gridguardian.simulation;

import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ConfigurationBoundaryTest {

    private static final double EPS = 1e-6;

    @Test
    void lowEfficiencyAndHighPowerShouldRespectCapacity() {
        Battery battery = new BatteryConfig(
                1e9, 1e9, 0.5, 0.5)
                .createBattery(100, 0);

        assertEquals(200, battery.charge(1000), EPS);
        assertEquals(100, battery.getSocKwh(), EPS);

        battery.beginHour();

        assertEquals(50, battery.discharge(1000), EPS);
        assertEquals(0, battery.getSocKwh(), EPS);
        assertEquals(50, battery.getEnergyLossThisHour(), EPS);
    }

    @Test
    void veryLowPowerLimitShouldBeRespected() {
        Battery battery = new BatteryConfig(
                0.001, 0.001, 0.5, 0.5)
                .createBattery(100, 0);

        assertEquals(0.001, battery.charge(100), EPS);
        assertEquals(0.0005, battery.getSocKwh(), EPS);
        assertEquals(0, battery.charge(100), EPS);
    }

    @Test
    void zeroCapacityShouldNotCauseDivisionByZero() {
        Battery battery = BatteryConfig.realistic()
                .createBattery(0, 0);

        assertEquals(0, battery.charge(100), EPS);
        assertEquals(0, battery.discharge(100), EPS);
        assertEquals(0, battery.getSocPercentage(), EPS);
    }

    @Test
    void invalidBatterySettingsShouldBeRejected() {
        for (double invalid : new double[]{
                0, -0.1, 1.1, Double.NaN, Double.POSITIVE_INFINITY
        }) {
            assertThrows(IllegalArgumentException.class,
                    () -> new BatteryConfig(500, 500, invalid, 0.95));

            assertThrows(IllegalArgumentException.class,
                    () -> new BatteryConfig(500, 500, 0.95, invalid));
        }

        assertThrows(IllegalArgumentException.class,
                () -> new BatteryConfig(0, 500, 0.95, 0.95));

        assertThrows(IllegalArgumentException.class,
                () -> new BatteryConfig(500, Double.NaN, 0.95, 0.95));
    }

    @Test
    void customReserveAtZeroAndHundredPercentShouldWork() {
        HourlyInput input = new HourlyInput(18, 600, 0, true, 4);

        CustomStrategy noReserve = new CustomStrategy(
                new CustomStrategyConfig(0, 2.5, 3, true, true));

        CustomStrategy fullReserve = new CustomStrategy(
                new CustomStrategyConfig(100, 2.5, 3, true, true));

        HourlyResult result1 = noReserve.execute(input,
                new Battery(1000, 1000, 1000, 1000, 0.5, 0.5));

        HourlyResult result2 = fullReserve.execute(input,
                new Battery(1000, 1000, 1000, 1000, 0.5, 0.5));

        assertEquals(500, result1.batteryToLoadKwh(), EPS);
        assertEquals(100, result1.gridToLoadKwh(), EPS);

        assertEquals(0, result2.batteryToLoadKwh(), EPS);
        assertEquals(600, result2.gridToLoadKwh(), EPS);
        assertEquals(1000, result2.batterySocEndKwh(), EPS);

        HourlyResult outage = fullReserve.execute(
                new HourlyInput(18, 600, 0, false, 4),
                new Battery(1000, 1000, 1000, 1000, 0.5, 0.5));

        assertEquals(500, outage.batteryToLoadKwh(), EPS);
        assertEquals(100, outage.unservedEnergyKwh(), EPS);
    }

    @Test
    void invalidStrategySettingsShouldBeRejected() {
        for (double invalid : new double[]{
                -1, 101, Double.NaN, Double.POSITIVE_INFINITY
        }) {
            assertThrows(IllegalArgumentException.class,
                    () -> new CustomStrategyConfig(
                            invalid, 2.5, 3, true, true));

            assertThrows(IllegalArgumentException.class,
                    () -> new SmartStrategyConfig(invalid, 2.5, 3));
        }

        for (double invalid : new double[]{
                -1, Double.NaN, Double.POSITIVE_INFINITY
        }) {
            assertThrows(IllegalArgumentException.class,
                    () -> new CustomStrategyConfig(
                            25, invalid, 3, true, true));

            assertThrows(IllegalArgumentException.class,
                    () -> new SmartStrategyConfig(25, invalid, 3));
        }

        for (int invalid : new int[]{-1, 25, Integer.MAX_VALUE}) {
            assertThrows(IllegalArgumentException.class,
                    () -> new CustomStrategyConfig(
                            25, 2.5, invalid, true, true));

            assertThrows(IllegalArgumentException.class,
                    () -> new SmartStrategyConfig(25, 2.5, invalid));
        }
    }

    @Test
    void extremelySmallEfficiencyShouldNotOverflowGridCharging() {
        List<HourlyInput> inputs = new ArrayList<>();

        for (int h = 0; h < 24; h++) {
            inputs.add(new HourlyInput(
                    h, 100, 0, true, h < 6 ? 1 : h < 18 ? 2 : 4));
        }

        Battery battery = new Battery(
                1000, 0, 500, 500, Double.MIN_VALUE, 0.95);

        List<HourlyResult> results = new SimulationEngine().run(
                inputs, battery,
                new SmartStrategy(
                        new SmartStrategyConfig(25, 3, 3, true)));

        assertEquals(500, results.get(0).gridToBatteryKwh(), EPS);
        assertTrue(Double.isFinite(results.get(0).batterySocEndKwh()));
        assertTrue(Double.isFinite(results.get(0).batteryLossKwh()));
    }
}
