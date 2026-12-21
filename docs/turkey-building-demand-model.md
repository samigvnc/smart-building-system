# GridGuardian - Türkiye Bina Talep Modeli Doğrulaması

Tarih: 17 Aralık 2026

İncelenen backend model commit'i:
ae8f3f0c6097d807a60134b5e605009ac7a57660

## 1. Amaç

Canlı modda tarihsel BDG2 tüketim profilleri yerine bina tipi,
alanı, sıcaklık ve fiziksel özelliklerine bağlı elektrik talebi
tahmini üreten modelin matematiksel ve deneysel doğrulanması.

BDG2 yalnızca tarihsel doğrulama verisi olarak kullanılmıştır.

## 2. Java Core Engine doğrulaması

- Hastane için yüksek kritik yük önceliği.
- Konut için EV kaynaklı akşam talep piki.
- Küçük ölçekli bina ve gerçekçi batarya kayıpları.
- Hafta sonu düşük talep ve yüksek güneş üretimi.
- Negatif floating-point enerji değerlerine epsilon koruması.
- %10-%85 kritik yük oranlarında saatlik enerji korunumu.

76 farklı kritik yük oranı, 3 strateji ve 24 saat üzerinden
toplam 5472 saatlik simülasyon sonucu kontrol edilmiştir.

## 3. Yıllık EUI matematiksel doğrulaması

2026 yılının 365 günü için 1000 m2 alan, 20°C sabit sıcaklık,
ek donanım olmayan bina ve nötr EPİAŞ çarpanı kullanılmıştır.

| Bina tipi | Model hedefi | Hesaplanan taban EUI |
|---|---:|---:|
| COMMERCIAL | 135 | 135.015 |
| RESIDENTIAL | 55 | 54.994 |
| OFFICE | 95 | 95.047 |
| HEALTHCARE | 220 | 220.012 |
| EDUCATION | 80 | 80.035 |

Birim: kWh/m2/yıl.

Sapma her bina tipinde %0.05'in altındadır.
Bu deney modelin taban enerji hesabının kendi hedefleriyle
tutarlılığını gösterir. Bağımsız fiziksel doğruluk veya
standartlara tam uygunluk kanıtı değildir.

## 4. BDG2 çapraz doğrulaması

2017 ölçümleri kullanılmıştır. 500-50000 m2 aralığındaki
ofisler arasından, en az 330 tam günü bulunan ilk bina
alfabetik sırayla seçilmiştir.

Eksik veya tekrarlı saat içeren günler dışlanmıştır.
Elektrik ölçümleri ve hava sıcaklığı aynı saha ve zaman
bilgileriyle eşleştirilmiştir.

| Özellik | Değer |
|---|---:|
| Bina | Bull_office_Anne |
| Saha | Bull |
| Alan | 1499 m2 |
| Geçerli gün | 341 |
| Geçerli saat | 8184 |
| Ölçülen tüketim | 166179.50 kWh |
| Tahmin edilen tüketim | 161231.87 kWh |
| MAPE | %56.54 |
| MAE | 11.64 kWh |
| RMSE | 13.17 kWh |
| Pearson korelasyonu | 0.6021 |

Toplam tüketim tahmini ölçümden yaklaşık %2.98 düşüktür.
Bununla birlikte saatlik MAPE yüksektir. Korelasyon pozitif
ilişki gösterir, ancak tahmin doğruluğunun yüzdesi değildir.

Binanın gerçek HVAC, yalıtım ve donanım bilgileri bilinmediğinden
varsayılan klima/doğalgaz ve standart yalıtım kabul edilmiştir.
Ek asansör, EV ve kritik altyapı yükleri eklenmemiştir.
Model test binasının ölçümlerine göre yeniden ayarlanmamıştır.

Bu sonuç modelin saatlik düzeyde kalibrasyona ihtiyaç duyduğunu
göstermektedir. Tek bina sonucu genellenemez.

## 5. Üç kontrollü bina senaryosu

Sıcaklıklar, güneş profilleri ve elektrik fiyatları kontrollü
deney girdileridir. Gerçek şehir ölçümleri veya güncel
EPİAŞ fiyatları değildir.

Tüm senaryolarda 18:00-21:00 manuel kesinti, %95 şarj ve
deşarj verimliliği ve %50 başlangıç SOC kullanılmıştır.

| Senaryo | Alan (m2) | Sıcaklık (C) | Talep (kWh) | Kritik yük |
|---|---:|---:|---:|---:|
| Antalya ticari | 10000 | 35 | 6605.99 | %27 |
| Erzurum konut | 5000 | -5 | 2297.30 | %15 |
| İstanbul hastane | 10000 | 8 | 6667.58 | %77 |

| Senaryo | Strateji | Maliyet (TL) | Karşılanamayan (kWh) | Kritik karşılanamayan (kWh) |
|---|---|---:|---:|---:|
| Antalya | Basic | 6179.79 | 817.20 | 220.64 |
| Antalya | Smart | 6695.30 | 0 | 0 |
| Antalya | Custom | 7778.12 | 0 | 0 |
| Erzurum | Basic | 3123.03 | 478.43 | 71.77 |
| Erzurum | Smart | 3685.89 | 0 | 0 |
| Erzurum | Custom | 3949.72 | 3.43 | 0 |
| İstanbul | Basic | 10833.40 | 793.01 | 610.62 |
| İstanbul | Smart | 10993.38 | 0 | 0 |
| İstanbul | Custom | 12258.40 | 0 | 0 |

Smart strateji üç kontrollü senaryoda da karşılanamayan enerjiyi
sıfıra indirmiştir. Dolayısıyla enerji sürekliliğini artırmıştır.
Bununla birlikte Basic stratejiye kıyasla maliyet artışı oluşmuştur.
Gün sonu batarya dolulukları farklıdır.

Sonuçlar tüm koşullarda kesintisizlik garantisi vermez.

## 6. Yalıtım hassasiyet analizi

Antalya ticari bina senaryosunda diğer girdiler sabitken
yalıtım LOW seviyesinden HIGH seviyesine değiştirilmiştir.

| Parametre | LOW | HIGH |
|---|---:|---:|
| HVAC talebi (kWh) | 2687.42 | 1493.01 |
| Toplam talep (kWh) | 6605.99 | 5411.58 |

Modelin hesapladığı toplam talep %18.08 azalmıştır.
Bu, seçilen model katsayılarının sonucudur; gerçek bir
yalıtım uygulamasında garanti edilen tasarruf değildir.

## 7. Standart incelemesi ve metodolojik sınırlamalar

CIBSE TM46, ISO 52016-1, ISO 25745-2, BDEW, BEP-TR ve
IEC kaynaklarının kapsamları incelenmiştir.

- EUI değerleri projede seçilmiş model parametreleridir.
- CIBSE TM46 genel ofis elektrik referansı 95 kWh/m2/yıl
  iken hastane referansı 90 kWh/m2/yıldır. Modeldeki 220
  değeri doğrudan bu hastane referansından gelmemektedir.
- Toplam elektrik EUI değerinin taban yük olarak kullanılması
  ve HVAC/donanım eklenmesi çift sayım riski oluşturabilir.
- Derece-saat HVAC yaklaşımı basitleştirilmiştir. ISO 52016-1
  standardının tam bina hesaplama prosedürü uygulanmamıştır.
- Yalıtım çarpanları, asansör günlük tüketimi, EV kullanım
  süresi ve kritik yük oranları kalibrasyon varsayımlarıdır.
- BDEW saatlik şekilleriyle birebir sayısal eşleşme henüz
  bağımsız olarak doğrulanmamıştır.
- GridGuardian, sertifikalı BEP-TR veya fiziksel sayaç
  ölçüm sisteminin yerine geçen bir uygulama değildir.

Kullanıcı arayüzünde "standartlardan esinlenen mühendislik
tahmini" ifadesinin kullanılması önerilir. Tam standart
uygunluğu iddiası için ek doğrulama ve kalibrasyon gerekir.

## 8. Kaynaklar

- CIBSE TM46: Energy Benchmarks (2008):
  https://www.cibse.org/knowledge-research/knowledge-portal/tm46-energy-benchmarks/
- NHS Health Technical Memorandum 07-02, Part A:
  https://www.england.nhs.uk/wp-content/uploads/2021/05/HTM_07-02_Part_A_FINAL.pdf
- ISO 52016-1:2017:
  https://www.iso.org/standard/65696.html
- ISO 25745-2:2015:
  https://www.iso.org/standard/60951.html
- BDEW Standardlastprofile Strom:
  https://www.bdew.de/energie/standardlastprofile-strom/
- IEC 61851-1:2017:
  https://webstore.iec.ch/en/publication/33644
- IEC 61724-1:2021:
  https://webstore.iec.ch/en/publication/65561
- BEP-TR Bakanlık açıklaması:
  https://webdosya.csb.gov.tr/db/meslekihizmetler/menu/binalarda-enerji-performansi-uygulamasi-bep-tr_20241114050146.pdf
- Miller et al. (2020), Building Data Genome Project 2:
  https://pmc.ncbi.nlm.nih.gov/articles/PMC7591488/
- BDG2 veri deposu:
  https://github.com/buds-lab/building-data-genome-project-2

## 9. Deney kayıtları ve tekrar üretim

- experiments/bdg2_validation_metrics.json
- experiments/turkey_building_scenarios.csv
- experiments/validation-bdg2.ts
- experiments/validation-scenarios.ts

TypeScript deney dosyaları incelenen backend sürümünün
backend/ dizininde çalıştırılmak üzere saklanmıştır.
BDG2 deneyinde temizlenmiş elektrik ölçümleri, metadata ve
weather.csv dosyaları kullanılmıştır.

Ham veri dosyaları Git deposuna dahil edilmemiştir.

## 10. Entegrasyon durumu

Java motoru testleri ve üç aşamalı deneysel değerlendirme
tamamlanmıştır. Standart katsayılarının nihai onayı,
backend ekibiyle kalibrasyon ve kaynak mutabakatı ile
metodoloji arayüzünün son teknik incelemesine bağlıdır.
