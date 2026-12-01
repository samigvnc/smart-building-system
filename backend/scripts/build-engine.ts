/**
 * Simülasyon motorunu derler: kök dizindeki Java simülasyon kaynakları (salt okunur)
 * + backend/engine köprüsü -> backend/engine/out. Yalnızca JDK 17+ gerekir (Maven gerekmez).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const backendDir = path.resolve(__dirname, '..');
const simulationDir = path.resolve(backendDir, '../src/main/java');
const bridgeDir = path.join(backendDir, 'engine');
const outDir = path.join(bridgeDir, 'out');

function javaFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return javaFiles(full);
    return entry.name.endsWith('.java') ? [full] : [];
  });
}

// Silinen/yeniden adlandırılan sınıflar eski .class dosyası olarak kalmasın
fs.rmSync(outDir, { recursive: true, force: true });

const sources = [...javaFiles(simulationDir), ...javaFiles(bridgeDir)];
const result = spawnSync('javac', ['--release', '17', '-encoding', 'UTF-8', '-d', outDir, ...sources], {
  stdio: 'inherit',
});

if (result.error) {
  console.error('[engine:build] javac çalıştırılamadı (JDK 17+ kurulu ve PATH üzerinde mi?):', result.error.message);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`[engine:build] ${sources.length} Java dosyası derlendi -> ${outDir}`);
