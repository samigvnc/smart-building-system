package com.gridguardian.simulation;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class LiveSmartStrategyTest {

    @Test
    void solarEnergyShouldBeStoredAndUsedAtHighPrice() {
        Battery battery = new Battery(2000, 500);
        SmartStrategy strategy = new SmartStrategy(25, 2.5, 3);

        HourlyResult noon = strategy.execute(
            new HourlyInput(12, 200, 400, true, true, 1.5),
            battery
        );

        assertEquals(200, noon.solarToBatteryKwh(), 0.0001);
        assertEquals(700, noon.batterySocEndKwh(), 0.0001);

        HourlyResult evening = strategy.execute(
            new HourlyInput(19, 300, 0, true, true, 3.0),
            battery
        );

        assertEquals(200, evening.batteryToLoadKwh(), 0.0001);
        assertEquals(100, evening.gridToLoadKwh(), 0.0001);
        assertEquals(500, evening.batterySocEndKwh(), 0.0001);
        assertEquals(300, evening.cost(), 0.0001);
    }

    @Test
    void cloudyDayShouldIncreaseGridUsage() {
        ScenarioProcessor processor = new ScenarioProcessor();

        HourlyInput input = new HourlyInput(
            12, 400, 400, true, true, 1.5
        );

        HourlyInput cloudy = processor.apply(
            input,
            List.of(ScenarioCondition.cloudyDay(0, 23, 0.25))
        );

        SmartStrategy strategy = new SmartStrategy();

        HourlyResult result = strategy.execute(
            cloudy,
            new Battery(2000, 500)
        );

        assertEquals(100, result.solarToLoadKwh(), 0.0001);
        assertEquals(300, result.gridToLoadKwh(), 0.0001);
        assertEquals(0, result.unservedEnergyKwh(), 0.0001);
        assertEquals(450, result.cost(), 0.0001);
    }
}
