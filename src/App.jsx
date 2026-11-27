/* ============================================================
   App.jsx — İşletme Defteri
   Firebase Auth + Firestore entegrasyonu
   Mevcut veriler (job/payment/expense) backward-compatible korundu
============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  onAuthStateChanged,
  signOut,
  updateProfile,
  deleteUser,
  reauthenticateWithCredential,
  EmailAuthProvider,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  writeBatch,
  Timestamp,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";

import "./App.css";
import { auth, db } from "./firebase";
import {
  checkAndTriggerDueReminders,
  cancelDueNotification,
} from "./utils/notificationService";
import { getToday, getInitials } from "./utils/transactionHelpers";
import { getAppSettings } from "./utils/appSettings";
// Sayfalar
import HomePage from "./pages/HomePage";
import CustomersPage from "./pages/Customers";
import TransactionsPage from "./pages/TransactionsPage";
import NewTransactionPage from "./pages/NewTransactionPage";
import QuickPaymentPage from "./pages/QuickPaymentPage";
import ReportsPage from "./pages/ReportsPage";
import MenuPage from "./pages/MenuPage";
import DefterlerimPage from "./pages/DefterlerimPage";
import AccountsPage from "./pages/AccountsPage";
import PasswordResetPage from "./pages/PasswordResetPage";
import Profile from "./pages/Profile";
import Auth from "./components/Auth";
import BottomNav from "./components/BottomNav";
import Sidebar from "./components/Sidebar";
import PrivacyPolicyPage from "./pages/PrivacyPolicyPage";
import DeleteAccountPage from "./pages/DeleteAccountPage";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { useAppDialog } from "./components/AppDialog";

if (Capacitor.isNativePlatform() && "serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations.forEach((registration) => {
      registration.unregister();
    });
  });
}

function App() {
  const { showAlert, showConfirm } = useAppDialog();
  const urlParams = new URLSearchParams(window.location.search);

  const isPasswordResetPage =
    urlParams.get("mode") === "resetPassword" && urlParams.get("oobCode");
  // Google Play için herkese açık gizlilik politikası sayfası
  if (window.location.pathname === "/privacy") {
    return <PrivacyPolicyPage />;
  }
  if (window.location.pathname === "/delete-account") {
    return <DeleteAccountPage />;
  }
  /* ---- Auth State ---- */
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(true);

  /* ---- Sayfa yönetimi ---- */
  const [currentPage, setCurrentPage] = useState("home");
  const [pageParams, setPageParams] = useState({});
  const navigate = (page, params = {}) => {
    setCurrentPage(page);
    setPageParams(params);
  };
  const customerBackRef = useRef(null);
  const registerCustomerBackHandler = useCallback((handler) => {
    customerBackRef.current = handler;
  }, []);

  /* ---- Android Fiziksel Geri Tuşu ---- */
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let backButtonListener;

    const setupBackButton = async () => {
      backButtonListener = await CapacitorApp.addListener("backButton", () => {
        if (currentPage === "newTransaction") {
          navigate(pageParams.returnTo || "home");
          return;
        }

        if (
          currentPage === "profile" ||
          currentPage === "notebooks" ||
          currentPage === "accounts"
        ) {
          navigate("menu");
          return;
        }

        if (currentPage === "customers" && customerBackRef.current?.()) {
          return;
        }

        if (
          currentPage === "quickPayment" ||
          currentPage === "transactions" ||
          currentPage === "customers" ||
          currentPage === "reports" ||
          currentPage === "menu"
        ) {
          navigate("home");
          return;
        }

        if (currentPage === "home") {
          CapacitorApp.exitApp();
        }
      });
    };

    setupBackButton();

    return () => {
      backButtonListener?.remove();
    };
  }, [currentPage, pageParams]);

  /* ---- Belge Başlığı (PWA & Tarayıcı) ---- */
  useEffect(() => {
    document.title = "İşletme Defteri";
  }, []);

  /* ---- Tema (Açık / Koyu) ---- */
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem("app_theme") || "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.body.classList.toggle("dark-theme", theme === "dark");
    localStorage.setItem("app_theme", theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  };

  /* ---- Veri ---- */
  const [transactions, setTransactions] = useState([]);
  const [transactionsLoading, setTransactionsLoading] = useState(true);
  const [customerRecords, setCustomerRecords] = useState([]);
  const [customersLoading, setCustomersLoading] = useState(true);
  const [notebooks, setNotebooks] = useState([]);
  const [notebooksLoading, setNotebooksLoading] = useState(true);
  const [activeNotebookId, setActiveNotebookId] = useState("default");
  const notebookRoot = (uid, notebookId) =>
    notebookId === "default"
      ? ["users", uid]
      : ["users", uid, "notebooks", notebookId];
  const activeRoot = user ? notebookRoot(user.uid, activeNotebookId) : null;
  const notebookReady =
    !notebooksLoading &&
    (activeNotebookId === "default" ||
      notebooks.some((n) => n.id === activeNotebookId));
  const dataReady = notebookReady && !transactionsLoading && !customersLoading;

  useEffect(() => {
    if (!user?.uid) {
      setNotebooks([]);
      setNotebooksLoading(false);
      setActiveNotebookId("default");
      return;
    }
    const savedId =
      localStorage.getItem(`active_notebook_${user.uid}`) || "default";
    setActiveNotebookId(savedId);
    setNotebooksLoading(true);
    return onSnapshot(
      collection(db, "users", user.uid, "notebooks"),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setNotebooks(list);
        setNotebooksLoading(false);
        setActiveNotebookId((current) => {
          const next =
            current === "default" || list.some((n) => n.id === current)
              ? current
              : "default";
          if (next !== current)
            localStorage.setItem(`active_notebook_${user.uid}`, next);
          return next;
        });
      },
      (error) => {
        console.error("Defterler yüklenemedi:", error);
        setNotebooksLoading(false);
        setActiveNotebookId("default");
      },
    );
  }, [user?.uid]);

  const selectNotebook = (id) => {
    if (!user?.uid) return;
    if (id !== "default" && !notebooks.some((n) => n.id === id)) return;
    setTransactions([]);
    setCustomerRecords([]);
    setTransactionsLoading(true);
    setCustomersLoading(true);
    setActiveNotebookId(id);
    localStorage.setItem(`active_notebook_${user.uid}`, id);
    navigate("home");
  };

  const activeNotebookName =
    activeNotebookId === "default"
      ? profile?.businessName || "Ana Defter"
      : notebooks.find((n) => n.id === activeNotebookId)?.name || "Defter";

  /* ========== FIREBASE AUTH & PROFİL ========== */
  useEffect(() => {
    let unsubscribeProfile = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthLoading(false);

      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      if (!firebaseUser) {
        setProfile(null);
        setProfileLoading(false);
        return;
      }

      setProfileLoading(true);

      const profileRef = doc(db, "users", firebaseUser.uid);

      unsubscribeProfile = onSnapshot(
        profileRef,
        (snap) => {
          if (snap.exists()) {
            setProfile(snap.data());
            setProfileLoading(false);
          }
          // Belge henüz oluşmadıysa beklemeye devam ediyoruz.
          // Kayıt sırasında Auth.jsx setDoc ile belgeyi oluşturunca
          // onSnapshot tekrar tetiklenecek.
        },
        (error) => {
          console.error("Profil yükleme hatası:", error);
          setProfile(null);
          setProfileLoading(false);
        },
      );
    });

    return () => {
      unsubscribeAuth();

      if (unsubscribeProfile) {
        unsubscribeProfile();
      }
    };
  }, []);

  /* ========== TRANSACTIONS LISTENER ========== */
  useEffect(() => {
    setTransactions([]);
    if (!user || !notebookReady) {
      setTransactionsLoading(Boolean(user));
      return;
    }
    setTransactionsLoading(true);
    const q = query(
      collection(db, ...activeRoot, "transactions"),
      orderBy("createdAt", "desc"),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setTransactions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setTransactionsLoading(false);
      },
      () => {
        setTransactions([]);
        setTransactionsLoading(false);
      },
    );
    return unsub;
  }, [user?.uid, activeNotebookId, notebookReady]);
  /* ========== DUE REMINDER CHECK ========== */
  useEffect(() => {
    if (!dataReady || transactions.length === 0) return;
    // Bildirim anahtarları farklı defterlerdeki aynı işlem ID'siyle çakışmamalıdır.
    checkAndTriggerDueReminders(
      transactions.map((t) => ({
        ...t,
        id:
          activeNotebookId === "default" ? t.id : `${activeNotebookId}_${t.id}`,
      })),
    );
  }, [transactions, dataReady, activeNotebookId]);

  /* ========== CUSTOMERS LISTENER ========== */
  useEffect(() => {
    setCustomerRecords([]);
    if (!user || !notebookReady) {
      setCustomersLoading(Boolean(user));
      return;
    }
    setCustomersLoading(true);
    const q = query(
      collection(db, ...activeRoot, "customers"),
      orderBy("createdAt", "desc"),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCustomerRecords(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setCustomersLoading(false);
      },
      (error) => {
        console.error("Cari yükleme hatası:", error);
        setCustomerRecords([]);
        setCustomersLoading(false);
      },
    );
    return unsub;
  }, [user?.uid, activeNotebookId, notebookReady]);

  /* ========== CARİ LİSTESİ (dropdown için) ========== */
  const customers = useMemo(() => {
    const savedNames = customerRecords.map((c) => c.name).filter(Boolean);
    const oldNames = transactions
      .filter((t) => t.customer)
      .map((t) => t.customer);
    return [...new Set([...savedNames, ...oldNames])];
  }, [customerRecords, transactions]);

  /* ========== YENİ CARİ KAYDET ========== */
  const handleAddCustomer = async (data) => {
    if (!user || !dataReady) return false;

    const name = data.name?.trim();

    if (!name) {
      await showAlert("Ad Soyad / Firma Adı alanını doldurun.", {
        title: "Eksik Bilgi",
      });
      return false;
    }

    const exists = customers.some(
      (c) => c.toLocaleLowerCase("tr-TR") === name.toLocaleLowerCase("tr-TR"),
    );

    if (exists) {
      await showAlert("Bu cari zaten kayıtlı.", {
        title: "Cari Zaten Kayıtlı",
      });
      return false;
    }

    try {
      await addDoc(collection(db, ...activeRoot, "customers"), {
        name,
        phone: data.phone?.trim() || "",
        email: data.email?.trim() || "",
        note: data.note?.trim() || "",
        type: data.type || "customer",
        color: data.color || "#0f7bff",
        createdAt: serverTimestamp(),
      });

      return true;
    } catch {
      await showAlert("Cari kaydedilemedi.", {
        title: "Kayıt Başarısız",
      });

      return false;
    }
  };

  /* ========== İŞLEM SİL ========== */
  const deleteTransaction = async (id) => {
    if (!user || !dataReady) return;
    const targetNotebookId = activeNotebookId;
    const targetRoot = [...activeRoot];

    const confirmed = await showConfirm(
      "Bu işlemi silmek istediğinize emin misiniz?",
      {
        title: "İşlemi Sil",
        confirmText: "Sil",
        cancelText: "Vazgeç",
        danger: true,
      },
    );

    if (!confirmed) return;

    try {
      const transactionRef = doc(db, ...targetRoot, "transactions", id);
      await runTransaction(db, async (tx) => {
        const transactionSnap = await tx.get(transactionRef);
        if (!transactionSnap.exists()) throw new Error("İşlem zaten silinmiş.");
        const record = transactionSnap.data();
        const isCollection = record.type === "collection";
        const isPayout = record.type === "payout";
        if (record.accountId && (isCollection || isPayout)) {
          const accountRef = doc(
            db,
            ...targetRoot,
            "accounts",
            record.accountId,
          );
          const accountSnap = await tx.get(accountRef);
          if (!accountSnap.exists()) {
            throw new Error(
              "Bağlı kasa/banka hesabı bulunamadı. İşlem silinmedi.",
            );
          }
          const balance = Number(
            accountSnap.data().currentBalance ??
              accountSnap.data().openingBalance ??
              0,
          );
          const amount = Number(record.amount);
          if (
            !Number.isFinite(balance) ||
            !Number.isFinite(amount) ||
            amount <= 0
          ) {
            throw new Error(
              "Bakiye veya işlem tutarı geçersiz. İşlem silinmedi.",
            );
          }
          const delta = isCollection
            ? -Math.round(amount * 100)
            : Math.round(amount * 100);
          const nextCents = Math.round(balance * 100) + delta;
          if (nextCents < 0) {
            throw new Error(
              "Tahsilat silinirse hesap bakiyesi eksiye düşecek. Önce bakiyeyi kontrol edin.",
            );
          }
          tx.update(accountRef, { currentBalance: nextCents / 100 });
        }
        tx.delete(transactionRef);
      });
      try {
        await cancelDueNotification(
          targetNotebookId === "default" ? id : `${targetNotebookId}_${id}`,
        );
      } catch (notificationError) {
        console.warn(
          "Silinen işlem bildirimi kaldırılamadı:",
          notificationError,
        );
      }
    } catch (error) {
      console.error("İşlem silinemedi:", error);
      await showAlert(error.message || "İşlem silinemedi.", {
        title: "Silme Başarısız",
      });
    }
  };

  /* ========== PROFİL GÜNCELLE ========== */
  const handleProfileSave = async (newProfile) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, "users", user.uid), {
        fullName: newProfile.fullName,
        businessName: newProfile.businessName,
        phone: newProfile.phone,
      });
      await updateProfile(user, { displayName: newProfile.fullName });
      setProfile((prev) => ({ ...prev, ...newProfile }));
      navigate("menu");
    } catch {
      await showAlert("Profil kaydedilemedi.", {
        title: "Kayıt Başarısız",
      });
    }
  };

  /* ========== YEDEK İÇE AKTAR ========== */
  const handleImportBackup = async ({
    transactions: importedTxns,
    customers: importedCusts,
    expectedNotebookId,
    backupNotebookId = null,
    backupVersion = 1,
    accounts: importedAccounts = [],
    accountTransfers: importedTransfers = [],
    customerNotes = {},
  }) => {
    if (
      !expectedNotebookId ||
      expectedNotebookId !== activeNotebookId ||
      (backupNotebookId && backupNotebookId !== activeNotebookId)
    ) {
      return {
        success: false,
        error:
          "Yedek farklı bir deftere ait veya aktif defter değişti. İşlem iptal edildi.",
      };
    }
    if (!user || !dataReady)
      return { success: false, error: "Defter verileri henüz yüklenmedi." };
    const importRoot = [...activeRoot];
    if (backupVersion >= 2) {
      try {
        const categories = [
          "transactions",
          "customers",
          "accounts",
          "accountTransfers",
        ];
        const existing = await Promise.all(
          categories.map((name) =>
            getDocs(collection(db, ...importRoot, name)),
          ),
        );
        if (existing.some((snap) => !snap.empty)) {
          return {
            success: false,
            error:
              "Tam yedek yalnızca tamamen boş bir deftere geri yüklenebilir. Mevcut verileriniz korunuyor.",
          };
        }
        const lists = [
          importedTxns,
          importedCusts,
          importedAccounts,
          importedTransfers,
        ];
        if (lists.some((list) => !Array.isArray(list))) {
          return {
            success: false,
            error: "Yedek dosyasının veri yapısı geçersiz.",
          };
        }
        const toFirestore = (value) => {
          if (Array.isArray(value)) return value.map(toFirestore);
          if (value && typeof value === "object") {
            if (
              Number.isInteger(value.seconds) &&
              Number.isInteger(value.nanoseconds) &&
              Object.keys(value).every((key) =>
                ["seconds", "nanoseconds"].includes(key),
              )
            ) {
              return new Timestamp(value.seconds, value.nanoseconds);
            }
            return Object.fromEntries(
              Object.entries(value)
                .filter(([key]) => key !== "id")
                .map(([key, val]) => [key, toFirestore(val)]),
            );
          }
          return value;
        };
        const writes = [];
        categories.forEach((category, index) => {
          lists[index].forEach((record) => {
            if (
              !record ||
              typeof record !== "object" ||
              Array.isArray(record) ||
              typeof record.id !== "string" ||
              !record.id ||
              record.id.includes("/")
            ) {
              throw new Error(`Yedekte geçersiz ${category} kimliği var.`);
            }
            writes.push({
              ref: doc(db, ...importRoot, category, record.id),
              data: toFirestore(record),
            });
          });
        });
        for (const customer of importedCusts) {
          const notes = customerNotes?.[customer.id] || [];
          if (!Array.isArray(notes)) throw new Error("Cari notları geçersiz.");
          for (const note of notes) {
            if (
              typeof note?.id !== "string" ||
              !note.id ||
              note.id.includes("/")
            )
              throw new Error("Cari notu kimliği geçersiz.");
            writes.push({
              ref: doc(
                db,
                ...importRoot,
                "customers",
                customer.id,
                "notes",
                note.id,
              ),
              data: toFirestore(note),
            });
          }
        }
        // Firestore batch sınırı 500 yazma. Büyük yedeklerde parça parça yüklenir.
        for (let i = 0; i < writes.length; i += 400) {
          const batch = writeBatch(db);
          writes
            .slice(i, i + 400)
            .forEach(({ ref, data }) => batch.set(ref, data));
          await batch.commit();
        }
        return {
          success: true,
          tCount: importedTxns.length,
          cCount: importedCusts.length,
          aCount: importedAccounts.length,
          trCount: importedTransfers.length,
        };
      } catch (err) {
        console.error("Tam yedek geri yükleme hatası:", err);
        return {
          success: false,
          error: `${err.message} Büyük yedeklerde kısmi aktarım olmuş olabilir; yeniden denemeden önce defteri kontrol edin.`,
        };
      }
    }
    try {
      let tCount = 0;
      let cCount = 0;

      // Carileri içe aktar
      if (Array.isArray(importedCusts)) {
        for (const cust of importedCusts) {
          const name = cust.name?.trim();
          if (name) {
            await addDoc(collection(db, ...importRoot, "customers"), {
              name,
              phone: cust.phone || "",
              email: cust.email || "",
              note: cust.note || "",
              type: cust.type || "customer",
              color: cust.color || "#0f7bff",
              createdAt: serverTimestamp(),
            });
            cCount++;
          }
        }
      }

      // İşlemleri içe aktar
      if (Array.isArray(importedTxns)) {
        for (const txn of importedTxns) {
          await addDoc(collection(db, ...importRoot, "transactions"), {
            type: txn.type || "sale",
            customer: txn.customer || "",
            amount: Number(txn.amount) || 0,
            date: txn.date || getToday(),
            dueDate: txn.dueDate || "",
            paymentMethod: txn.paymentMethod || "nakit",
            note: txn.note || "",
            description: txn.description || "",
            items: txn.items || [],
            createdAt: serverTimestamp(),
          });
          tCount++;
        }
      }

      return { success: true, tCount, cCount };
    } catch (err) {
      console.error("Yedek içe aktarma hatası:", err);
      return { success: false, error: err.message };
    }
  };
  /* ========== HESAP SİL ========== */
  const handleDeleteAccount = async (password) => {
    if (!user || !user.email) return false;

    try {
      /*
       * ÖNCE kullanıcının kimliğini yeniden doğrula.
       * Şifre yanlışsa veya doğrulama başarısızsa
       * hiçbir Firestore verisine dokunulmaz.
       */
      const credential = EmailAuthProvider.credential(user.email, password);

      await reauthenticateWithCredential(user, credential);

      /*
       * Yeniden doğrulama başarılı.
       * Artık verileri güvenli şekilde silebiliriz.
       */

      // Alt koleksiyonlar ebeveyn belge silinince otomatik silinmez.
      // Bu nedenle bütün defterler, cariler ve cari notları temizlenir.
      const allNotebooksSnapshot = await getDocs(
        collection(db, "users", user.uid, "notebooks"),
      );
      const roots = [
        { id: "default", path: ["users", user.uid] },
        ...allNotebooksSnapshot.docs.map((n) => ({
          id: n.id,
          path: ["users", user.uid, "notebooks", n.id],
          ref: n.ref,
        })),
      ];
      for (const root of roots) {
        const transactionsSnapshot = await getDocs(
          collection(db, ...root.path, "transactions"),
        );
        for (const transactionDoc of transactionsSnapshot.docs) {
          await cancelDueNotification(
            root.id === "default"
              ? transactionDoc.id
              : `${root.id}_${transactionDoc.id}`,
          );
          await deleteDoc(transactionDoc.ref);
        }
        const customersSnapshot = await getDocs(
          collection(db, ...root.path, "customers"),
        );
        for (const customerDoc of customersSnapshot.docs) {
          const notesSnapshot = await getDocs(
            collection(db, ...root.path, "customers", customerDoc.id, "notes"),
          );
          for (const noteDoc of notesSnapshot.docs)
            await deleteDoc(noteDoc.ref);
          await deleteDoc(customerDoc.ref);
        }
        for (const collectionName of ["accounts", "accountTransfers"]) {
          const extraSnapshot = await getDocs(
            collection(db, ...root.path, collectionName),
          );
          for (const extraDoc of extraSnapshot.docs)
            await deleteDoc(extraDoc.ref);
        }
        if (root.ref) await deleteDoc(root.ref);
      }
      await deleteDoc(doc(db, "users", user.uid));

      await deleteUser(user);
      localStorage.removeItem(`active_notebook_${user.uid}`);

      setProfile(null);
      setCurrentPage("home");
      await showAlert("Hesabınız ve kayıtlı verileriniz başarıyla silindi.", {
        title: "Hesap Silindi",
      });

      return true;
    } catch (error) {
      console.error("Hesap silme hatası:", error);

      if (
        error.code === "auth/wrong-password" ||
        error.code === "auth/invalid-credential"
      ) {
        await showAlert("Girdiğiniz şifre yanlış.", {
          title: "Şifre Hatalı",
        });
      } else if (error.code === "auth/too-many-requests") {
        await showAlert(
          "Çok fazla başarısız deneme yapıldı. Lütfen daha sonra tekrar deneyin.",
          {
            title: "Çok Fazla Deneme",
          },
        );
      } else if (error.code === "auth/requires-recent-login") {
        await showAlert(
          "Güvenlik nedeniyle yeniden giriş yapılması gerekiyor. Lütfen çıkış yapıp tekrar giriş yaptıktan sonra yeniden deneyin.",
          {
            title: "Yeniden Giriş Gerekli",
          },
        );
      } else {
        await showAlert(
          "Hesap silinirken bir hata oluştu. Lütfen tekrar deneyin.",
          {
            title: "Bir Hata Oluştu",
          },
        );
      }

      return false;
    }
  };

  /* ========== LOGOUT ========== */
  const handleLogout = async () => {
    try {
      await signOut(auth);
      setProfile(null);
      setCurrentPage("home");
    } catch {
      /* ignore */
    }
  };

  /* ========== LOADING ========== */
  if (authLoading || profileLoading) {
    return (
      <div className="splash-screen">
        <div className="splash-logo">
          <img src="/logo.png" alt="İşletme Defteri" />
        </div>
        <h1 className="splash-title">İşletme Defteri</h1>
        <span className="splash-slogan">KOLAYCA TAKİP ET</span>
        <div className="splash-loader" />
      </div>
    );
  }

  if (!user) return <Auth />;

  if (!profile) {
    return (
      <div className="splash-screen">
        <span>İşletme Defteri</span>
        <strong>Profil yüklenemedi. Sayfayı yenileyin.</strong>
      </div>
    );
  }

  /* ========== RENDER ========== */
  const showNav = ![
    "newTransaction",
    "quickPayment",
    "profile",
    "notebooks",
    "accounts",
  ].includes(currentPage);
  if (isPasswordResetPage) {
    return <PasswordResetPage />;
  }

  return (
    <div className="app-layout">
      {/* ---- MASAÜSTÜ SOL SİDEBAR NAVİGASYONU ---- */}
      <Sidebar
        currentPage={currentPage}
        onNavigate={navigate}
        profile={profile}
        theme={theme}
        toggleTheme={toggleTheme}
      />

      <div className="app">
        {notebooksLoading && (
          <p style={{ padding: 16 }}>Defterler yükleniyor...</p>
        )}
        {!notebooksLoading && !dataReady && (
          <p style={{ padding: 16 }}>Defter kayıtları yükleniyor...</p>
        )}
        {dataReady && (
          <div
            style={{
              padding: "8px 16px",
              fontSize: 13,
              color: "var(--text-sub)",
            }}
          >
            📒 Aktif Defter: <strong>{activeNotebookName}</strong>
          </div>
        )}
        {dataReady && (
          <>
            {/* ---- ANA SAYFA ---- */}
            {currentPage === "home" && (
              <HomePage
                profile={profile}
                transactions={transactions}
                onNavigate={navigate}
                onOpenQuickPayment={(type) =>
                  navigate("quickPayment", { type })
                }
              />
            )}

            {/* ---- CARİLER ---- */}
            {currentPage === "customers" && (
              <CustomersPage
                user={user}
                notebookId={activeNotebookId}
                transactions={transactions}
                customerRecords={customerRecords}
                initialCustomerName={pageParams.customerName || ""}
                addCustomer={handleAddCustomer}
                deleteTransaction={deleteTransaction}
                onNavigate={navigate}
                registerBackHandler={registerCustomerBackHandler}
                onOpenNewTransaction={(params) =>
                  navigate("newTransaction", params)
                }
              />
            )}

            {/* ---- İŞLEMLER ---- */}
            {currentPage === "transactions" && (
              <TransactionsPage
                notebookId={activeNotebookId}
                transactions={transactions}
                deleteTransaction={deleteTransaction}
                onBack={() => navigate("home")}
              />
            )}

            {/* ---- YENİ İŞLEM ---- */}
            {currentPage === "newTransaction" && (
              <NewTransactionPage
                notebookId={activeNotebookId}
                user={user}
                customers={customers}
                onBack={() => navigate(pageParams.returnTo || "home")}
                initialType={pageParams.type || "sale"}
                initialCustomer={pageParams.customer || ""}
              />
            )}

            {/* ---- HIZLI TAHSİLAT / ÖDEME ---- */}
            {currentPage === "quickPayment" && (
              <QuickPaymentPage
                notebookId={activeNotebookId}
                user={user}
                customers={customers}
                initialType={pageParams.type || "collection"}
                onBack={() => navigate("home")}
              />
            )}

            {/* ---- RAPORLAR ---- */}
            {currentPage === "reports" && (
              <ReportsPage
                notebookId={activeNotebookId}
                transactions={transactions}
              />
            )}

            {/* ---- MENÜ ---- */}
            {currentPage === "menu" && (
              <MenuPage
                profile={profile}
                user={user}
                transactions={transactions}
                customerRecords={customerRecords}
                customers={customers}
                theme={theme}
                toggleTheme={toggleTheme}
                onImportBackup={handleImportBackup}
                notebookId={activeNotebookId}
                notebookName={activeNotebookName}
                onNavigate={navigate}
                onLogout={handleLogout}
              />
            )}

            {/* ---- DEFTERLERİM ---- */}
            {currentPage === "notebooks" && (
              <DefterlerimPage
                user={user}
                activeNotebookId={activeNotebookId}
                onSelectNotebook={selectNotebook}
                profile={profile}
                onBack={() => navigate("menu")}
              />
            )}

            {/* ---- KASALAR VE BANKALAR ---- */}
            {currentPage === "accounts" && (
              <AccountsPage
                user={user}
                notebookId={activeNotebookId}
                notebookName={activeNotebookName}
                onBack={() => navigate("menu")}
              />
            )}

            {/* ---- PROFİL ---- */}
            {currentPage === "profile" && (
              <Profile
                profile={profile}
                onSave={handleProfileSave}
                onBack={() => navigate("menu")}
                onLogout={handleLogout}
                onDeleteAccount={handleDeleteAccount}
              />
            )}

            {/* ---- MOBİL ALT NAVİGASYON (Sadece mobil/tablet) ---- */}
            {showNav && (
              <BottomNav currentPage={currentPage} onNavigate={navigate} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default App;
