import { useEffect, useMemo, useState } from "react";
import {
  addDoc,
  collection,
  doc,
  getDocs,
  onSnapshot,
  runTransaction,
  updateDoc,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";
import { useAppDialog } from "../components/AppDialog";

const money = (value) =>
  new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" }).format(
    Number(value) || 0,
  );

const parseAmount = (value) => {
  const raw = String(value).trim().replace(/\s/g, "");
  if (!raw) return NaN;
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw;
  return Number(normalized);
};

const balanceOf = (account) =>
  Number(account.currentBalance ?? account.openingBalance ?? 0);

export default function AccountsPage({
  user,
  notebookId = "default",
  notebookName = "Ana Defter",
  onBack,
}) {
  const { showAlert, showConfirm } = useAppDialog();
  const [openAccountMenu, setOpenAccountMenu] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [accounts, setAccounts] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState("cash");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [bankName, setBankName] = useState("");
  const [showTransfer, setShowTransfer] = useState(false);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferNote, setTransferNote] = useState("");
  const [transferring, setTransferring] = useState(false);
  const [success, setSuccess] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState("cash");
  const [editBankName, setEditBankName] = useState("");
  const [editSaving, setEditSaving] = useState(false);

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
    setTransfers([]);
    setLoading(true);
    setError("");
    setSuccess("");
    setAdding(false);
    setShowTransfer(false);
    setEditingId("");
    setOpenAccountMenu("");
    setFromId("");
    setToId("");
    if (!root) {
      setLoading(false);
      return;
    }
    const unsubscribeAccounts = onSnapshot(
      collection(db, ...root, "accounts"),
      (snapshot) => {
        setAccounts(
          snapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
        );
        setLoading(false);
      },
      (err) => {
        console.error("Hesaplar yüklenemedi:", err);
        setError("Hesaplar yüklenemedi. Bağlantınızı kontrol edin.");
        setLoading(false);
      },
    );
    const unsubscribeTransfers = onSnapshot(
      collection(db, ...root, "accountTransfers"),
      (snapshot) => {
        setTransfers(
          snapshot.docs
            .map((item) => ({ id: item.id, ...item.data() }))
            .sort(
              (a, b) =>
                (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0),
            ),
        );
      },
      (err) => console.error("Transfer geçmişi yüklenemedi:", err),
    );
    return () => {
      unsubscribeAccounts();
      unsubscribeTransfers();
    };
  }, [root]);

  const save = async (event) => {
    event.preventDefault();
    if (!root || saving) return;
    const cleanedName = name.trim();
    const amount = parseAmount(openingBalance);
    setSuccess("");
    if (!cleanedName) return setError("Hesap adını girin.");
    if (!Number.isFinite(amount) || amount < 0)
      return setError("Geçerli, sıfır veya pozitif bir açılış bakiyesi girin.");
    if (
      accounts.some(
        (a) =>
          a.name?.trim().toLocaleLowerCase("tr-TR") ===
          cleanedName.toLocaleLowerCase("tr-TR"),
      )
    )
      return setError("Bu defterde aynı isimde bir hesap zaten var.");
    setSaving(true);
    setError("");
    try {
      await addDoc(collection(db, ...root, "accounts"), {
        name: cleanedName,
        type,
        bankName: type === "bank" ? bankName.trim() : "",
        currency: "TRY",
        openingBalance: amount,
        currentBalance: amount,
        createdAt: serverTimestamp(),
      });
      setName("");
      setType("cash");
      setOpeningBalance("0");
      setBankName("");
      setAdding(false);
      setSuccess("Hesap oluşturuldu.");
    } catch (err) {
      console.error("Hesap oluşturulamadı:", err);
      setError("Hesap kaydedilemedi. Tekrar deneyin.");
    } finally {
      setSaving(false);
    }
  };

  const transfer = async (event) => {
    event.preventDefault();
    if (!root || transferring) return;
    setError("");
    setSuccess("");
    const amount = parseAmount(transferAmount);
    if (!fromId || !toId || fromId === toId)
      return setError("Farklı iki hesap seçmelisin.");
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      Math.round(amount * 100) !== amount * 100
    )
      return setError(
        "İki ondalık basamağı geçmeyen, sıfırdan büyük bir tutar gir.",
      );
    const source = accounts.find((a) => a.id === fromId);
    const destination = accounts.find((a) => a.id === toId);
    if (!source || !destination)
      return setError("Seçilen hesaplar bulunamadı.");
    const sourceRef = doc(db, ...root, "accounts", fromId);
    const destinationRef = doc(db, ...root, "accounts", toId);
    const transferRef = doc(collection(db, ...root, "accountTransfers"));
    setTransferring(true);
    try {
      await runTransaction(db, async (transaction) => {
        const sourceSnap = await transaction.get(sourceRef);
        const destinationSnap = await transaction.get(destinationRef);
        if (!sourceSnap.exists() || !destinationSnap.exists())
          throw new Error("Hesaplardan biri artık mevcut değil.");
        const fromBalance = balanceOf(sourceSnap.data());
        const toBalance = balanceOf(destinationSnap.data());
        const cents = Math.round(amount * 100);
        const fromCents = Math.round(fromBalance * 100);
        const toCents = Math.round(toBalance * 100);
        if (fromCents < cents)
          throw new Error("Kaynak hesapta yeterli bakiye yok.");
        transaction.update(sourceRef, {
          currentBalance: (fromCents - cents) / 100,
        });
        transaction.update(destinationRef, {
          currentBalance: (toCents + cents) / 100,
        });
        transaction.set(transferRef, {
          fromAccountId: fromId,
          toAccountId: toId,
          fromAccountName: sourceSnap.data().name,
          toAccountName: destinationSnap.data().name,
          amount: cents / 100,
          currency: "TRY",
          note: transferNote.trim(),
          createdAt: serverTimestamp(),
        });
      });
      setTransferAmount("");
      setTransferNote("");
      setShowTransfer(false);
      setSuccess("Transfer başarıyla tamamlandı. Toplam bakiye değişmedi.");
    } catch (err) {
      console.error("Transfer başarısız:", err);
      setError(err.message || "Transfer yapılamadı. Tekrar deneyin.");
    } finally {
      setTransferring(false);
    }
  };

  const beginEdit = (account) => {
    setEditingId(account.id);
    setEditName(account.name || "");
    setEditType(account.type === "bank" ? "bank" : "cash");
    setEditBankName(account.bankName || "");
    setError("");
    setSuccess("");
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!root || !editingId || editSaving) return;
    const cleanedName = editName.trim();
    if (!cleanedName) return setError("Hesap adı boş olamaz.");
    if (
      accounts.some(
        (a) =>
          a.id !== editingId &&
          a.name?.trim().toLocaleLowerCase("tr-TR") ===
            cleanedName.toLocaleLowerCase("tr-TR"),
      )
    )
      return setError("Bu defterde aynı isimde bir hesap var.");
    setEditSaving(true);
    setError("");
    try {
      await updateDoc(doc(db, ...root, "accounts", editingId), {
        name: cleanedName,
        type: editType,
        bankName: editType === "bank" ? editBankName.trim() : "",
      });
      setEditingId("");
      setSuccess("Hesap bilgileri güncellendi. Bakiye değişmedi.");
    } catch (err) {
      console.error("Hesap düzenlenemedi:", err);
      setError("Hesap güncellenemedi.");
    } finally {
      setEditSaving(false);
    }
  };

  const deleteAccount = async (account) => {
    if (!root || deletingId) return;
    setOpenAccountMenu("");
    const confirmed = await showConfirm(
      `“${account.name}” hesabını kalıcı olarak silmek istiyor musunuz? Yalnızca bakiyesi sıfır olan ve geçmiş işlemlerde kullanılmamış hesaplar silinebilir.`,
      {
        title: "Hesabı Sil",
        confirmText: "Hesabı Sil",
        cancelText: "Vazgeç",
        danger: true,
      },
    );
    if (!confirmed) return;

    setDeletingId(account.id);
    setError("");
    setSuccess("");
    try {
      // Hesapların işlem ve transfer bağlantıları korunur.
      const [transactionsSnapshot, transfersSnapshot] = await Promise.all([
        getDocs(collection(db, ...root, "transactions")),
        getDocs(collection(db, ...root, "accountTransfers")),
      ]);
      const usedInTransaction = transactionsSnapshot.docs.some(
        (item) => item.data().accountId === account.id,
      );
      const usedInTransfer = transfersSnapshot.docs.some((item) => {
        const record = item.data();
        return (
          record.fromAccountId === account.id ||
          record.toAccountId === account.id
        );
      });
      if (usedInTransaction || usedInTransfer) {
        throw new Error(
          "Bu hesapta işlem veya transfer geçmişi var. Kayıtların bütünlüğünü korumak için hesap silinemez.",
        );
      }
      const accountRef = doc(db, ...root, "accounts", account.id);
      await runTransaction(db, async (tx) => {
        const snapshot = await tx.get(accountRef);
        if (!snapshot.exists()) throw new Error("Hesap zaten silinmiş.");
        const balance = balanceOf(snapshot.data());
        if (!Number.isFinite(balance) || Math.round(balance * 100) !== 0) {
          throw new Error("Bakiyesi sıfır olmayan hesap silinemez.");
        }
        tx.delete(accountRef);
      });
      if (editingId === account.id) setEditingId("");
      setSuccess(`“${account.name}” hesabı silindi.`);
    } catch (err) {
      console.error("Hesap silinemedi:", err);
      await showAlert(err.message || "Hesap silinemedi.", {
        title: "Silme Başarısız",
      });
    } finally {
      setDeletingId("");
    }
  };

  const totalBalance = accounts.reduce(
    (sum, account) => sum + balanceOf(account),
    0,
  );
  return (
    <div className="page sub-page menu-sub-page" style={{ paddingBottom: 32 }}>
      <div className="custom-sub-header">
        <button
          type="button"
          className="sub-header-back-btn"
          onClick={onBack}
          aria-label="Menüye dön"
        >
          ‹
        </button>
        <h1 className="sub-header-title">Kasalar ve Bankalar</h1>
      </div>
      <div
        className="screen-form-container"
        style={{ display: "grid", gap: 16 }}
      >
        <div className="settings-section-card">
          <div style={{ color: "var(--text-sub)", fontSize: 13 }}>
            Aktif defter
          </div>
          <h2 className="settings-section-title" style={{ marginTop: 6 }}>
            {notebookName}
          </h2>
          <div style={{ color: "var(--text-sub)", fontSize: 13 }}>
            Toplam hesap bakiyesi
          </div>
          <strong
            style={{
              display: "block",
              fontSize: 26,
              color: "var(--text-main)",
              marginTop: 6,
            }}
          >
            {money(totalBalance)}
          </strong>
          <p
            style={{
              fontSize: 12,
              color: "var(--text-sub)",
              lineHeight: 1.6,
              marginTop: 10,
            }}
          >
            Açılış bakiyeleri, hesaplar arası transferler ve hesaba bağlanmış
            yeni tahsilat/ödemeler dahildir. Eski işlemler geriye dönük olarak
            bakiyelere eklenmez.
          </p>
        </div>
        <button
          type="button"
          className="primary-teal-btn"
          onClick={() => {
            setAdding((v) => !v);
            setShowTransfer(false);
            setError("");
            setSuccess("");
          }}
        >
          {adding ? "Vazgeç" : "+ Yeni Kasa / Banka Hesabı"}
        </button>
        {adding && (
          <form className="standard-app-form" onSubmit={save}>
            <div className="field-group">
              <label className="field-label" htmlFor="account-type">
                Hesap türü
              </label>
              <select
                id="account-type"
                className="field-text-input"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="cash">Kasa (Nakit)</option>
                <option value="bank">Banka Hesabı</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="account-name">
                Hesap adı
              </label>
              <input
                id="account-name"
                className="field-text-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  type === "cash" ? "Örn. Ana Kasa" : "Örn. İş Bankası TL"
                }
                maxLength={80}
                required
              />
            </div>
            {type === "bank" && (
              <div className="field-group">
                <label className="field-label" htmlFor="bank-name">
                  Banka adı (isteğe bağlı)
                </label>
                <input
                  id="bank-name"
                  className="field-text-input"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Örn. İş Bankası"
                  maxLength={80}
                />
              </div>
            )}
            <div className="field-group">
              <label className="field-label" htmlFor="opening-balance">
                Açılış bakiyesi (₺)
              </label>
              <input
                id="opening-balance"
                className="field-text-input"
                type="text"
                inputMode="decimal"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                placeholder="0"
                required
              />
            </div>
            <button
              type="submit"
              className="primary-teal-btn"
              disabled={saving}
            >
              {saving ? "Kaydediliyor..." : "Hesabı Kaydet"}
            </button>
          </form>
        )}
        <button
          type="button"
          className="primary-teal-btn"
          disabled={accounts.length < 2 || loading}
          onClick={() => {
            setShowTransfer((v) => !v);
            setAdding(false);
            setError("");
            setSuccess("");
          }}
        >
          {showTransfer ? "Transferi Kapat" : "⇄ Hesaplar Arası Transfer"}
        </button>
        {showTransfer && (
          <form className="standard-app-form" onSubmit={transfer}>
            <div className="field-group">
              <label className="field-label" htmlFor="transfer-from">
                Gönderen hesap
              </label>
              <select
                id="transfer-from"
                className="field-text-input"
                value={fromId}
                onChange={(e) => setFromId(e.target.value)}
                required
              >
                <option value="">Hesap seç</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {money(balanceOf(a))}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="transfer-to">
                Alıcı hesap
              </label>
              <select
                id="transfer-to"
                className="field-text-input"
                value={toId}
                onChange={(e) => setToId(e.target.value)}
                required
              >
                <option value="">Hesap seç</option>
                {accounts
                  .filter((a) => a.id !== fromId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="transfer-amount">
                Transfer tutarı (₺)
              </label>
              <input
                id="transfer-amount"
                className="field-text-input"
                type="text"
                inputMode="decimal"
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                placeholder="Örn. 300"
                required
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="transfer-note">
                Açıklama (isteğe bağlı)
              </label>
              <input
                id="transfer-note"
                className="field-text-input"
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                maxLength={200}
                placeholder="Transfer açıklaması"
              />
            </div>
            <button
              type="submit"
              className="primary-teal-btn"
              disabled={transferring}
            >
              {transferring ? "Aktarılıyor..." : "Transfer Yap"}
            </button>
          </form>
        )}
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="form-success-banner" role="status">
            ✓ {success}
          </div>
        )}
        <div className="settings-section-card">
          <h2 className="settings-section-title">
            Hesaplarım ({accounts.length})
          </h2>
          {loading ? (
            <p style={{ color: "var(--text-sub)" }}>Hesaplar yükleniyor...</p>
          ) : accounts.length === 0 ? (
            <p style={{ color: "var(--text-sub)", lineHeight: 1.6 }}>
              Bu defterde henüz kasa veya banka hesabı yok. Yukarıdaki butondan
              ilk hesabını oluşturabilirsin.
            </p>
          ) : (
            accounts.map((account) => (
              <div
                key={account.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "14px 0",
                  borderTop:
                    "1px solid var(--border-color, rgba(128,128,128,.18))",
                }}
              >
                <div>
                  <strong
                    style={{ display: "block", color: "var(--text-main)" }}
                  >
                    {account.type === "bank" ? "🏦" : "💵"} {account.name}
                  </strong>
                  <span style={{ color: "var(--text-sub)", fontSize: 12 }}>
                    {account.type === "bank"
                      ? account.bankName || "Banka Hesabı"
                      : "Nakit Kasa"}
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    flexShrink: 0,
                  }}
                >
                  <strong
                    style={{ color: "var(--text-main)", whiteSpace: "nowrap" }}
                  >
                    {money(balanceOf(account))}
                  </strong>
                  <div style={{ position: "relative" }}>
                    <button
                      type="button"
                      aria-label={`${account.name} hesap işlemleri`}
                      aria-expanded={openAccountMenu === account.id}
                      onClick={() =>
                        setOpenAccountMenu((prev) =>
                          prev === account.id ? "" : account.id,
                        )
                      }
                      disabled={Boolean(deletingId)}
                      style={{
                        border: "1px solid var(--border-color, #e5e7eb)",
                        borderRadius: 10,
                        background: "var(--card-bg, transparent)",
                        color: "var(--text-main)",
                        width: 36,
                        height: 36,
                        cursor: "pointer",
                        fontSize: 20,
                      }}
                    >
                      ⋮
                    </button>
                    {openAccountMenu === account.id && (
                      <div
                        style={{
                          position: "absolute",
                          right: 0,
                          top: "calc(100% + 5px)",
                          zIndex: 20,
                          minWidth: 130,
                          padding: 5,
                          borderRadius: 12,
                          border: "1px solid var(--border-color, #e5e7eb)",
                          background: "var(--card-bg, var(--bg-card, #fff))",
                          boxShadow: "0 8px 25px rgba(0,0,0,.13)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenAccountMenu("");
                            beginEdit(account);
                          }}
                          style={{
                            display: "block",
                            width: "100%",
                            padding: 10,
                            textAlign: "left",
                            border: 0,
                            borderRadius: 8,
                            background: "transparent",
                            color: "var(--text-main)",
                            cursor: "pointer",
                          }}
                        >
                          Düzenle
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteAccount(account)}
                          style={{
                            display: "block",
                            width: "100%",
                            padding: 10,
                            textAlign: "left",
                            border: 0,
                            borderRadius: 8,
                            background: "transparent",
                            color: "#dc2626",
                            cursor: "pointer",
                          }}
                        >
                          {deletingId === account.id ? "Siliniyor..." : "Sil"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
          {editingId && (
            <form
              className="standard-app-form"
              onSubmit={saveEdit}
              style={{ marginTop: 14 }}
            >
              <h3 style={{ color: "var(--text-main)" }}>
                Hesap Bilgilerini Düzenle
              </h3>
              <div className="field-group">
                <label className="field-label" htmlFor="edit-account-name">
                  Hesap adı
                </label>
                <input
                  id="edit-account-name"
                  className="field-text-input"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={80}
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="edit-account-type">
                  Hesap türü
                </label>
                <select
                  id="edit-account-type"
                  className="field-text-input"
                  value={editType}
                  onChange={(e) => setEditType(e.target.value)}
                >
                  <option value="cash">Kasa (Nakit)</option>
                  <option value="bank">Banka Hesabı</option>
                </select>
              </div>
              {editType === "bank" && (
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-bank-name">
                    Banka adı
                  </label>
                  <input
                    id="edit-bank-name"
                    className="field-text-input"
                    value={editBankName}
                    onChange={(e) => setEditBankName(e.target.value)}
                    maxLength={80}
                  />
                </div>
              )}
              <div style={{ display: "flex", gap: 10 }}>
                <button
                  type="submit"
                  className="primary-teal-btn"
                  disabled={editSaving}
                >
                  {editSaving ? "Kaydediliyor..." : "Değişiklikleri Kaydet"}
                </button>
                <button
                  type="button"
                  className="primary-teal-btn"
                  onClick={() => setEditingId("")}
                  disabled={editSaving}
                >
                  Vazgeç
                </button>
              </div>
            </form>
          )}
        </div>
        {transfers.length > 0 && (
          <div className="settings-section-card">
            <h2 className="settings-section-title">Transfer Geçmişi</h2>
            {transfers.map((item) => (
              <div
                key={item.id}
                style={{
                  padding: "12px 0",
                  borderTop:
                    "1px solid var(--border-color, rgba(128,128,128,.18))",
                }}
              >
                <strong style={{ color: "var(--text-main)" }}>
                  {item.fromAccountName} → {item.toAccountName}
                </strong>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    marginTop: 5,
                    color: "var(--text-sub)",
                    fontSize: 13,
                  }}
                >
                  <span>{item.note || "Hesaplar arası transfer"}</span>
                  <strong>{money(item.amount)}</strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
