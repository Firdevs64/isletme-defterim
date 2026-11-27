/* ============================================================
   ReportsPage — Referans Ekran 8: Raporlar
   Tam referans tasarıma uygun:
   - Header: Raporlar
   - Sekmeler: [Bu Ay] [Bu Yıl] [Tarih Aralığı]
   - 4 Özet Kartı:
     1. Toplam Satış (Yeşil)
     2. Toplam Alış (Kırmızı)
     3. Tahsilat (Mavi)
     4. Ödeme (Turuncu)
   - "Aylık Gelir - Gider" Çift Bar Grafik Kartı (Y Ekseni: 40k, 30k, 20k, 10k, 0 & Legend)
   - "En Çok İşlem Yapılan Cariler" Kartı (İkon, Cari Adı, İşlem Sayısı, Progress Bar, Tutar)
============================================================ */
import { useEffect, useMemo, useState } from "react";
import { formatMoney, normalizeType } from "../utils/transactionHelpers";

function ReportsPage({ transactions = [], notebookId = "default" }) {
  const now = useMemo(() => new Date(), []);
  const [period, setPeriod] = useState("month"); // month | year | range
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");

  // Defter değiştirildiğinde eski defterin tarih filtresini taşımayalım.
  useEffect(() => {
    setPeriod("month");
    setRangeFrom("");
    setRangeTo("");
  }, [notebookId]);

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (!t.date) return false;
      if (period === "month") {
        const [y, m] = t.date.split("-").map(Number);
        return y === now.getFullYear() && m === now.getMonth() + 1;
      }
      if (period === "year") {
        const [y] = t.date.split("-").map(Number);
        return y === now.getFullYear();
      }
      if (period === "range" && rangeFrom && rangeTo) {
        return t.date >= rangeFrom && t.date <= rangeTo;
      }
      return true;
    });
  }, [transactions, period, rangeFrom, rangeTo, now]);

  /* 4 Özet Kartı Hesaplama */
  const summary = useMemo(() => {
    const totalSales = filtered
      .filter((t) => normalizeType(t.type) === "sale")
      .reduce((s, t) => s + Number(t.amount || 0), 0);

    const totalPurchases = filtered
      .filter((t) => normalizeType(t.type) === "purchase")
      .reduce((s, t) => s + Number(t.amount || 0), 0);

    const totalCollections = filtered
      .filter((t) => normalizeType(t.type) === "collection")
      .reduce((s, t) => s + Number(t.amount || 0), 0);

    const totalPayouts = filtered
      .filter((t) => normalizeType(t.type) === "payout")
      .reduce((s, t) => s + Number(t.amount || 0), 0);

    return { totalSales, totalPurchases, totalCollections, totalPayouts };
  }, [filtered]);

  /* Grafik, seçilen dönemle aynı işlemleri kullanır. */
  const monthlyChartData = useMemo(() => {
    const end =
      period === "range" && rangeTo ? new Date(`${rangeTo}T12:00:00`) : now;
    const validEnd = Number.isNaN(end.getTime()) ? now : end;
    const count = period === "year" ? 12 : 4;
    const months = Array.from({ length: count }, (_, index) => {
      const d =
        period === "year"
          ? new Date(now.getFullYear(), index, 1)
          : new Date(
              validEnd.getFullYear(),
              validEnd.getMonth() - (count - index - 1),
              1,
            );
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      return {
        monthKey,
        label: new Intl.DateTimeFormat("tr-TR", { month: "short" }).format(d),
        income: 0,
        expense: 0,
      };
    });
    const byMonth = new Map(months.map((month) => [month.monthKey, month]));
    filtered.forEach((t) => {
      const month = byMonth.get(
        typeof t.date === "string" ? t.date.slice(0, 7) : "",
      );
      if (!month) return;
      const amount = Number(t.amount);
      if (!Number.isFinite(amount) || amount <= 0) return;
      const type = normalizeType(t.type);
      if (type === "collection") month.income += amount;
      if (type === "payout") month.expense += amount;
    });
    return months;
  }, [filtered, period, rangeTo, now]);

  const highestBar = Math.max(
    0,
    ...monthlyChartData.flatMap((d) => [d.income, d.expense]),
  );
  const maxBarValue = highestBar > 0 ? Math.ceil(highestBar / 4) * 4 : 4;
  const axisLabels = Array.from({ length: 5 }, (_, i) =>
    new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 }).format(
      (maxBarValue * (4 - i)) / 4,
    ),
  );

  /* En Çok İşlem Yapılan Cariler */
  const topCustomers = useMemo(() => {
    const map = {};

    filtered.forEach((t) => {
      if (!t.customer) return;

      if (!map[t.customer]) {
        map[t.customer] = {
          name: t.customer,
          count: 0,
        };
      }

      map[t.customer].count += 1;
    });

    return Object.values(map)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
  }, [filtered]);

  const maxCustCount = topCustomers.length > 0 ? topCustomers[0].count || 1 : 1;

  return (
    <div className="page raporlar-page">
      {/* Header: Raporlar */}
      <div className="raporlar-top-header">
        <h1 className="raporlar-title">Raporlar</h1>
      </div>

      {/* Dönem Sekmeleri: [Bu Ay] [Bu Yıl] [Tarih Aralığı] */}
      <div className="raporlar-period-pills-row">
        <button
          type="button"
          className={`raporlar-pill ${period === "month" ? "active" : ""}`}
          onClick={() => setPeriod("month")}
        >
          Bu Ay
        </button>
        <button
          type="button"
          className={`raporlar-pill ${period === "year" ? "active" : ""}`}
          onClick={() => setPeriod("year")}
        >
          Bu Yıl
        </button>
        <button
          type="button"
          className={`raporlar-pill ${period === "range" ? "active" : ""}`}
          onClick={() => setPeriod("range")}
        >
          Tarih Aralığı
        </button>
      </div>

      {/* Tarih Aralığı Seçicisi */}
      {period === "range" && (
        <div className="raporlar-range-inputs-row">
          <input
            type="date"
            className="field-text-input"
            value={rangeFrom}
            onChange={(e) => setRangeFrom(e.target.value)}
          />
          <span className="range-sep">—</span>
          <input
            type="date"
            className="field-text-input"
            value={rangeTo}
            onChange={(e) => setRangeTo(e.target.value)}
          />
        </div>
      )}

      {/* 4 Özet Kart (2x2 Grid) */}
      <div className="raporlar-summary-four-grid">
        {/* 1. Toplam Satış (Yeşil) */}
        <div className="rapor-summary-card rsc-sales">
          <span className="rsc-label">Toplam Satış</span>
          <strong className="rsc-amount amount-green">
            {formatMoney(summary.totalSales)} ₺
          </strong>
        </div>

        {/* 2. Toplam Alış (Kırmızı) */}
        <div className="rapor-summary-card rsc-purchases">
          <span className="rsc-label">Toplam Alış</span>
          <strong className="rsc-amount amount-red">
            {formatMoney(summary.totalPurchases)} ₺
          </strong>
        </div>

        {/* 3. Tahsilat (Mavi) */}
        <div className="rapor-summary-card rsc-collections">
          <span className="rsc-label">Tahsilat</span>
          <strong className="rsc-amount amount-blue">
            {formatMoney(summary.totalCollections)} ₺
          </strong>
        </div>

        {/* 4. Ödeme (Turuncu) */}
        <div className="rapor-summary-card rsc-payouts">
          <span className="rsc-label">Ödeme</span>
          <strong className="rsc-amount amount-orange">
            {formatMoney(summary.totalPayouts)} ₺
          </strong>
        </div>
      </div>

      {/* Alt Grafikler & Analiz Grid (Masaüstünde Yan Yana 2 Kolon, Mobilde Doğal Sıralı) */}
      <div className="rapor-cards-grid">
        {/* Aylık Gelir - Gider Bar Grafik Kartı */}
        <div className="rapor-chart-card">
          <div className="rcc-header-line">
            <strong className="rcc-card-title">Aylık Gelir - Gider</strong>
            <div className="rcc-legend-box">
              <span className="rcc-legend-item">
                <span className="legend-square legend-blue" /> Gelir
              </span>
              <span className="rcc-legend-item">
                <span className="legend-square legend-red" /> Gider
              </span>
            </div>
          </div>

          {/* Grafik Alanı (Y-Ekseni + Bar Çiftleri) */}
          <div className="barchart-with-axis">
            {/* Sol Y-Ekseni Etiketleri */}
            <div className="chart-y-axis">
              {axisLabels.map((value, index) => (
                <span key={index}>{value}</span>
              ))}
            </div>

            {/* Barlar */}
            <div
              className={`chart-bars-area ${period === "year" ? "chart-bars-area-year" : ""}`}
            >
              {monthlyChartData.map((d, idx) => {
                const incomeHeight = Math.min(
                  100,
                  d.income === 0
                    ? 0
                    : Math.max(2, (d.income / maxBarValue) * 100),
                );
                const expenseHeight = Math.min(
                  100,
                  d.expense === 0
                    ? 0
                    : Math.max(2, (d.expense / maxBarValue) * 100),
                );

                return (
                  <div key={idx} className="chart-bar-group">
                    <div className="chart-bars-pair">
                      <div
                        className="c-bar c-bar-blue"
                        style={{ height: `${incomeHeight}%` }}
                        title={`Gelir: ${formatMoney(d.income)} ₺`}
                      />
                      <div
                        className="c-bar c-bar-red"
                        style={{ height: `${expenseHeight}%` }}
                        title={`Gider: ${formatMoney(d.expense)} ₺`}
                      />
                    </div>
                    <span className="chart-bar-month-label">{d.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* En Çok İşlem Yapılan Cariler Kartı */}
        <div className="rapor-top-cariler-card">
          <div className="rcc-header-line">
            <strong className="rcc-card-title">
              En Çok İşlem Yapılan Cariler
            </strong>
          </div>

          {topCustomers.length === 0 ? (
            <div className="empty-tab-notice" style={{ padding: "20px 0" }}>
              <span>Seçilen dönemde işlem yapılmış cari bulunmuyor.</span>
            </div>
          ) : (
            <div className="top-cariler-list">
              {topCustomers.map((cust, idx) => {
                const percent = Math.round((cust.count / maxCustCount) * 100);
                const isFirst = idx === 0;

                return (
                  <div key={cust.name} className="top-cari-row">
                    {/* İkon */}
                    <div
                      className={`top-cari-icon-circle ${isFirst ? "bg-green-soft" : "bg-blue-soft"}`}
                    >
                      {isFirst ? "🛡️" : "👤"}
                    </div>

                    {/* İsim & İşlem Sayısı & Progress Bar */}
                    <div className="top-cari-mid-wrap">
                      <strong className="top-cari-name">{cust.name}</strong>
                      <span className="top-cari-count">
                        Seçilen dönemde {cust.count} işlem
                      </span>
                      <div className="top-cari-progress-bg">
                        <div
                          className="top-cari-progress-fill"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>

                    {/* Tutar */}
                    <strong className="top-cari-amount">
                      {cust.count} işlem
                    </strong>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ReportsPage;
