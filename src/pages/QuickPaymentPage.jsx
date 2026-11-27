/* Hızlı Tahsilat / Ödeme — deftere özel kasa/banka bağlantısı */
import { useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";
import { getToday } from "../utils/transactionHelpers";
import { useAppDialog } from "../components/AppDialog";

export default function QuickPaymentPage({
  user,
  customers = [],
  initialType = "collection",
  onBack,
  notebookId = "default",
}) {
  const { showAlert } = useAppDialog();
  const [type, setType] = useState(
    initialType === "payout" ? "payout" : "collection",
  );
  const [form, setForm] = useState({
    customer: "",
    date: getToday(),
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
        console.error(err);
        setAccountsLoading(false);
      },
    );
  }, [root]);

  const handleAddAmount = (addVal) =>
    setForm((prev) => ({
      ...prev,
      amount: String((Number(prev.amount) || 0) + addVal),
    }));
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user || saving) return;
    if (!form.customer.trim())
      return showAlert("Lütfen bir cari seçin.", { title: "Eksik Bilgi" });
    const amount = Number(form.amount);
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001
    )
      return showAlert(
        "İki ondalık basamağı geçmeyen geçerli bir tutar girin.",
        { title: "Geçersiz Tutar" },
      );
    if (!form.date)
      return showAlert("Lütfen tarih seçin.", { title: "Eksik Bilgi" });
    if (!root || !accountId || !accounts.some((a) => a.id === accountId))
      return showAlert("Lütfen bir kasa veya banka hesabı seçin.", {
        title: "Hesap Seçilmedi",
      });
    setSaving(true);
    try {
      const accountRef = doc(db, ...root, "accounts", accountId);
      const txnRef = doc(collection(db, ...root, "transactions"));
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(accountRef);
        if (!snap.exists()) throw new Error("Seçilen hesap bulunamadı.");
        const current = Number(
          snap.data().currentBalance ?? snap.data().openingBalance ?? 0,
        );
        const nextCents =
          Math.round(current * 100) +
          (type === "collection" ? 1 : -1) * Math.round(amount * 100);
        if (nextCents < 0)
          throw new Error("Seçilen hesapta yeterli bakiye yok.");
        tx.update(accountRef, { currentBalance: nextCents / 100 });
        tx.set(txnRef, {
          type,
          customer: form.customer.trim(),
          title: type === "collection" ? "Tahsilat" : "Ödeme",
          amount,
          date: form.date,
          description: form.description.trim(),
          accountId,
          accountName: snap.data().name || "",
          createdAt: serverTimestamp(),
        });
      });
      onBack?.();
    } catch (error) {
      console.error("Tahsilat/ödeme kaydedilemedi:", error);
      await showAlert(error.message || "İşlem kaydedilemedi.", {
        title: "Kayıt Başarısız",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page sub-page quick-payment-page">
      <div className="custom-sub-header">
        <button
          type="button"
          className="sub-header-back-btn"
          onClick={onBack}
          aria-label="Geri dön"
        >
          ‹
        </button>
        <h1 className="sub-header-title">Hızlı Tahsilat / Ödeme</h1>
      </div>
      <div className="screen-form-container">
        <div className="qp-dual-tabs-bar">
          <button
            type="button"
            className={`qp-dual-tab-btn ${type === "collection" ? "active-collection" : ""}`}
            onClick={() => setType("collection")}
          >
            Tahsilat (Para Girişi)
          </button>
          <button
            type="button"
            className={`qp-dual-tab-btn ${type === "payout" ? "active-payout" : ""}`}
            onClick={() => setType("payout")}
          >
            Ödeme (Para Çıkışı)
          </button>
        </div>
        <form onSubmit={handleSubmit} className="standard-app-form">
          <div className="field-group">
            <label className="field-label" htmlFor="qp-customer">
              Cari *
            </label>
            <select
              id="qp-customer"
              className="field-text-input"
              value={form.customer}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, customer: e.target.value }))
              }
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
          <div className="field-group">
            <label className="field-label" htmlFor="qp-account">
              {type === "collection"
                ? "Paranın gireceği hesap *"
                : "Paranın çıkacağı hesap *"}
            </label>
            <select
              id="qp-account"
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
          <div className="field-group">
            <label className="field-label" htmlFor="qp-date">
              Tarih *
            </label>
            <div className="field-with-icon-right">
              <input
                id="qp-date"
                type="date"
                className="field-text-input"
                value={form.date}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, date: e.target.value }))
                }
                required
              />
              <span className="field-right-icon">📅</span>
            </div>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="qp-amount">
              Tutar *
            </label>
            <div className="field-with-icon-right">
              <input
                id="qp-amount"
                type="number"
                min="0.01"
                step="0.01"
                className="field-text-input"
                value={form.amount}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, amount: e.target.value }))
                }
                required
              />
              <span className="field-right-icon">₺</span>
            </div>
            <div className="quick-amount-chips-row">
              {[500, 1000, 5000, 10000].map((v) => (
                <button
                  key={v}
                  type="button"
                  className="quick-chip-btn"
                  onClick={() => handleAddAmount(v)}
                >
                  +{v.toLocaleString("tr-TR")}
                </button>
              ))}
            </div>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="qp-description">
              Açıklama
            </label>
            <textarea
              id="qp-description"
              className="field-textarea-input"
              rows={3}
              maxLength={200}
              value={form.description}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, description: e.target.value }))
              }
            />
            <span className="field-char-counter">
              {form.description.length}/200
            </span>
          </div>
          <button
            type="submit"
            className="primary-teal-btn"
            disabled={saving || accountsLoading || !accounts.length}
          >
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </form>
      </div>
    </div>
  );
}
