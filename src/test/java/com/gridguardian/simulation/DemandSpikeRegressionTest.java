package com.gridguardian.simulation;

import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class DemandSpikeRegressionTest {

    @Test
    void demandSpikeShouldHandleDecimalValues() {
        Random random = new Random(42);
        ScenarioProcessor processor = new ScenarioProcessor();

        for (int i = 0; i < 1000; i++) {
            List<BuildingLoad> loads = List.of(
                new BuildingLoad(BuildingType.LABORATORY, true, random.nextDouble() * 500),
                new BuildingLoad(BuildingType.LIBRARY, true, random.nextDouble() * 500),
                new BuildingLoad(BuildingType.DORMITORY, false, random.nextDouble() * 500),
                new BuildingLoad(BuildingType.CAFETERIA, false, random.nextDouble() * 500)
            );

            double demand = loads.stream()
                .mapToDouble(BuildingLoad::demandKwh)
                .sum();

            double factor = i == 0
                ? 1.3
                : 1.0 + random.nextDouble() * 2;

            HourlyInput input = new HourlyInput(
                12, demand, loads, 0, i % 2 == 0, true, 3.0
            );

            List<ScenarioCondition> conditions = List.of(
                ScenarioCondition.demandSpike(12, 12, factor)
            );

            HourlyInput processed = processor.apply(input, conditions);

            for (EnergyManagementStrategy strategy : List.of(
                new BasicStrategy(),
                new SmartStrategy(),
                new CustomStrategy()
            )) {
                HourlyResult result = strategy.execute(
                    new StrategyContext(processed, conditions),
                    new Battery(2000, 1000)
                );

                for (BuildingEnergyResult building : result.buildingResults()) {
                    assertTrue(building.servedEnergyKwh() >= 0);
                    assertTrue(building.unservedEnergyKwh() >= 0);
                    assertEquals(
                        building.demandKwh(),
                        building.servedEnergyKwh() + building.unservedEnergyKwh(),
                        0.0001
                    );
                }

                assertEquals(
                    result.demandKwh() - result.unservedEnergyKwh(),
                    result.buildingResults().stream()
                        .mapToDouble(BuildingEnergyResult::servedEnergyKwh)
                        .sum(),
                    0.0001
                );
            }
        }
    }
}
