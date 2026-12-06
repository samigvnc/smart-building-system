/**
 * EPİAŞ ve hava servisinin gerçek yanıtlarını ekrana basar (hesap açıldıktan sonra bir kez çalıştırılır).
 * Amaç: dokümandan yazılan ayrıştırıcının gerçek yanıt biçimiyle uyumunu doğrulamak. Veritabanına yazmaz.
 *   npm run live:probe
 */
import { ENV } from '../src/config/env';
import { EpiasClient } from '../src/live/epias.client';
import { computeCarbon } from '../src/live/carbon';
import { addDays, trDateString } from '../src/live/time';
import { WeatherClient } from '../src/live/weather.client';

async function main() {
  const date = addDays(trDateString(), -1);
  console.log(`Gün: ${date}`);

  const weather = new WeatherClient({ baseUrl: ENV.LIVE.WEATHER_URL, lat: ENV.LIVE.LAT, lon: ENV.LIVE.LON });
  const w = await weather.fetchDay(date);
  console.log(`Hava: ${w.length} saat. Örnek (12:00):`, w[12]);

  const epias = new EpiasClient({
    username: ENV.LIVE.EPIAS.USERNAME,
    password: ENV.LIVE.EPIAS.PASSWORD,
    authUrl: ENV.LIVE.EPIAS.AUTH_URL,
    apiBase: ENV.LIVE.EPIAS.API_BASE,
  });
  if (!epias.isConfigured()) {
    console.log('EPİAŞ: EPIAS_USERNAME / EPIAS_PASSWORD .env içinde tanımlı değil, atlandı.');
    return;
  }

  const prices = await epias.fetchPrices(date);
  console.log(`PTF: ${prices.length} satır. Örnek:`, prices[12]);

  const gen = await epias.fetchGenerationMix(date);
  console.log(`Üretim karışımı: ${gen.length} satır. Örnek (12:00):`, gen[12]);
  if (gen[12]) console.log('Karbon (12:00):', computeCarbon(gen[12].mix));
}

main().catch((err) => {
  console.error('Hata:', err.message);
  process.exit(1);
});
