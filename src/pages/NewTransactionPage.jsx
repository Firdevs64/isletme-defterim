/* ============================================================
   NewTransactionPage — Referans Ekran 5: Yeni İşlem (Satış / Alış / Tahsilat / Ödeme)
   Tam referans tasarıma uygun:
   - Üst Bar: ← Yeni İşlem
   - 4 İşlem Türü Butonu (Satış (İş), Alış (Gider), Tahsilat, Ödeme)
   - Cari * (Arama ikonu ile)
   - Tarih * (Takvim ikonu ile)
   - İş Adı * (Satış için) / Gider Adı * (Alış için)
   - Hesaplama Tipi: [Adet] [m²] (Satış için)
   - Adet & Birim Fiyat (₺) Yan Yana
   - Toplam Tutar Kutusu (Yeşil Büyük Rakam)
   - Açıklama
   - Kaydet Butonu (Teal)
============================================================ */
import { useEffect, useMemo, useState } from "react";
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";
import { formatMoney, getToday } from "../utils/transactionHelpers";
import { useAppDialog } from "../components/AppDialog";

const TYPES = [
  {
    key: "sale",
    label: "Satış (İş)",
    shortLabel: "Satış (İş)",
    color: "#16a34a",
    bg: "#ecfdf5",
    activeBg: "#16a34a",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="9" cy="21" r="1" />
        <circle cx="20" cy="21" r="1" />
        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
      </svg>
    ),
  },
  {
    key: "purchase",
    label: "Alış (Gider)",
    shortLabel: "Alış (Gider)",
    color: "#e11d48",
    bg: "#fff1f2",
    activeBg: "#e11d48",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
        <line x1="3" y1="6" x2="21" y2="6" />
        <path d="M16 10a4 4 0 0 1-8 0" />
      </svg>
    ),
  },
  {
    key: "collection",
    label: "Tahsilat",
    shortLabel: "Tahsilat",
    color: "#0284c7",
    bg: "#eff6ff",
    activeBg: "#0284c7",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <line x1="12" y1="5" x2="12" y2="19" />
        <polyline points="19 12 12 19 5 12" />
      </svg>
    ),
  },
  {
    key: "payout",
    label: "Ödeme",
    shortLabel: "Ödeme",
    color: "#ea580c",
    bg: "#fff7ed",
    activeBg: "#ea580c",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <line x1="12" y1="19" x2="12" y2="5" />
        <polyline points="5 12 12 5 19 12" />
      </svg>
    ),
  },
];

function NewTransactionPage({
  user,
  customers,
  onBack,
  initialType = "sale",
  initialCustomer = "",
  notebookId = "default",
}) {
  const { showAlert } = useAppDialog();
  const today = getToday();

  // İşlem Türü (Varsayılan Satış)
  const [selectedType, setSelectedType] = useState(initialType || "sale");

  // Form State
  const [form, setForm] = useState({
    customer: initialCustomer || "",
    date: today,
    dueDate: today,
    title: "",
    calculationType: "quantity",
    quantity: "",
    unitPrice: "",
    amount: "",
    description: "",
  });

  const [saving, setSaving] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountId, setAccountId] = useState("");
  const root = useMemo(
    () =>
      user?.uid
        ? notebookId === "default"
          ? ["users", user.uid]
          : ["users", user.uid, "notebooks", notebookId]
        : null,
    [user?.uid, notebookId],
  );
  const moneyMovement =
    selectedType === "collection" || selectedType === "payout";
  useEffect(() => {
    setAccounts([]);
    setAccountId("");
    setAccountsLoading(true);
    if (!root) {
      setAccountsLoading(false);
      return;
    }
    return onSnapshot(
      collection(db, ...root, "accounts"),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setAccounts(list);
        setAccountId((old) =>
          list.some((a) => a.id === old)
            ? old
            : list.length === 1
              ? list[0].id
              : "",
        );
        setAccountsLoading(false);
      },
      (err) => {
        console.error("Hesaplar yüklenemedi:", err);
        setAccountsLoading(false);
      },
    );
  }, [root]);

  /* ---- Toplam Tutar Hesapla (Adet/m² × Birim Fiyat veya Sabit) ---- */
  const calculatedAmount = useMemo(() => {
    if (
      selectedType === "purchase" ||
      selectedType === "collection" ||
      selectedType === "payout" ||
      form.calculationType === "fixed"
    ) {
      return Number(form.amount) || 0;
    }
    const q = Number(form.quantity) || 0;
    const p = Number(form.unitPrice) || 0;
    return Math.round((q * p + Number.EPSILON) * 100) / 100;
  }, [
    selectedType,
    form.calculationType,
    form.quantity,
    form.unitPrice,
    form.amount,
  ]);

  /* ---- Kaydet ---- */
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user) return;
    if (!form.customer.trim()) {
      await showAlert("Lütfen bir cari seçin.", {
        title: "Eksik Bilgi",
      });
      return;
    }

    if (selectedType === "sale" && !form.title.trim()) {
      await showAlert("Lütfen İş Adı alanını doldurun.", {
        title: "Eksik Bilgi",
      });
      return;
    }

    if (selectedType === "purchase" && !form.title.trim()) {
      await showAlert("Lütfen Gider Adı alanını doldurun.", {
        title: "Eksik Bilgi",
      });
      return;
    }

    const finalAmount = calculatedAmount;

    if (finalAmount <= 0) {
      await showAlert("Lütfen geçerli bir tutar girin.", {
        title: "Geçersiz Tutar",
      });
      return;
    }

    if (
      typeof notebookId !== "string" ||
      !notebookId.trim() ||
      notebookId.includes("/")
    ) {
      await showAlert("Geçerli bir defter seçilemedi.", {
        title: "Defter Hatası",
      });
      return;
    }

    if (
      moneyMovement &&
      (!accountId || !accounts.some((a) => a.id === accountId))
    ) {
      await showAlert("Lütfen bir kasa veya banka hesabı seçin.", {
        title: "Hesap Seçilmedi",
      });
      return;
    }
    if (
      !Number.isFinite(finalAmount) ||
      Math.abs(finalAmount * 100 - Math.round(finalAmount * 100)) > 0.000001
    ) {
      await showAlert("En fazla iki ondalık basamaklı bir tutar girin.", {
        title: "Geçersiz Tutar",
      });
      return;
    }
    setSaving(true);
    try {
      const data = {
        type: selectedType,
        customer: form.customer.trim(),
        title:
          form.title.trim() ||
          (selectedType === "collection"
            ? "Tahsilat"
            : selectedType === "payout"
              ? "Ödeme"
              : "İşlem"),
        calculationType:
          selectedType === "sale" ? form.calculationType : "fixed",
        unitType:
          selectedType === "sale"
            ? form.calculationType === "quantity"
              ? "adet"
              : form.calculationType === "squareMeter"
                ? "m2"
                : "fixed"
            : null,
        quantity:
          selectedType === "sale" && form.calculationType !== "fixed"
            ? Number(form.quantity)
            : null,
        unitPrice:
          selectedType === "sale" && form.calculationType !== "fixed"
            ? Number(form.unitPrice)
            : null,
        amount: finalAmount,
        date: form.date,
        dueDate:
          selectedType === "sale" || selectedType === "purchase"
            ? form.dueDate
            : null,
        description: form.description.trim(),
        createdAt: serverTimestamp(),
      };

      const transactionsRef =
        notebookId === "default"
          ? collection(db, "users", user.uid, "transactions")
          : collection(
              db,
              "users",
              user.uid,
              "notebooks",
              notebookId,
              "transactions",
            );

      if (moneyMovement) {
        const accountRef = doc(db, ...root, "accounts", accountId);
        const transactionRef = doc(transactionsRef);
        await runTransaction(db, async (tx) => {
          const accountSnap = await tx.get(accountRef);
          if (!accountSnap.exists())
            throw new Error("Seçilen hesap bulunamadı.");
          const balance = Number(
            accountSnap.data().currentBalance ??
              accountSnap.data().openingBalance ??
              0,
          );
          const nextCents =
            Math.round(balance * 100) +
            (selectedType === "collection" ? 1 : -1) *
              Math.round(finalAmount * 100);
          if (nextCents < 0)
            throw new Error("Seçilen hesapta yeterli bakiye yok.");
          tx.update(accountRef, { currentBalance: nextCents / 100 });
          tx.set(transactionRef, {
            ...data,
            accountId,
            accountName: accountSnap.data().name || "",
          });
        });
      } else {
        await addDoc(transactionsRef, data);
      }
      onBack();
    } catch (error) {
      console.error("İşlem kaydetme hatası:", error);

      await showAlert(
        error.message || "İşlem kaydedilemedi. Lütfen tekrar deneyin.",
        {
          title: "Kayıt Başarısız",
        },
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page sub-page new-transaction-page">
      {/* Header: ← Yeni İşlem */}
      <div className="custom-sub-header">
        <button type="button" className="sub-header-back-btn" onClick={onBack}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
        </button>
        <h1 className="sub-header-title">Yeni İşlem</h1>
      </div>

      <div className="screen-form-container">
        {/* 4 İşlem Türü Butonları (Yatay 4'lü Grid) */}
        <div className="nt-four-type-bar">
          {TYPES.map((t) => {
            const isActive = selectedType === t.key;
            return (
              <button
                key={t.key}
                type="button"
                className={`nt-four-type-btn ${isActive ? "active" : ""}`}
                style={{
                  backgroundColor: isActive ? t.activeBg : t.bg,
                  color: isActive ? "#ffffff" : t.color,
                }}
                onClick={() => setSelectedType(t.key)}
              >
                <div className="nt-four-type-icon">{t.icon}</div>
                <span className="nt-four-type-text">{t.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Ana Form */}
        <form onSubmit={handleSubmit} className="standard-app-form">
          {/* 1. Cari * (Arama İkonu ile) */}
          <div className="field-group">
            <label className="field-label">Cari *</label>

            <select
              className="field-text-input"
              value={form.customer}
              onChange={(e) => setForm({ ...form, customer: e.target.value })}
              required
            >
              <option value="">Cari seçin</option>

              {customers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Tarih * (Takvim İkonu ile) */}
          <div className="field-group">
            <label className="field-label">Tarih *</label>
            <div className="field-with-icon-right">
              <input
                type="date"
                className="field-text-input"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                required
              />
              <span className="field-right-icon">📅</span>
            </div>
          </div>
          {/* Vade Tarihi — sadece Satış ve Alış için */}
          {(selectedType === "sale" || selectedType === "purchase") && (
            <div className="field-group">
              <label className="field-label">Vade Tarihi *</label>

              <div className="field-with-icon-right">
                <input
                  type="date"
                  className="field-text-input"
                  value={form.dueDate}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      dueDate: e.target.value,
                    })
                  }
                  required
                />

                <span className="field-right-icon">📅</span>
              </div>
            </div>
          )}
          {/* 3. İş Adı / Gider Adı (Satış veya Alış ise) */}
          {(selectedType === "sale" || selectedType === "purchase") && (
            <div className="field-group">
              <label className="field-label">
                {selectedType === "sale" ? "İş Adı *" : "Gider Adı *"}
              </label>
              <input
                type="text"
                className="field-text-input"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
              />
            </div>
          )}

          {/* 4. Satış Hesaplama Türü: [Adet] [m²] */}
          {selectedType === "sale" && (
            <>
              <div className="unit-toggle-pills-row">
                <button
                  type="button"
                  className={`unit-pill-btn ${form.calculationType === "quantity" ? "active" : ""}`}
                  onClick={() =>
                    setForm({ ...form, calculationType: "quantity" })
                  }
                >
                  Adet
                </button>
                <button
                  type="button"
                  className={`unit-pill-btn ${form.calculationType === "squareMeter" ? "active" : ""}`}
                  onClick={() =>
                    setForm({ ...form, calculationType: "squareMeter" })
                  }
                >
                  m²
                </button>
              </div>

              {/* Adet / m² ve Birim Fiyat Yan Yana */}
              <div className="side-by-side-row">
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label">
                    {form.calculationType === "quantity"
                      ? "Adet"
                      : "Metrekare (m²)"}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="field-text-input"
                    value={form.quantity}
                    onChange={(e) =>
                      setForm({ ...form, quantity: e.target.value })
                    }
                  />
                </div>

                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label">Birim Fiyat (₺)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="field-text-input"
                    value={form.unitPrice}
                    onChange={(e) =>
                      setForm({ ...form, unitPrice: e.target.value })
                    }
                  />
                </div>
              </div>

              {/* Toplam Tutar Kutusu (Yeşil Rakam) */}
              <div className="toplam-tutar-highlight-card">
                <span className="tth-label">Toplam Tutar</span>
                <strong className="tth-amount">
                  {formatMoney(calculatedAmount)} ₺
                </strong>
              </div>
            </>
          )}

          {/* Tahsilat / Ödeme / Sabit Tutarlı Alış İçin Tutar Alanı */}
          {selectedType !== "sale" && (
            <div className="field-group">
              <label className="field-label">Tutar (₺) *</label>
              <div className="field-with-icon-right">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="field-text-input"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  required
                />
                <span className="field-right-icon">₺</span>
              </div>
            </div>
          )}

          {/* Yalnızca para hareketlerinde kasa/banka seçilir */}
          {moneyMovement && (
            <div className="field-group">
              <label className="field-label" htmlFor="nt-account">
                {selectedType === "collection"
                  ? "Paranın gireceği hesap *"
                  : "Paranın çıkacağı hesap *"}
              </label>
              <select
                id="nt-account"
                className="field-text-input"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
                disabled={accountsLoading || !accounts.length}
              >
                <option value="">
                  {accountsLoading ? "Hesaplar yükleniyor..." : "Hesap seçin"}
                </option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.type === "bank" ? "🏦" : "💵"} {a.name}
                  </option>
                ))}
              </select>
              {!accountsLoading && accounts.length === 0 && (
                <small style={{ color: "var(--text-sub)" }}>
                  Önce Menü → Kasalar ve Bankalar bölümünden hesap oluşturun.
                </small>
              )}
            </div>
          )}

          {/* Açıklama */}
          <div className="field-group">
            <label className="field-label">Açıklama</label>
            <textarea
              className="field-textarea-input"
              rows={2}
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </div>

          {/* Kaydet Butonu */}
          <button
            type="submit"
            className="primary-teal-btn"
            disabled={
              saving || (moneyMovement && (accountsLoading || !accounts.length))
            }
          >
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default NewTransactionPage;
