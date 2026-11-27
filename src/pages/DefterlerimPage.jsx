import { useEffect, useState } from "react";
import {
  addDoc,
  collection,
  doc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../firebase";
import { useAppDialog } from "../components/AppDialog";

export default function DefterlerimPage({
  user,
  profile,
  onBack,
  activeNotebookId = "default",
  onSelectNotebook,
}) {
  const { showAlert, showConfirm } = useAppDialog();
  const [notebooks, setNotebooks] = useState([]);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState("");

  useEffect(() => {
    if (!user?.uid) {
      setNotebooks([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    return onSnapshot(
      collection(db, "users", user.uid, "notebooks"),
      (snapshot) => {
        setNotebooks(
          snapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
        );
        setLoading(false);
      },
      (error) => {
        console.error("Defterler yüklenemedi:", error);
        setLoading(false);
      },
    );
  }, [user?.uid]);

  const normalized = (value) => (value || "").trim().toLocaleLowerCase("tr-TR");
  const duplicateName = (value, exceptId = null) =>
    [
      { id: "default", name: profile?.businessName || "Ana Defter" },
      ...notebooks,
    ].some(
      (item) =>
        item.id !== exceptId && normalized(item.name) === normalized(value),
    );

  const createNotebook = async (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!user?.uid || !trimmed || saving || deletingId) return;
    if (duplicateName(trimmed)) {
      await showAlert("Bu isimde bir defter zaten var.", {
        title: "Aynı Defter Adı",
      });
      return;
    }
    setSaving(true);
    try {
      await addDoc(collection(db, "users", user.uid, "notebooks"), {
        name: trimmed,
        createdAt: serverTimestamp(),
      });
      setName("");
    } catch (error) {
      console.error("Defter oluşturulamadı:", error);
      await showAlert(
        "Defter kaydedilemedi. Firebase erişim izinlerini kontrol edin.",
        { title: "Kayıt Başarısız" },
      );
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (notebook) => {
    setEditingId(notebook.id);
    setEditingName(notebook.name);
    setOpenMenuId(null);
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    const trimmed = editingName.trim();
    if (!user?.uid || !editingId || saving || deletingId) return;
    if (!trimmed) {
      await showAlert("Defter adı boş bırakılamaz.", { title: "Eksik Bilgi" });
      return;
    }
    if (duplicateName(trimmed, editingId)) {
      await showAlert("Bu isimde bir defter zaten var.", {
        title: "Aynı Defter Adı",
      });
      return;
    }
    setSaving(true);
    try {
      if (editingId === "default") {
        // Ana Defter adı, kullanıcının profilindeki işletme adıdır.
        await updateDoc(doc(db, "users", user.uid), { businessName: trimmed });
      } else {
        await updateDoc(doc(db, "users", user.uid, "notebooks", editingId), {
          name: trimmed,
        });
      }
      setEditingId(null);
      setEditingName("");
    } catch (error) {
      console.error("Defter adı güncellenemedi:", error);
      await showAlert("Defter adı güncellenemedi.", {
        title: "Güncelleme Başarısız",
      });
    } finally {
      setSaving(false);
    }
  };

  const deleteNotebook = async (notebook) => {
    setOpenMenuId(null);
    if (!user?.uid || deletingId || saving || notebook.id === "default") return;
    if (activeNotebookId === notebook.id) {
      await showAlert("Önce Ana Defter'e veya başka bir deftere geçin.", {
        title: "Aktif Defter",
      });
      return;
    }
    const confirmed = await showConfirm(
      `“${notebook.name}” defterini ve içindeki tüm carileri, notları, işlemleri, kasa/banka hesaplarını ve transferleri kalıcı olarak silmek istiyor musunuz? Bu işlem geri alınamaz.`,
      {
        title: "Defteri Kalıcı Olarak Sil",
        confirmText: "Defteri Sil",
        cancelText: "Vazgeç",
        danger: true,
      },
    );
    if (!confirmed) return;
    setDeletingId(notebook.id);
    try {
      const root = ["users", user.uid, "notebooks", notebook.id];
      const [transactions, customers, accounts, transfers] = await Promise.all(
        ["transactions", "customers", "accounts", "accountTransfers"].map(
          (category) => getDocs(collection(db, ...root, category)),
        ),
      );
      const noteGroups = await Promise.all(
        customers.docs.map((customer) =>
          getDocs(collection(db, ...root, "customers", customer.id, "notes")),
        ),
      );
      const refs = [
        ...noteGroups.flatMap((group) => group.docs.map((item) => item.ref)),
        ...transactions.docs.map((item) => item.ref),
        ...customers.docs.map((item) => item.ref),
        ...accounts.docs.map((item) => item.ref),
        ...transfers.docs.map((item) => item.ref),
      ];
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
        await batch.commit();
      }
      const batch = writeBatch(db);
      batch.delete(doc(db, ...root));
      await batch.commit();
      await showAlert(`“${notebook.name}” defteri silindi.`, {
        title: "Defter Silindi",
      });
    } catch (error) {
      console.error("Defter silinemedi:", error);
      await showAlert(
        "Silme tamamlanamadı. Bazı kayıtlar silinmiş olabilir. Yeniden denemeden önce defteri kontrol edin.",
        { title: "Silme Başarısız" },
      );
    } finally {
      setDeletingId(null);
    }
  };

  const styles = {
    notebook: {
      position: "relative",
      display: "flex",
      alignItems: "flex-start",
      gap: 12,
      padding: "15px 12px",
      border: "1px solid var(--border-color, #e5e7eb)",
      borderRadius: 14,
      marginTop: 12,
      background: "var(--card-bg, transparent)",
    },
    menuButton: {
      width: 36,
      height: 36,
      border: "1px solid var(--border-color, #e5e7eb)",
      borderRadius: 10,
      background: "transparent",
      color: "var(--text-main, #1f2937)",
      fontSize: 23,
      lineHeight: 1,
      cursor: "pointer",
      flexShrink: 0,
    },
    menu: {
      position: "absolute",
      zIndex: 20,
      right: 10,
      top: 51,
      width: 155,
      padding: 5,
      background: "var(--bg-card, #fff)",
      color: "var(--text-main, #1f2937)",
      border: "1px solid var(--border-color, #e5e7eb)",
      borderRadius: 12,
      boxShadow: "0 10px 28px rgba(0,0,0,.16)",
    },
    menuItem: {
      display: "block",
      width: "100%",
      padding: "11px 12px",
      textAlign: "left",
      border: 0,
      background: "transparent",
      color: "inherit",
      borderRadius: 8,
      cursor: "pointer",
      fontWeight: 600,
    },
  };

  const renderNotebook = (notebook) => {
    const isActive = activeNotebookId === notebook.id;
    const isDefault = notebook.id === "default";
    return (
      <div key={notebook.id} style={styles.notebook}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span aria-hidden="true" style={{ fontSize: 21 }}>
              📒
            </span>
            <strong style={{ overflowWrap: "anywhere", fontSize: 15 }}>
              {notebook.name}
            </strong>
          </div>
          <div style={{ color: "var(--text-sub)", fontSize: 12, marginTop: 5 }}>
            {isActive
              ? "✓ Aktif defter"
              : isDefault
                ? "Ana defter"
                : "Bağımsız defter"}
          </div>
          {!isActive && (
            <button
              type="button"
              className="primary-teal-btn"
              style={{ marginTop: 12, width: "auto", padding: "10px 16px" }}
              onClick={() => onSelectNotebook?.(notebook.id)}
              disabled={Boolean(deletingId) || saving}
            >
              Bu Deftere Geç
            </button>
          )}
          {editingId === notebook.id && (
            <form
              onSubmit={saveEdit}
              style={{ marginTop: 12, display: "grid", gap: 8 }}
            >
              <label className="field-label" htmlFor={`edit-${notebook.id}`}>
                Defter Adı
              </label>
              <input
                id={`edit-${notebook.id}`}
                className="field-text-input"
                maxLength={70}
                required
                value={editingName}
                onChange={(event) => setEditingName(event.target.value)}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="submit"
                  className="primary-teal-btn"
                  style={{ width: "auto", padding: "10px 16px" }}
                  disabled={saving || !editingName.trim()}
                >
                  {saving ? "Kaydediliyor..." : "Kaydet"}
                </button>
                <button
                  type="button"
                  style={{
                    padding: "10px 14px",
                    borderRadius: 10,
                    border: "1px solid var(--border-color, #ddd)",
                    background: "transparent",
                    color: "var(--text-main, #1f2937)",
                  }}
                  onClick={() => {
                    setEditingId(null);
                    setEditingName("");
                  }}
                  disabled={saving}
                >
                  Vazgeç
                </button>
              </div>
            </form>
          )}
        </div>
        <div
          style={{ position: "relative" }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            aria-label={`${notebook.name} seçenekleri`}
            aria-expanded={openMenuId === notebook.id}
            style={styles.menuButton}
            onClick={() =>
              setOpenMenuId((id) => (id === notebook.id ? null : notebook.id))
            }
            disabled={Boolean(deletingId) || saving}
          >
            ⋮
          </button>
          {openMenuId === notebook.id && (
            <div style={styles.menu}>
              <button
                type="button"
                style={styles.menuItem}
                onClick={() => startEdit(notebook)}
              >
                ✏️ Düzenle
              </button>
              {!isDefault && (
                <button
                  type="button"
                  style={{ ...styles.menuItem, color: "#dc2626" }}
                  onClick={() => deleteNotebook(notebook)}
                >
                  🗑️ Sil
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="page sub-page menu-sub-page"
      onClick={() => {
        if (openMenuId) setOpenMenuId(null);
      }}
    >
      <div className="custom-sub-header">
        <button
          type="button"
          className="sub-header-back-btn"
          onClick={onBack}
          aria-label="Menüye dön"
        >
          ←
        </button>
        <h1 className="sub-header-title">Defterlerim</h1>
      </div>
      <div
        className="screen-form-container"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="settings-section-card">
          <h2 className="settings-section-title">Defterlerim</h2>
          {renderNotebook({
            id: "default",
            name: profile?.businessName || "Ana Defter",
          })}
          {loading ? (
            <p style={{ marginTop: 12 }}>Yükleniyor...</p>
          ) : (
            notebooks.map(renderNotebook)
          )}
        </div>
        <div className="settings-section-card" style={{ marginTop: 16 }}>
          <h2 className="settings-section-title">Yeni Defter Oluştur</h2>
          <form onSubmit={createNotebook} className="standard-app-form">
            <div className="field-group">
              <label className="field-label" htmlFor="notebook-name">
                Defter Adı
              </label>
              <input
                id="notebook-name"
                className="field-text-input"
                value={name}
                maxLength={70}
                onChange={(event) => setName(event.target.value)}
                placeholder="Örn. Kafe, Market, Kişisel Defter"
                required
              />
            </div>
            <button
              className="primary-teal-btn"
              type="submit"
              disabled={saving || Boolean(deletingId) || !name.trim()}
            >
              {saving ? "Kaydediliyor..." : "Defter Oluştur"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
