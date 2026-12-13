
package com.gridguardian.simulation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import org.junit.jupiter.api.Test;

public class RealisticBatteryTest {

    private static final double EPSILON = 0.0001;

    @Test
    void chargingShouldRespectPowerLimitAndEfficiency() {
        Battery battery = new Battery(
                2000, 1000, 500, 500, 0.95, 0.95
        );

        assertEquals(500, battery.charge(1000), EPSILON);
        assertEquals(1475, battery.getSocKwh(), EPSILON);
        assertEquals(25, battery.getEnergyLossThisHour(), EPSILON);
    }

    @Test
    void multipleChargesShouldShareHourlyLimit() {
        Battery battery = new Battery(
                2000, 1000, 500, 500, 0.95, 0.95
        );

        assertEquals(300, battery.charge(300), EPSILON);
        assertEquals(200, battery.charge(400), EPSILON);
        assertEquals(0, battery.charge(100), EPSILON);
        assertEquals(1475, battery.getSocKwh(), EPSILON);
    }

    @Test
    void dischargingShouldRespectPowerLimitAndEfficiency() {
        Battery battery = new Battery(
                2000, 1000, 500, 500, 0.95, 0.95
        );

        assertEquals(500, battery.discharge(800), EPSILON);
        assertEquals(1000 - 500 / 0.95, battery.getSocKwh(), EPSILON);
        assertEquals(0, battery.discharge(100), EPSILON);
    }

    @Test
    void newHourShouldResetPowerLimits() {
        Battery battery = new Battery(
                2000, 0, 500, 500, 0.95, 0.95
        );

        assertEquals(500, battery.charge(500), EPSILON);
        assertEquals(0, battery.charge(500), EPSILON);

        battery.beginHour();

        assertEquals(0, battery.getEnergyLossThisHour(), EPSILON);
        assertEquals(500, battery.charge(500), EPSILON);
        assertEquals(950, battery.getSocKwh(), EPSILON);
    }

    @Test
    void batteryShouldNeverExceedCapacity() {
        Battery battery = new Battery(
                2000, 1900, 500, 500, 0.95, 0.95
        );

        assertEquals(100 / 0.95, battery.charge(500), EPSILON);
        assertEquals(2000, battery.getSocKwh(), EPSILON);
    }

    @Test
    void batteryShouldNeverHaveNegativeEnergy() {
        Battery battery = new Battery(
                2000, 100, 500, 500, 0.95, 0.95
        );

        assertEquals(95, battery.discharge(500), EPSILON);
        assertEquals(0, battery.getSocKwh(), EPSILON);
    }
}
