# GridGuardian - Multi-Location Validation

## Amaç

Lokasyon bazlı güneş üretimi farkının enerji yönetimi
stratejileri üzerindeki etkisini değerlendirmek.

## Deney koşulları

- Tarih: 17 Aralık 2026
- Lokasyonlar: Antalya ve Trabzon
- Batarya kapasitesi: 2000 kWh
- Başlangıç doluluğu: %50
- Şarj/deşarj güç sınırı: 500 kW
- Şarj/deşarj verimliliği: %95
- Manuel şebeke kesintisi: 18.00-21.00
- Saatlik elektrik fiyatları ve tüketim profili: aynı
- Custom rezerv: %25
- Custom fiyat eşiği: 2.5 TL/kWh
- Custom kesinti hazırlık süresi: 3 saat
- Custom kritik bina önceliği: etkin

## Veri kaynakları

- EPİAŞ: 24 saat gerçek PTF fiyat verisi.
- Karbon yoğunluğu: 17 saat yayımlanmış üretim verisine
  dayalı hesaplama, kalan 7 saat tahmini.
- Open-Meteo: lokasyon bazlı hava ve güneş ışınımı tahmini.
- Tüketim: temsili bina tüketim profili.
- Her iki şehirde eşleşen EPİAŞ kesinti duyurusu yoktur.
  Bu durum gerçek hayatta kesinti olmadığını garanti etmez.

## Sonuçlar

| Şehir | Strateji | Maliyet (TL) | CO2 (kg) | Şebeke (kWh) | Karşılanamayan (kWh) | Batarya kaybı (kWh) |
|---|---|---:|---:|---:|---:|---:|
| Antalya | Basic | 28240.26 | 3336.34 | 8395.54 | 1458.04 | 50 |
| Antalya | Smart | 32439.27 | 4196.46 | 10473.17 | 0 | 279.37 |
| Antalya | Custom | 29755.40 | 3529.42 | 8870.54 | 983.04 | 50 |
| Trabzon | Basic | 30278.79 | 3593.01 | 9047.94 | 1466.04 | 50 |
| Trabzon | Smart | 34477.79 | 4453.13 | 11125.57 | 8 | 279.37 |
| Trabzon | Custom | 31793.92 | 3786.09 | 9522.94 | 991.04 | 50 |

## Bulgular

Antalya için tahmin edilen toplam güneş üretimi
1168.8 kWh, Trabzon için 508.4 kWh'dir.

Antalya'daki tahmini üretim yaklaşık 2.3 kat daha
yüksektir.

Smart strateji, Basic stratejiye kıyasla karşılanamayan
enerjiyi Antalya'da %100, Trabzon'da yaklaşık %99.45
azaltmıştır.

Smart stratejinin maliyet ve karbon değerleri bu deneyde
Basic stratejiden daha yüksektir. Bu sonuç, enerji
sürekliliği ile maliyet arasındaki ödünleşimi gösterir.

## Java motoru doğrulamaları

- Yüksek güneş üretimi ve batarya kapasitesi.
- Düşük güneş üretimi ve şebekeden akıllı şarj.
- Çoklu elektrik kesintileri ve kritik bina önceliği.
- Ondalıklı enerji hesaplamaları ve epsilon koruması.
- Batarya ve strateji parametrelerinin sınır değerleri.

## Sınırlamalar

Sonuçlar tek bir gün için yapılan simülasyona aittir.
Güneş üretimi hava tahminine dayalıdır, ölçülmüş çatı
üretimi değildir. Tüketim temsili profildir.

Maliyetler PTF bazlı simülasyon maliyetleridir,
gerçek elektrik faturası değildir. Stratejiler arasında
gün sonu batarya doluluğu da farklılık gösterebilir.

## Deney kayıtları

- experiments/location_comparison_2026-12-17.csv
- experiments/location_comparison_2026-12-17.json
