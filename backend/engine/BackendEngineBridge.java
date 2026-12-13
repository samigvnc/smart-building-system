package com.gridguardian.backend;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.RecordComponent;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.gridguardian.simulation.BackendBuildingLoad;
import com.gridguardian.simulation.BackendHourlyData;
import com.gridguardian.simulation.BackendSimulationInputProvider;
import com.gridguardian.simulation.BasicStrategy;
import com.gridguardian.simulation.Battery;
import com.gridguardian.simulation.BatteryConfig;
import com.gridguardian.simulation.BuildingType;
import com.gridguardian.simulation.CustomStrategy;
import com.gridguardian.simulation.CustomStrategyConfig;
import com.gridguardian.simulation.EnergyManagementStrategy;
import com.gridguardian.simulation.HourlyResult;
import com.gridguardian.simulation.ScenarioCondition;
import com.gridguardian.simulation.ScenarioType;
import com.gridguardian.simulation.SimulationRequest;
import com.gridguardian.simulation.SimulationService;
import com.gridguardian.simulation.SmartStrategy;
import com.gridguardian.simulation.SmartStrategyConfig;
import com.gridguardian.simulation.StrategyComparisonResult;
/**
 * Backend'e ait köprü: simülasyon koduna dokunmadan SimulationService'i çağırır.
 *
 * stdin  : satır tabanlı istek (üreten: backend/src/services/java-engine.client.ts)
 * stdout : SimulationEngineResponse JSON'u (backend/src/types/simulation-contract.ts)
 *
 * Hesap, strateji veya metrik mantığı içermez; yalnızca veri dönüştürür.
 */
public final class BackendEngineBridge {

    private BackendEngineBridge() {
    }

    private record Hour(
            int hour,
            double solarKwh,
            boolean gridAvailable,
            boolean batteryAvailable,
            double price,
            List<BackendBuildingLoad> loads
    ) {
    }

    private record Response(String taskId, String status, StrategyComparisonResult result) {
    }

    private record StepResponse(String taskId, String status, HourlyResult result) {
    }

    private record ErrorResponse(String taskId, String status, String errorMessage) {
    }

    public static void main(String[] args) throws IOException {
        PrintStream out = new PrintStream(System.out, true, StandardCharsets.UTF_8);
        String taskId = "";

        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(System.in, StandardCharsets.UTF_8))) {

            double capacity = 0;
            double initialSoc = 0;
            BatteryConfig batteryConfig = BatteryConfig.ideal();
            SmartStrategyConfig smartConfig = null;
            CustomStrategyConfig customConfig =
        CustomStrategyConfig.defaultConfig();
            String stepStrategy = null;
            Set<BuildingType> critical = EnumSet.noneOf(BuildingType.class);
            List<ScenarioCondition> conditions = new ArrayList<>();
            List<Hour> hours = new ArrayList<>();

            String line;
            while ((line = reader.readLine()) != null) {
                String[] p = line.trim().split(" ");

                switch (p[0]) {
                    case "" -> {
                    }
                    case "task" -> taskId = p[1];
                    case "step" -> stepStrategy = p[1];
                    case "battery" -> {
                        capacity = Double.parseDouble(p[1]);
                        initialSoc = Double.parseDouble(p[2]);
                    }
                    case "batteryConfig" -> batteryConfig = new BatteryConfig(
                        Double.parseDouble(p[1]),
                        Double.parseDouble(p[2]),
                        Double.parseDouble(p[3]),
                        Double.parseDouble(p[4])
                );
                    case "smart" -> smartConfig = new SmartStrategyConfig(
                            Double.parseDouble(p[1]),
                            Double.parseDouble(p[2]),
                            Integer.parseInt(p[3]),
                            p.length > 4 && Boolean.parseBoolean(p[4]));
                            case "custom" -> customConfig = new CustomStrategyConfig(
                                Double.parseDouble(p[1]),
                                Double.parseDouble(p[2]),
                                Integer.parseInt(p[3]),
                                Boolean.parseBoolean(p[4]),
                                Boolean.parseBoolean(p[5]));
                    case "critical" -> critical.add(BuildingType.valueOf(p[1]));
                    case "scenario" -> conditions.add(new ScenarioCondition(
                            ScenarioType.valueOf(p[1]),
                            Integer.parseInt(p[2]),
                            Integer.parseInt(p[3]),
                            Double.parseDouble(p[4])));
                    case "hour" -> hours.add(new Hour(
                            Integer.parseInt(p[1]),
                            Double.parseDouble(p[2]),
                            Boolean.parseBoolean(p[3]),
                            Boolean.parseBoolean(p[4]),
                            Double.parseDouble(p[5]),
                            new ArrayList<>()));
                    case "load" -> hours.get(hours.size() - 1).loads().add(new BackendBuildingLoad(
                            p[1],
                            Boolean.parseBoolean(p[2]),
                            Double.parseDouble(p[3])));
                    default -> throw new IllegalArgumentException("Unknown request line: " + p[0]);
                }
            }

            // Ekibin girdi adaptörü: toplam talebi bina yüklerinden kendisi hesaplar
            List<BackendHourlyData> backendData = hours.stream()
                    .map(h -> new BackendHourlyData(
                            h.hour(),
                            h.loads(),
                            h.solarKwh(),
                            h.gridAvailable(),
                            h.batteryAvailable(),
                            h.price()))
                    .toList();

            if (stepStrategy != null) {
                // Tek saatlik adım: 24 saatlik motor yerine stratejinin kendisi çağrılır
                EnergyManagementStrategy strategy = switch (stepStrategy) {
                    case "SMART" -> new SmartStrategy(smartConfig);
                    case "CUSTOM" -> new CustomStrategy(customConfig);
                    case "BASIC" -> new BasicStrategy();
                    default -> throw new IllegalArgumentException("Invalid strategy");
                };
                HourlyResult step = strategy.execute(
                        new BackendSimulationInputProvider(backendData).loadInputs().get(0),
                        new Battery(capacity, initialSoc));
                out.println(toJson(new StepResponse(taskId, "OK", step)));
                return;
            }

            SimulationRequest request = new SimulationRequest(
                capacity,
                initialSoc,
                critical,
                conditions,
                smartConfig,
                customConfig,
                batteryConfig
        );
            StrategyComparisonResult result =
                    new SimulationService().run(request, new BackendSimulationInputProvider(backendData));

            out.println(toJson(new Response(taskId, "OK", result)));

        } catch (RuntimeException exception) {
            // Simülasyonun reddettiği istekler backend'e ERROR yanıtı olarak döner
            out.println(toJson(new ErrorResponse(taskId, "ERROR", String.valueOf(exception.getMessage()))));
        }
    }

    /** Record'ları alan adlarını koruyarak JSON'a çevirir (harici kütüphane gerektirmez). */
    private static String toJson(Object value) {
        StringBuilder json = new StringBuilder();
        write(json, value);
        return json.toString();
    }

    private static void write(StringBuilder json, Object value) {
        if (value == null) {
            json.append("null");
        } else if (value instanceof Double d) {
            if (!Double.isFinite(d)) {
                throw new IllegalStateException("Simulation produced a non-finite number.");
            }
            json.append(d.doubleValue());
        } else if (value instanceof Number || value instanceof Boolean) {
            json.append(value);
        } else if (value instanceof CharSequence || value instanceof Enum<?>) {
            writeString(json, value.toString());
        } else if (value instanceof List<?> list) {
            json.append('[');
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) {
                    json.append(',');
                }
                write(json, list.get(i));
            }
            json.append(']');
        } else if (value.getClass().isRecord()) {
            writeObject(json, fields(value));
        } else {
            throw new IllegalStateException("Cannot serialize " + value.getClass().getName());
        }
    }

    private static Map<String, Object> fields(Object record) {
        Map<String, Object> fields = new LinkedHashMap<>();
        for (RecordComponent component : record.getClass().getRecordComponents()) {
            try {
                var accessor = component.getAccessor();
                accessor.setAccessible(true);
                fields.put(component.getName(), accessor.invoke(record));
            } catch (ReflectiveOperationException exception) {
                throw new IllegalStateException("Cannot read " + component.getName(), exception);
            }
        }
        return fields;
    }

    private static void writeObject(StringBuilder json, Map<String, Object> fields) {
        json.append('{');
        boolean first = true;
        for (Map.Entry<String, Object> field : fields.entrySet()) {
            if (!first) {
                json.append(',');
            }
            first = false;
            writeString(json, field.getKey());
            json.append(':');
            write(json, field.getValue());
        }
        json.append('}');
    }

    private static void writeString(StringBuilder json, String text) {
        json.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '"' || c == '\\') {
                json.append('\\').append(c);
            } else if (c < 0x20) {
                json.append(String.format("\\u%04x", (int) c));
            } else {
                json.append(c);
            }
        }
        json.append('"');
    }
}
