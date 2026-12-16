// --- CONFIGURATION SUPABASE ---
const SUPABASE_URL = "https://ufnyqemgcfpxbkitbnxq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_BWB4tkR__rvsP4CIKMqkGw_a5r15LuC";

const EVM_DEPOSIT_ADDRESS = "0x2b8cfe743e2e2c05aedbaaf1fae75d2f839ce057";
const DEPOSIT_NETWORK_ADDRESSES = {
  BEP20: EVM_DEPOSIT_ADDRESS,
  ERC20: EVM_DEPOSIT_ADDRESS
};

// Délai minimum (30 min) pour bloquer une resoumission sur le même montant / intervalle
const DUPLICATE_DEPOSIT_WINDOW_MS = 30 * 60 * 1000;

let supabaseClient = null;
if (typeof supabase !== 'undefined') {
  supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

// --- DÉTECTION AUTOMATIQUE DU CODE D'INVITATION DEPUIS L'URL ---
window.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  const inviteParam = urlParams.get('invite');

  if (inviteParam) {
    const inviteInput = document.getElementById('regInviteCode');
    if (inviteInput) {
      inviteInput.value = inviteParam.trim().toUpperCase();
    }
  }
  switchAuthTab('register');
  updateDepositNetwork();
});

// --- ÉTAT DU COMPTE ---
let currentUser = null;
let investedBalance = 0;
let dailyGains = 0;
let lockedWithdrawAddress = "";
let hasTradedToday = false;
let lastTradeDate = "";
let historyRecords = [];
let hasCopiedAddress = false;
let usedDepositAmounts = [];
let teamMembers = [];
let isSubmittingDeposit = false;

const assetsSchedule = {
  1: "BTC/USDT",
  2: "ETH/USDT",
  3: "BNB/USDT",
  4: "SOL/USDT",
  5: "XRP/USDT"
};

function getTodayDateString() {
  return new Date().toISOString().split('T')[0];
}

function parseNumericAmount(val) {
  const num = parseFloat(String(val ?? "0").replace(/[^0-9.-]/g, ''));
  return isNaN(num) ? 0 : Math.abs(num);
}

function isDepositRecord(rec) {
  const t = String(rec?.type || "").toLowerCase();
  return t.includes("dépôt") || t.includes("depot") || t.includes("recharge");
}

function isWithdrawalRecord(rec) {
  const t = String(rec?.type || "").toLowerCase();
  return t.includes("retrait");
}

function isPendingStatus(status) {
  const s = String(status || "").toLowerCase();
  return s.includes("attente") || s.includes("traitement") || s.includes("pending");
}

function isApprovedStatus(status) {
  const s = String(status || "").toLowerCase();
  return s.includes("approuv") || s.includes("exécut") || s.includes("execut") || s.includes("approved");
}

// --- INSCRIPTION SÉCURISÉE AVEC SUPABASE ---
async function handleRegister(e) {
  e.preventDefault();
  const email = document.getElementById('regEmail').value.trim().toLowerCase();
  const pass = document.getElementById('regPassword').value;
  const confirmPass = document.getElementById('regConfirmPassword').value;
  let inviteCodeInput = document.getElementById('regInviteCode').value.trim();

  if (inviteCodeInput.includes('invite=')) {
    inviteCodeInput = inviteCodeInput.split('invite=')[1].split('&')[0];
  }
  inviteCodeInput = inviteCodeInput.toUpperCase();

  if (!email || !pass) {
    alert("Veuillez remplir tous les champs !");
    return;
  }

  if (pass !== confirmPass) {
    alert("Les mots de passe ne correspondent pas !");
    return;
  }

  const existingUser = localStorage.getItem('ciama_user_' + email);
  if (existingUser) {
    alert("Un compte existe déjà avec cette adresse email ! Veuillez vous connecter.");
    return;
  }

  const MASTER_FOUNDER_CODE = "CIAMA001";
  let sponsorFound = false;

  if (inviteCodeInput === MASTER_FOUNDER_CODE || inviteCodeInput === "") {
    sponsorFound = true;
    if (inviteCodeInput === MASTER_FOUNDER_CODE) inviteCodeInput = "CIAMA001";
    else inviteCodeInput = null;
  } else {
    if (supabaseClient) {
      try {
        const { data } = await supabaseClient
          .from('users')
          .select('invite_code')
          .eq('invite_code', inviteCodeInput);

        if (data && data.length > 0) {
          sponsorFound = true;
        }
      } catch (err) {
        console.log("Erreur de recherche Supabase :", err);
      }
    }

    if (!sponsorFound) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('ciama_user_')) {
          try {
            const uData = JSON.parse(localStorage.getItem(key));
            if (uData && uData.inviteCode === inviteCodeInput) {
              sponsorFound = true;
              break;
            }
          } catch (err) {}
        }
      }
    }
  }

  if (!sponsorFound) {
    alert("Code d'invitation invalide ou inconnu ! Veuillez utiliser le code de votre parrain.");
    return;
  }

  const inviteCode = "CIAMA" + Math.floor(1000 + Math.random() * 9000);
  const userData = {
    email,
    password: pass,
    investedBalance: 0,
    dailyGains: 0,
    lockedWithdrawAddress: "",
    hasTradedToday: false,
    lastTradeDate: "",
    historyRecords: [],
    usedDepositAmounts: [],
    inviteCode,
    referredBy: inviteCodeInput,
    teamMembers: []
  };

  localStorage.setItem('ciama_user_' + email, JSON.stringify(userData));

  if (inviteCodeInput) {
    processMultiLevelReferral(inviteCodeInput, email);
  }

  if (supabaseClient) {
    try {
      await supabaseClient.from('users').upsert([
        {
          email: email,
          password: pass,
          balance: 0,
          daily_gains: 0,
          invite_code: inviteCode,
          referred_by: inviteCodeInput,
          history_records: []
        }
      ], { onConflict: 'email' });
    } catch (err) {
      console.log("Sauvegarde Supabase :", err);
    }
  }

  currentUser = userData;
  loadUserDataFromMemory(userData);
  await initDashboard();
  alert("Inscription réussie avec succès ! Bienvenue sur CIAMA TRADING.");
}

function processMultiLevelReferral(sponsorCode, referralEmail) {
  const todayDate = new Date().toLocaleDateString('fr-FR');
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith('ciama_user_')) {
      try {
        const uData = JSON.parse(localStorage.getItem(key));
        if (uData.inviteCode === sponsorCode) {
          if (!uData.teamMembers) uData.teamMembers = [];
          if (!uData.teamMembers.some(m => m.email === referralEmail)) {
            uData.teamMembers.push({ email: referralEmail, level: "Niveau 1", date: todayDate });
            localStorage.setItem(key, JSON.stringify(uData));
          }
          break;
        }
      } catch (err) {}
    }
  }
}

// --- CONNEXION SÉCURISÉE ET CHARGEMENT PRIORITAIRE CLOUD ---
async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const pass = document.getElementById('loginPassword').value;

  if (!email || !pass) {
    alert("Veuillez renseigner votre email et mot de passe !");
    return;
  }

  if (supabaseClient) {
    try {
      const { data } = await supabaseClient
        .from('users')
        .select('*')
        .eq('email', email)
        .maybeSingle();

      if (data) {
        if (data.password && data.password !== pass) {
          alert("Mot de passe incorrect !");
          return;
        }

        let historyArr = data.history_records || [];
        if (typeof historyArr === 'string') {
          try { historyArr = JSON.parse(historyArr); } catch (e) { historyArr = []; }
        }

        currentUser = {
          email: data.email || email,
          password: data.password || pass,
          investedBalance: Number(data.balance) || 0,
          dailyGains: Number(data.daily_gains) || 0,
          lockedWithdrawAddress: data.withdraw_address || "",
          hasTradedToday: false,
          lastTradeDate: "",
          historyRecords: Array.isArray(historyArr) ? historyArr : [],
          usedDepositAmounts: [],
          inviteCode: data.invite_code || "CIAMA100",
          referredBy: data.referred_by || null,
          teamMembers: []
        };

        loadUserDataFromMemory(currentUser);
        localStorage.setItem('ciama_user_' + email, JSON.stringify(currentUser));
        await initDashboard();
        return;
      }
    } catch (err) {
      console.log("Erreur cloud connexion", err);
    }
  }

  const savedData = localStorage.getItem('ciama_user_' + email);
  if (savedData) {
    const data = JSON.parse(savedData);
    if (data.password && data.password !== pass) {
      alert("Mot de passe incorrect ! Veuillez réessayer.");
      return;
    }
    currentUser = data;
    loadUserDataFromMemory(data);
    await initDashboard();
    return;
  }

  alert("Aucun compte trouvé avec cet email ! Veuillez d'abord vous inscrire.");
}

// --- CALCUL INSTANTANÉ DU CUMUL DES RETRAITS PAR UTILISATEUR ---
function updateTotalWithdrawalsDisplay() {
  let totalWithdrawn = 0;

  if (Array.isArray(historyRecords)) {
    historyRecords.forEach((item) => {
      if (isWithdrawalRecord(item)) {
        const numericValue = parseNumericAmount(item.amount);
        if (numericValue > 0) {
          totalWithdrawn += numericValue;
        }
      }
    });
  }

  const el = document.getElementById("totalWithdrawalsDisplay");
  if (el) {
    el.textContent = `$${totalWithdrawn.toFixed(2)}`;
  }
}

function loadUserDataFromMemory(data) {
  investedBalance = Number(data.investedBalance) || 0;
  dailyGains = Number(data.dailyGains) || 0;
  lockedWithdrawAddress = data.lockedWithdrawAddress || "";
  lastTradeDate = data.lastTradeDate || "";

  const todayStr = getTodayDateString();
  if (lastTradeDate !== todayStr) {
    hasTradedToday = false;
  } else {
    hasTradedToday = Boolean(data.hasTradedToday);
  }

  historyRecords = Array.isArray(data.historyRecords) ? data.historyRecords : [];
  usedDepositAmounts = Array.isArray(data.usedDepositAmounts) ? data.usedDepositAmounts : [];
  teamMembers = Array.isArray(data.teamMembers) ? data.teamMembers : [];
  updateTotalWithdrawalsDisplay();
}

// --- SAUVEGARDE SYNC DANS SUPABASE ---
async function saveUserData() {
  if (!currentUser || !currentUser.email) return;
  const data = {
    email: currentUser.email,
    password: currentUser.password,
    investedBalance,
    dailyGains,
    lockedWithdrawAddress,
    hasTradedToday,
    lastTradeDate,
    historyRecords,
    usedDepositAmounts,
    inviteCode: currentUser.inviteCode,
    referredBy: currentUser.referredBy || null,
    teamMembers
  };

  localStorage.setItem('ciama_user_' + currentUser.email, JSON.stringify(data));

  if (supabaseClient) {
    try {
      await supabaseClient.from('users').upsert({
        email: currentUser.email,
        password: currentUser.password,
        balance: investedBalance,
        daily_gains: dailyGains,
        withdraw_address: lockedWithdrawAddress,
        invite_code: currentUser.inviteCode,
        referred_by: currentUser.referredBy,
        history_records: historyRecords
      }, { onConflict: 'email' });
    } catch (err) {
      console.log("Erreur sauvegarde cloud :", err);
    }
  }
}

function switchAuthTab(tab) {
  const regForm = document.getElementById('registerForm');
  const loginForm = document.getElementById('loginForm');
  const regBtn = document.getElementById('tabRegisterBtn');
  const loginBtn = document.getElementById('tabLoginBtn');

  if (tab === 'register') {
    regForm.classList.remove('hidden');
    loginForm.classList.add('hidden');
    regBtn.className = "active-tab";
    loginBtn.className = "";
  } else {
    regForm.classList.add('hidden');
    loginForm.classList.remove('hidden');
    loginBtn.className = "active-tab";
    regBtn.className = "";
  }
}

function logout() {
  currentUser = null;
  document.getElementById('authSection').classList.remove('hidden');
  document.getElementById('appDashboard').classList.add('hidden');
}

async function initDashboard() {
  document.getElementById('authSection').classList.add('hidden');
  document.getElementById('appDashboard').classList.remove('hidden');

  const displayEmail = (currentUser && currentUser.email) ? currentUser.email : "Utilisateur";
  document.getElementById('userEmailDisplay').innerText = displayEmail;
  document.getElementById('profileEmail').innerText = displayEmail;

  if (currentUser && currentUser.email && supabaseClient) {
    try {
      const { data } = await supabaseClient
        .from('users')
        .select('*')
        .eq('email', currentUser.email)
        .maybeSingle();

      if (data) {
        investedBalance = Number(data.balance) || 0;
        dailyGains = Number(data.daily_gains) || 0;
        if (data.withdraw_address) lockedWithdrawAddress = data.withdraw_address;
        if (data.history_records) {
          let recs = data.history_records;
          if (typeof recs === 'string') {
            try { recs = JSON.parse(recs); } catch (e) {}
          }
          if (Array.isArray(recs)) historyRecords = recs;
        }
      }
    } catch (err) {
      console.log("Erreur de rafraîchissement Supabase :", err);
    }
  }

  updateTotalWithdrawalsDisplay();
  await checkAndApprovePendingDeposits();

  if (document.getElementById('inviteCodeOnlyDisplay')) {
    document.getElementById('inviteCodeOnlyDisplay').value = currentUser.inviteCode || "";
  }

  if (document.getElementById('inviteCodeDisplay')) {
    const fullInviteLink = `${window.location.origin}${window.location.pathname}?invite=${currentUser.inviteCode || ""}`;
    document.getElementById('inviteCodeDisplay').value = fullInviteLink;
  }

  const withdrawInput = document.getElementById('withdrawAddress');
  if (withdrawInput) {
    if (lockedWithdrawAddress) {
      withdrawInput.value = lockedWithdrawAddress;
      withdrawInput.disabled = true;
      withdrawInput.style.opacity = "0.6";
    } else {
      withdrawInput.value = "";
      withdrawInput.disabled = false;
      withdrawInput.style.opacity = "1";
    }
  }

  await updateBalances();
  setupScheduleHighlight();
  await renderHistory();
  renderTeam();
  refreshDepositLockState();
  switchNavTab('maison');
}

// --- VÉRIFICATION & APPROBATION AUTOMATIQUE DES DÉPÔTS EN ATTENTE ---
function getDepositDayKey(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDepositDateTime(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleString("fr-FR");
  }
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function hasDepositToday(records, nowMs = Date.now()) {
  if (!Array.isArray(records) || records.length === 0) return false;
  const todayKey = getDepositDayKey(nowMs);

  return records.some((item) => {
    if (!item || typeof isDepositRecord !== "function" || !isDepositRecord(item)) {
      return false;
    }
    const statusText = String(item.status || "").toLowerCase();
    if (statusText.includes("rejet") || statusText.includes("annul")) {
      return false;
    }
    const rawDate = item.createdAt || item.date || item.id;
    const numDate = Number(rawDate);
    const sourceDate =
      typeof rawDate === "number" || (!Number.isNaN(numDate) && String(rawDate).length >= 10)
        ? Number(rawDate)
        : rawDate;
    return getDepositDayKey(sourceDate) === todayKey;
  });
}

async function checkAndApprovePendingDeposits() {
  if (!Array.isArray(historyRecords) || historyRecords.length === 0) return;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const nowLabel = formatDepositDateTime(now);
  let updated = false;

  for (const rec of historyRecords) {
    if (!rec) continue;

    // Enregistre la date et l'heure du dépôt si absentes
    const rawCreated = rec.createdAt || rec.date || rec.id || now;
    const numCreated = Number(rawCreated);
    const createdSource =
      typeof rawCreated === "number" || (!Number.isNaN(numCreated) && String(rawCreated).length >= 10)
        ? Number(rawCreated)
        : rawCreated;

    if (!rec.createdAt) {
      rec.createdAt = new Date(createdSource).toISOString();
    }
    if (!rec.depositDate) {
      rec.depositDate = getDepositDayKey(createdSource);
    }
    if (!rec.depositDateTime) {
      rec.depositDateTime = formatDepositDateTime(createdSource);
    }

    const isPendingDeposit = isDepositRecord(rec) && isPendingStatus(rec.status);
    const isReadyAfter1Min = !rec.id || (now - Number(rec.id) >= 60000);

    if (isPendingDeposit && isReadyAfter1Min && !rec.credited) {
      const amount = parseNumericAmount(rec.amount);
      rec.status = "Approuvé";
      rec.statusClass = "text-green";
      rec.credited = true;
      rec.approvedAt = nowIso;
      rec.approvedDateTime = nowLabel;
      updated = true;

      if (amount > 0) {
        investedBalance = Number((investedBalance + amount).toFixed(2));
      }

      const depositRef = rec.depositId || String(rec.id || Date.now());
      const sponsorCode = currentUser ? currentUser.referredBy : null;
      if (sponsorCode && currentUser && amount > 0 && typeof distributeReferralCommissions === "function") {
        await distributeReferralCommissions(amount, currentUser.email, sponsorCode, depositRef);
      }
    } else if (isApprovedStatus(rec.status) && !rec.credited && !isWithdrawalRecord(rec)) {
      const amount = parseNumericAmount(rec.amount);
      if (amount > 0) {
        if (String(rec.type || "").toLowerCase().includes("bonus parrainage")) {
          dailyGains = Number((dailyGains + amount).toFixed(2));
        } else if (isDepositRecord(rec)) {
          investedBalance = Number((investedBalance + amount).toFixed(2));
        }
      }
      rec.status = "Approuvé";
      rec.statusClass = "text-green";
      rec.credited = true;
      if (!rec.approvedAt) {
        rec.approvedAt = nowIso;
        rec.approvedDateTime = nowLabel;
      }
      updated = true;
    }
  }

  if (updated) {
    await saveUserData();
    await updateBalances();
  }
  }
      

async function updateBalances() {
  const totalAssets = Number((investedBalance + dailyGains).toFixed(2));
  if (document.getElementById('totalAssetsBalance')) {
    document.getElementById('totalAssetsBalance').innerText = `$${totalAssets.toFixed(2)}`;
  }
  if (document.getElementById('investedBalance')) {
    document.getElementById('investedBalance').innerText = `$${investedBalance.toFixed(2)}`;
  }
  if (document.getElementById('dailyGainsBalance')) {
    document.getElementById('dailyGainsBalance').innerText = `+$${dailyGains.toFixed(2)}`;
  }
  updateTotalWithdrawalsDisplay();
  await saveUserData();
}

async function renderTeam() {
  const tbody = document.getElementById('teamMembersTable');
  const totalCountEl = document.getElementById('totalTeamMembers');
  const l1CountEl = document.getElementById('teamL1Count');
  const l2l3CountEl = document.getElementById('teamL2L3Count');

  if (!tbody) return;

  if (!currentUser || !currentUser.inviteCode) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: #64748b;">Veuillez vous connecter</td></tr>`;
    return;
  }

  let teamList = [];

  if (supabaseClient) {
    try {
      const { data } = await supabaseClient
        .from('users')
        .select('email, created_at, referred_by')
        .eq('referred_by', currentUser.inviteCode);

      if (data && data.length > 0) {
        teamList = data.map(user => {
          let dateStr = "Récemment";
          if (user.created_at) {
            const d = new Date(user.created_at);
            dateStr = d.toLocaleDateString('fr-FR');
          }
          return { email: user.email, level: "Niveau 1", date: dateStr };
        });
      }
    } catch (err) {
      console.log("Erreur filleuls Cloud :", err);
    }
  }

  if (teamList.length === 0 && currentUser.teamMembers) {
    teamList = currentUser.teamMembers;
  }

  tbody.innerHTML = "";

  const l1List = teamList.filter(m => m.level === "Niveau 1");
  const l2l3List = teamList.filter(m => m.level === "Niveau 2" || m.level === "Niveau 3");

  if (totalCountEl) totalCountEl.innerText = teamList.length;
  if (l1CountEl) l1CountEl.innerText = l1List.length;
  if (l2l3CountEl) l2l3CountEl.innerText = l2l3List.length;

  if (teamList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: #64748b;">Aucun filleul pour le moment</td></tr>`;
    return;
  }

  teamList.forEach(m => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><b>${m.email}</b></td>
      <td><span class="${m.level === 'Niveau 1' ? 'text-green' : 'text-gold'}" style="font-weight:bold;">${m.level}</span></td>
      <td style="font-size: 11px; color: #cbd5e1;">${m.date}</td>
    `;
    tbody.appendChild(tr);
  });
}

function switchNavTab(tabName) {
  closeAllModals();

  document.querySelectorAll('.app-view').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.nav-bar-item').forEach(el => el.classList.remove('active'));

  if (tabName === 'maison') {
    document.getElementById('viewMaison').classList.remove('hidden');
    document.getElementById('navMaison').classList.add('active');
    renderHistory();
  } else if (tabName === 'vip') {
    document.getElementById('viewVip').classList.remove('hidden');
    document.getElementById('navVip').classList.add('active');
  } else if (tabName === 'mining') {
    document.getElementById('viewMining').classList.remove('hidden');
    document.getElementById('navMining').classList.add('active');
  } else if (tabName === 'team') {
    document.getElementById('viewTeam').classList.remove('hidden');
    document.getElementById('navTeam').classList.add('active');
    renderTeam();
  } else if (tabName === 'profile') {
    document.getElementById('viewProfile').classList.remove('hidden');
    document.getElementById('navProfile').classList.add('active');
  }
}

function openModal(modalId) {
  closeAllModals();
  const targetModal = document.getElementById(modalId);
  if (targetModal) {
    targetModal.classList.remove('hidden');
    if (modalId === 'activityModal') {
      renderHistory();
    } else if (modalId === 'depositModal') {
      updateDepositNetwork();
      refreshDepositLockState();
    }
  }
}

function closeModal(modalId) {
  const targetModal = document.getElementById(modalId);
  if (targetModal) {
    targetModal.classList.add('hidden');
  }
}

function closeAllModals() {
  const modals = ['depositModal', 'withdrawModal', 'activityModal'];
  modals.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
}

function updateDepositNetwork() {
  const networkEl = document.getElementById('depositNetwork');
  const addrInput = document.getElementById('depositAddr');
  const labelEl = document.getElementById('depositAddrLabel');
  const network = networkEl ? networkEl.value : 'BEP20';
  const addr = DEPOSIT_NETWORK_ADDRESSES[network] || EVM_DEPOSIT_ADDRESS;

  if (addrInput) addrInput.value = addr;
  if (labelEl) {
    labelEl.innerHTML = `Adresse USDT (${network}) - <b>Étape 1 : Copier l'adresse</b>`;
  }
}

function markAddressCopied() {
  const depositAddr = document.getElementById('depositAddr');
  const networkEl = document.getElementById('depositNetwork');
  const network = networkEl ? networkEl.value : 'BEP20';

  if (depositAddr && depositAddr.value) {
    navigator.clipboard.writeText(depositAddr.value).catch(() => {});
  }
  hasCopiedAddress = true;
  alert(`Adresse ${network} copiée ! Vous pouvez maintenant saisir le montant.`);
}

function hasPendingDepositInHistory() {
  return Array.isArray(historyRecords) && historyRecords.some(rec => isDepositRecord(rec) && isPendingStatus(rec.status));
}

function refreshDepositLockState() {
  const fileInput = document.getElementById('depositProof');
  const amountInput = document.getElementById('depositAmount');
  const submitBtn = document.getElementById('submitDepositBtn');
  const warningBox = document.getElementById('depositPendingWarning');

  const lockedByPending = hasPendingDepositInHistory();
  const shouldLock = lockedByPending || isSubmittingDeposit;

  if (warningBox) {
    if (shouldLock) {
      warningBox.classList.remove('hidden');
    } else {
      warningBox.classList.add('hidden');
    }
  }

  if (fileInput) fileInput.disabled = shouldLock;
  if (amountInput) amountInput.disabled = shouldLock;
  if (submitBtn) {
    submitBtn.disabled = shouldLock;
    submitBtn.textContent = shouldLock
      ? "Votre recharge est en cours de traitement..."
      : "Valider le dépôt USDT (1 min)";
    submitBtn.style.opacity = shouldLock ? "0.65" : "1";
    submitBtn.style.cursor = shouldLock ? "not-allowed" : "pointer";
  }
}

// --- VÉRIFICATION ANTI-DOUBLON BONUS PARRAINAGE (MÊME RECHARGE / MÊME JOUR) ---
function hasDuplicateReferralBonus(historyArr, userEmail, levelTag, depositRef, dateStr) {
  if (!Array.isArray(historyArr)) return false;
  const emailLower = String(userEmail || "").trim().toLowerCase();
  const levelLower = String(levelTag || "").trim().toLowerCase();

  return historyArr.some((item) => {
    if (!item) return false;
    if (depositRef && item.depositRef && String(item.depositRef) === String(depositRef)) {
      const t = String(item.type || "").toLowerCase();
      if (t.includes("bonus parrainage") && t.includes(emailLower) && (!levelLower || t.includes(levelLower))) {
        return true;
      }
    }

    const t = String(item.type || "").toLowerCase();
    const itemDate = item.date || (item.id ? new Date(Number(item.id)).toISOString().split('T')[0] : "");
    return (
      t.includes("bonus parrainage") &&
      t.includes(emailLower) &&
      (!levelLower || t.includes(levelLower)) &&
      itemDate === dateStr
    );
  });
}

// --- DISTRIBUTION MULTI-NIVEAUX DES COMMISSIONS (5%, 2%, 1%) SANS DOUBLON ---
async function distributeReferralCommissions(depositAmount, userEmail, sponsorCode, depositRef = "") {
  if (!sponsorCode || !supabaseClient || !depositAmount || depositAmount <= 0) return;

  const todayStr = getTodayDateString();
  const effectiveRef = depositRef || `${userEmail}_${todayStr}_${Math.round(depositAmount * 100)}`;

  try {
    const { data: level1Sponsor } = await supabaseClient
      .from('users')
      .select('email, daily_gains, history_records, referred_by')
      .eq('invite_code', sponsorCode)
      .maybeSingle();

    if (level1Sponsor) {
      let historyL1 = level1Sponsor.history_records || [];
      if (typeof historyL1 === 'string') {
        try { historyL1 = JSON.parse(historyL1); } catch (e) { historyL1 = []; }
      }
      if (!Array.isArray(historyL1)) historyL1 = [];

      if (!hasDuplicateReferralBonus(historyL1, userEmail, "5%", effectiveRef, todayStr)) {
        const commissionL1 = Number((depositAmount * 0.05).toFixed(2));
        const currentGainsL1 = Number(level1Sponsor.daily_gains) || 0;

        historyL1.unshift({
          id: Date.now(),
          date: todayStr,
          depositRef: effectiveRef,
          type: `Bonus Parrainage 5% (${userEmail})`,
          amount: `+$${commissionL1.toFixed(2)}`,
          status: "Approuvé",
          statusClass: "text-green",
          credited: true
        });

        await supabaseClient
          .from('users')
          .update({
            daily_gains: Number((currentGainsL1 + commissionL1).toFixed(2)),
            history_records: historyL1
          })
          .eq('invite_code', sponsorCode);
      }

      if (level1Sponsor.referred_by) {
        const { data: level2Sponsor } = await supabaseClient
          .from('users')
          .select('email, daily_gains, history_records, referred_by')
          .eq('invite_code', level1Sponsor.referred_by)
          .maybeSingle();

        if (level2Sponsor) {
          let historyL2 = level2Sponsor.history_records || [];
          if (typeof historyL2 === 'string') {
            try { historyL2 = JSON.parse(historyL2); } catch (e) { historyL2 = []; }
          }
          if (!Array.isArray(historyL2)) historyL2 = [];

          if (!hasDuplicateReferralBonus(historyL2, userEmail, "2%", effectiveRef, todayStr)) {
            const commissionL2 = Number((depositAmount * 0.02).toFixed(2));
            const currentGainsL2 = Number(level2Sponsor.daily_gains) || 0;

            historyL2.unshift({
              id: Date.now() + 1,
              date: todayStr,
              depositRef: effectiveRef,
              type: `Bonus Parrainage 2% (${userEmail})`,
              amount: `+$${commissionL2.toFixed(2)}`,
              status: "Approuvé",
              statusClass: "text-green",
              credited: true
            });

            await supabaseClient
              .from('users')
              .update({
                daily_gains: Number((currentGainsL2 + commissionL2).toFixed(2)),
                history_records: historyL2
              })
              .eq('invite_code', level1Sponsor.referred_by);
          }

          if (level2Sponsor.referred_by) {
            const { data: level3Sponsor } = await supabaseClient
              .from('users')
              .select('email, daily_gains, history_records')
              .eq('invite_code', level2Sponsor.referred_by)
              .maybeSingle();

            if (level3Sponsor) {
              let historyL3 = level3Sponsor.history_records || [];
              if (typeof historyL3 === 'string') {
                try { historyL3 = JSON.parse(historyL3); } catch (e) { historyL3 = []; }
// --- VÉRIFICATION : LE PARRAIN A-T-IL DÉJÀ REÇU UN BONUS POUR CE FILLEUL (À VIE) ? ---
function hasLifetimeReferralBonusForUser(sponsorHistory, referredUserEmail) {
  if (!Array.isArray(sponsorHistory) || !referredUserEmail) return false;
  const targetEmail = String(referredUserEmail).trim().toLowerCase();

  return sponsorHistory.some((item) => {
    if (!item) return false;
    const typeText = String(item.type || "").toLowerCase();
    const isBonus = typeText.includes("bonus parrainage");
    const sameEmailInType = typeText.includes(`(${targetEmail})`);
    const sameFromUser = String(item.fromUser || "").trim().toLowerCase() === targetEmail;
    return isBonus && (sameEmailInType || sameFromUser);
  });
}

// --- DISTRIBUTION MULTI-NIVEAUX DES COMMISSIONS (5%, 2%, 1%) : 1 SEULE FOIS PAR FILLEUL À VIE ---
async function distributeReferralCommissions(depositAmount, userEmail, sponsorCode, depositRef = "") {
  if (!sponsorCode || !supabaseClient || !depositAmount || depositAmount <= 0 || !userEmail) return;

  // 1. Verrou côté filleul : uniquement le tout premier dépôt approuvé donne droit aux commissions
  if (typeof currentUser !== "undefined" && currentUser && currentUser.firstDepositBonusPaid === true) {
    return;
  }

  if (Array.isArray(historyRecords) && typeof isDepositRecord === "function" && typeof isApprovedStatus === "function") {
    const approvedDepositsCount = historyRecords.filter(
      (rec) => isDepositRecord(rec) && isApprovedStatus(rec.status)
    ).length;

    if (approvedDepositsCount > 1) {
      if (typeof currentUser !== "undefined" && currentUser) {
        currentUser.firstDepositBonusPaid = true;
        if (typeof saveUserData === "function") await saveUserData();
      }
      return;
    }
  }

  const todayStr = getTodayDateString();
  const effectiveRef = depositRef || `${userEmail}_first_deposit`;

  try {
    const { data: level1Sponsor } = await supabaseClient
      .from('users')
      .select('email, daily_gains, history_records, referred_by')
      .eq('invite_code', sponsorCode)
      .maybeSingle();

    if (level1Sponsor) {
      let historyL1 = level1Sponsor.history_records || [];
      if (typeof historyL1 === 'string') {
        try { historyL1 = JSON.parse(historyL1); } catch (e) { historyL1 = []; }
      }
      if (!Array.isArray(historyL1)) historyL1 = [];

      // Niveau 1 (5%) : payé uniquement si ce parrain n'a JAMAIS reçu de bonus pour ce filleul
      if (!hasLifetimeReferralBonusForUser(historyL1, userEmail)) {
        const commissionL1 = Number((depositAmount * 0.05).toFixed(2));
        const currentGainsL1 = Number(level1Sponsor.daily_gains) || 0;

        historyL1.unshift({
          id: Date.now(),
          date: todayStr,
          fromUser: userEmail,
          depositRef: effectiveRef,
          type: `Bonus Parrainage 5% (${userEmail})`,
          amount: `+$${commissionL1.toFixed(2)}`,
          status: "Approuvé",
          statusClass: "text-green",
          credited: true
        });

        await supabaseClient
          .from('users')
          .update({
            daily_gains: Number((currentGainsL1 + commissionL1).toFixed(2)),
            history_records: historyL1
          })
          .eq('invite_code', sponsorCode);
      }

      if (level1Sponsor.referred_by) {
        const { data: level2Sponsor } = await supabaseClient
          .from('users')
          .select('email, daily_gains, history_records, referred_by')
          .eq('invite_code', level1Sponsor.referred_by)
          .maybeSingle();

        if (level2Sponsor) {
          let historyL2 = level2Sponsor.history_records || [];
          if (typeof historyL2 === 'string') {
            try { historyL2 = JSON.parse(historyL2); } catch (e) { historyL2 = []; }
          }
          if (!Array.isArray(historyL2)) historyL2 = [];

          // Niveau 2 (2%) : payé uniquement si ce parrain n'a JAMAIS reçu de bonus pour ce filleul
          if (!hasLifetimeReferralBonusForUser(historyL2, userEmail)) {
            const commissionL2 = Number((depositAmount * 0.02).toFixed(2));
            const currentGainsL2 = Number(level2Sponsor.daily_gains) || 0;

            historyL2.unshift({
              id: Date.now() + 1,
              date: todayStr,
              fromUser: userEmail,
              depositRef: effectiveRef,
              type: `Bonus Parrainage 2% (${userEmail})`,
              amount: `+$${commissionL2.toFixed(2)}`,
              status: "Approuvé",
              statusClass: "text-green",
              credited: true
            });

            await supabaseClient
              .from('users')
              .update({
                daily_gains: Number((currentGainsL2 + commissionL2).toFixed(2)),
                history_records: historyL2
              })
              .eq('invite_code', level1Sponsor.referred_by);
          }

          if (level2Sponsor.referred_by) {
            const { data: level3Sponsor } = await supabaseClient
              .from('users')
              .select('email, daily_gains, history_records')
              .eq('invite_code', level2Sponsor.referred_by)
              .maybeSingle();

            if (level3Sponsor) {
              let historyL3 = level3Sponsor.history_records || [];
              if (typeof historyL3 === 'string') {
                try { historyL3 = JSON.parse(historyL3); } catch (e) { historyL3 = []; }
              }
              if (!Array.isArray(historyL3)) historyL3 = [];

              // Niveau 3 (1%) : payé uniquement si ce parrain n'a JAMAIS reçu de bonus pour ce filleul
              if (!hasLifetimeReferralBonusForUser(historyL3, userEmail)) {
                const commissionL3 = Number((depositAmount * 0.01).toFixed(2));
                const currentGainsL3 = Number(level3Sponsor.daily_gains) || 0;

                historyL3.unshift({
                  id: Date.now() + 2,
                  date: todayStr,
                  fromUser: userEmail,
                  depositRef: effectiveRef,
                  type: `Bonus Parrainage 1% (${userEmail})`,
                  amount: `+$${commissionL3.toFixed(2)}`,
                  status: "Approuvé",
                  statusClass: "text-green",
                  credited: true
                });

                await supabaseClient
                  .from('users')
                  .update({
                    daily_gains: Number((currentGainsL3 + commissionL3).toFixed(2)),
                    history_records: historyL3
                  })
                  .eq('invite_code', level2Sponsor.referred_by);
              }
            }
          }
        }
      }
    }

    // 2. Verrouiller définitivement le compte du filleul pour qu'aucun futur dépôt ne déclenche de bonus
    if (typeof currentUser !== "undefined" && currentUser) {
      currentUser.firstDepositBonusPaid = true;
      if (typeof saveUserData === "function") {
        await saveUserData();
      }
    }
  } catch (err) {
    console.log("Erreur distribution commissions :", err);
  }
}

function getDepositDayKey(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function hasDepositToday(records, nowMs = Date.now()) {
  if (!Array.isArray(records) || records.length === 0) return false;
  const todayKey = getDepositDayKey(nowMs);

  return records.some((rec) => {
    if (!rec || typeof isDepositRecord !== "function" || !isDepositRecord(rec)) {
      return false;
    }
    const statusText = String(rec.status || "").toLowerCase();
    if (statusText.includes("rejet") || statusText.includes("annul")) {
      return false;
    }
    const rawDate = rec.date || rec.id;
    const numDate = Number(rawDate);
    const sourceDate =
      typeof rawDate === "number" || (!Number.isNaN(numDate) && String(rawDate).length >= 10)
        ? Number(rawDate)
        : rawDate;
    return getDepositDayKey(sourceDate) === todayKey;
  });
}
                        

// --- SOUMISSION DE DÉPÔT SÉCURISÉE (1 RECHARGE/JOUR & CRÉDIT UNIQUE) ---
async function submitDeposit() {
  if (isSubmittingDeposit || hasPendingDepositInHistory()) {
    refreshDepositLockState();
    alert("Votre recharge est en cours de traitement. Veuillez patienter avant de soumettre une nouvelle demande.");
    return;
  }

  if (typeof hasDepositToday === "function" && hasDepositToday(historyRecords)) {
    alert("Vous avez déjà effectué un rechargement aujourd'hui. Vous pourrez recharger à nouveau demain.");
    return;
  }

  const amountInput = document.getElementById('depositAmount');
  const proofInput = document.getElementById('depositProof');
  const networkSelect = document.getElementById('depositNetwork');

  const amount = parseFloat(amountInput ? amountInput.value : "0");
  const proofFile = proofInput && proofInput.files ? proofInput.files[0] : null;
  const network = networkSelect ? networkSelect.value : "BEP20";

  if (!hasCopiedAddress) {
    alert(`Veuillez d'abord cliquer sur le bouton 'Copier' de l'adresse ${network} !`);
    return;
  }
  if (!amount || amount < 10) {
    alert("Le montant minimum de dépôt est de 10$.");
    return;
  }

  const now = Date.now();
  const recentSameAmountDeposit = Array.isArray(historyRecords) && historyRecords.some((rec) => {
    if (!isDepositRecord(rec)) return false;
    const recAmount = parseNumericAmount(rec.amount);
    const sameAmount = Math.abs(recAmount - amount) < 0.01;
    const recent = rec.id && (now - Number(rec.id)) < DUPLICATE_DEPOSIT_WINDOW_MS;
    return isPendingStatus(rec.status) || (sameAmount && recent);
  });

  if (recentSameAmountDeposit) {
    refreshDepositLockState();
    alert("Votre recharge est en cours de traitement. Vous ne pouvez pas soumettre plusieurs fois le même montant dans cet intervalle.");
    return;
  }

  if (usedDepositAmounts.includes(amount)) {
    alert("Ce montant exact a déjà été utilisé. Veuillez saisir un montant différent.");
    return;
  }

  if (!proofFile) {
    alert("Veuillez joindre la capture d'écran de la preuve de paiement !");
    return;
  }

  isSubmittingDeposit = true;
  refreshDepositLockState();

  try {
    usedDepositAmounts.push(amount);
    const todayStr = typeof getTodayDateString === "function"
      ? getTodayDateString()
      : (typeof getDepositDayKey === "function" ? getDepositDayKey(now) : new Date(now).toISOString().slice(0, 10));
    const depositDateTimeStr = typeof formatDepositDateTime === "function"
      ? formatDepositDateTime(now)
      : new Date(now).toLocaleString("fr-FR");
    const depositRef = `${currentUser ? currentUser.email : "user"}_${now}_${amount}`;

    const record = {
      id: now,
      date: todayStr,
      depositDate: typeof getDepositDayKey === "function" ? getDepositDayKey(now) : todayStr,
      depositDateTime: depositDateTimeStr,
      createdAt: new Date(now).toISOString(),
      depositRef: depositRef,
      type: `Dépôt USDT (${network})`,
      amount: `+$${amount.toFixed(2)}`,
      status: "En attente (1 min)",
      statusClass: "text-gold",
      credited: false,
      approvedAt: null,
      approvedDateTime: null
    };

    historyRecords.unshift(record);
    await saveUserData();
    await renderHistory();

    if (amountInput) amountInput.value = "";
    if (proofInput) proofInput.value = "";
    closeModal('depositModal');

    alert("Votre recharge est en cours de traitement. Votre compte sera crédité automatiquement dans 1 minute.");

    setTimeout(async () => {
      try {
        if (record.credited === true || isApprovedStatus(record.status)) {
          return;
        }

        const approvedNow = Date.now();
        investedBalance = Number((Number(investedBalance || 0) + amount).toFixed(2));
        record.status = "Approuvé";
        record.statusClass = "text-green";
        record.credited = true;
        record.approvedAt = new Date(approvedNow).toISOString();
        record.approvedDateTime = typeof formatDepositDateTime === "function"
          ? formatDepositDateTime(approvedNow)
          : new Date(approvedNow).toLocaleString("fr-FR");

        await saveUserData();
        await updateBalances();
        setupScheduleHighlight();
        await renderHistory();
        refreshDepositLockState();

        let sponsorCode = currentUser ? currentUser.referredBy : null;
        if (!sponsorCode && supabaseClient && currentUser) {
          const { data: userData } = await supabaseClient
            .from('users')
            .select('referred_by')
            .eq('email', currentUser.email)
            .maybeSingle();
          if (userData && userData.referred_by) {
            sponsorCode = userData.referred_by;
          }
        }

        if (sponsorCode && currentUser && typeof distributeReferralCommissions === "function") {
          await distributeReferralCommissions(amount, currentUser.email, sponsorCode, depositRef);
        }
      } catch (err) {
        console.log("Erreur finalisation dépôt :", err);
      }
    }, 60000);
  } finally {
    isSubmittingDeposit = false;
    refreshDepositLockState();
  }
}

// --- SOUMISSION DE RETRAIT (USDT UNIQUEMENT) ---
async function submitWithdrawal() {
  const amountInput = document.getElementById('withdrawAmount');
  const addressInput = document.getElementById('withdrawAddress');
  const amount = parseFloat(amountInput ? amountInput.value : "0");

  if (!addressInput.value && !lockedWithdrawAddress) {
    alert("Veuillez renseigner votre adresse USDT !");
    return;
  }

  if (!lockedWithdrawAddress) {
    lockedWithdrawAddress = addressInput.value.trim();
    addressInput.disabled = true;
    addressInput.style.opacity = "0.6";
  }

  const destinationInfo = `USDT: ${lockedWithdrawAddress}`;
  const typeLabel = "Retrait USDT";

  if (!amount || amount <= 0 || amount > dailyGains) {
    alert("Solde insuffisant dans vos gains journaliers ! (Le capital investi est gelé).");
    return;
  }

  dailyGains = Number((dailyGains - amount).toFixed(2));
  if (amountInput) amountInput.value = "";
  closeModal('withdrawModal');

  const record = {
    id: Date.now(),
    date: getTodayDateString(),
    type: `${typeLabel} (${destinationInfo})`,
    amount: `-$${amount.toFixed(2)}`,
    status: "En attente (24h-72h)",
    statusClass: "text-gold",
    credited: true
  };

  historyRecords.unshift(record);
  await saveUserData();
  await renderHistory();
  await updateBalances();

  alert("Demande de retrait enregistrée avec succès. Elle apparaît désormais dans votre historique en attente de traitement.");
}

// --- EXÉCUTION DE L'ORDRE DE TRADING / MINIER ---
async function executeDailySignal() {
  const now = new Date();
  const currentDay = now.getDay();
  const currentHour = now.getHours();
  const todayStr = getTodayDateString();

  if (currentDay === 0 || currentDay === 6) {
    alert("Le marché est fermé pendant le week-end !");
    return;
  }

  if (currentHour < 18 || currentHour >= 20) {
    alert("Le signal minier est accessible uniquement entre 18h00 et 20h00 !");
    return;
  }

  if (investedBalance < 10) {
    alert("Solde insuffisant ! Un dépôt minimum de $10 est requis pour lancer le trading.");
    return;
  }

  if (lastTradeDate === todayStr && hasTradedToday) {
    alert("Vous avez déjà exécuté votre position aujourd'hui. Rendez-vous demain !");
    return;
  }

  const alreadyExecutedToday = historyRecords.some(rec =>
    String(rec.type || "").includes("Signal Minier") && rec.date === todayStr
  );

  if (alreadyExecutedToday || (lastTradeDate === todayStr && hasTradedToday)) {
    alert("Le signal d'aujourd'hui a déjà été validé.");
    return;
  }

  let profitPercentage = 0.015;
  if (investedBalance >= 50 && investedBalance <= 299) {
    profitPercentage = 0.02;
  } else if (investedBalance >= 300) {
    profitPercentage = 0.03;
  }

  const tradeGain = Number((investedBalance * profitPercentage).toFixed(2));
  dailyGains = Number((dailyGains + tradeGain).toFixed(2));
  hasTradedToday = true;
  lastTradeDate = todayStr;

  const record = {
    id: Date.now(),
    date: todayStr,
    type: `Signal Minier (${(profitPercentage * 100).toFixed(1)}%)`,
    amount: `+$${tradeGain.toFixed(2)}`,
    status: "Exécuté",
    statusClass: "text-green",
    credited: true
  };

  historyRecords.unshift(record);
  await saveUserData();
  await updateBalances();
  setupScheduleHighlight();
  await renderHistory();

  alert(`Position exécutée avec succès ! Vous avez gagné +$${tradeGain.toFixed(2)} (${(profitPercentage * 100).toFixed(1)}%). Le signal est maintenant fermé pour aujourd'hui.`);
}

// --- GESTION DU BOUTON, HORAIRES & MISE À JOUR DU TAUX DYNAMIQUE ---
function setupScheduleHighlight() {
  const now = new Date();
  const currentDay = now.getDay();
  const currentHour = now.getHours();
  const todayStr = getTodayDateString();

  if (lastTradeDate !== todayStr) {
    hasTradedToday = false;
  }

  const isWeekend = (currentDay === 0 || currentDay === 6);
  const activeAsset = isWeekend ? "Fermé (Week-end)" : (assetsSchedule[currentDay] || "Fermé");

  const todayAssetEl = document.getElementById('todayAsset');
  if (todayAssetEl) {
    todayAssetEl.innerText = activeAsset;
  }

  const yieldRateEl = document.getElementById('miningYieldRate');
  if (yieldRateEl) {
    if (investedBalance >= 300) {
      yieldRateEl.innerText = "3.0%";
    } else if (investedBalance >= 50) {
      yieldRateEl.innerText = "2.0%";
    } else {
      yieldRateEl.innerText = "1.5%";
    }
  }

  const tradeBtn = document.getElementById('executeTradeBtn');
  if (tradeBtn) {
    if (hasTradedToday) {
      tradeBtn.innerText = "POSITION DÉJÀ EXÉCUTÉE AUJOURD'HUI";
      tradeBtn.style.backgroundColor = "#475569";
      tradeBtn.style.color = "#94a3b8";
      tradeBtn.style.cursor = "not-allowed";
      tradeBtn.disabled = true;
      return;
    }

    if (currentHour < 18) {
      tradeBtn.innerText = "SIGNAL FERMÉ (OUVERTURE À 18H00)";
      tradeBtn.style.backgroundColor = "#334155";
      tradeBtn.style.color = "#94a3b8";
      tradeBtn.style.cursor = "not-allowed";
      tradeBtn.disabled = true;
    } else if (currentHour >= 20) {
      tradeBtn.innerText = "SIGNAL FERMÉ (DISPONIBLE DEMAIN À 18H00)";
      tradeBtn.style.backgroundColor = "#334155";
      tradeBtn.style.color = "#94a3b8";
      tradeBtn.style.cursor = "not-allowed";
      tradeBtn.disabled = true;
    } else {
      tradeBtn.innerText = "CONFIRMER L'OUVERTURE DE LA POSITION";
      tradeBtn.style.backgroundColor = "#eab308";
      tradeBtn.style.color = "#000000";
      tradeBtn.style.cursor = "pointer";
      tradeBtn.disabled = false;
    }
  }
}

// --- AFFICHAGE UNIFIÉ DE L'HISTORIQUE ---
async function renderHistory() {
  const homeTbody = document.getElementById('homeHistoryTable');
  const modalTbody = document.getElementById('historyTable');

  if (currentUser && currentUser.email && supabaseClient) {
    try {
      const { data } = await supabaseClient
        .from('users')
        .select('history_records')
        .eq('email', currentUser.email)
        .maybeSingle();

      if (data && data.history_records) {
        let recs = data.history_records;
        if (typeof recs === 'string') {
          try { recs = JSON.parse(recs); } catch (e) {}
        }
        if (Array.isArray(recs) && recs.length > 0) {
          historyRecords = recs;
        }
      }
    } catch (err) {
      console.log("Erreur chargement historique :", err);
    }
  }

  updateTotalWithdrawalsDisplay();
  refreshDepositLockState();

  const targets = [homeTbody, modalTbody].filter(Boolean);

  targets.forEach(tbody => {
    tbody.innerHTML = "";

    if (!historyRecords || historyRecords.length === 0) {
      tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding: 15px; color:#64748b;">Aucune activité récente</td></tr>`;
      return;
    }

    historyRecords.forEach(rec => {
      const isExecutedOrApproved = isApprovedStatus(rec.status) || rec.statusClass === 'text-green';
      const statusColor = isExecutedOrApproved ? '#22c55e' : '#eab308';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="padding: 10px 5px; font-weight: bold; font-size: 13px; color: #f8fafc;">${rec.type}</td>
        <td style="padding: 10px 5px; font-weight: bold; font-size: 13px; color: #f8fafc;">${rec.amount}</td>
        <td style="padding: 10px 5px; font-weight: bold; font-size: 13px; color: ${statusColor};">${rec.status}</td>
      `;
      tbody.appendChild(tr);
    });
  });
}
// --- HISTORIQUE SÉPARÉ : RETRAITS (AVEC MASQUAGE) & SIGNAUX VALIDÉS ---
let hideWithdrawalsDetails = true;

function formatPrivacyText(value, fallback = "••••••") {
  if (!value) return hideWithdrawalsDetails ? fallback : "-";
  const str = String(value);
  if (!hideWithdrawalsDetails) return str;
  if (str.length <= 8) return "••••••";
  return str.slice(0, 4) + "••••" + str.slice(-4);
}

function getRecordDateText(rec) {
  return rec.date || rec.created_at || rec.day || "Date non précisée";
}

function isWithdrawalRecord(rec) {
  const t = String(rec.type || "").toLowerCase();
  return t.includes("retrait") || t.includes("withdraw");
}

function isValidatedSignalRecord(rec) {
  const t = String(rec.type || "").toLowerCase();
  const s = String(rec.status || "").toLowerCase();
  const isSignalType =
    t.includes("signal") ||
    t.includes("gain") ||
    t.includes("trade") ||
    t.includes("trading") ||
    t.includes("minage") ||
    t.includes("position");
  const isValidated =
    (typeof isApprovedStatus === "function" && isApprovedStatus(rec.status)) ||
    rec.statusClass === "text-green" ||
    s.includes("valid") ||
    s.includes("approuv") ||
    s.includes("execut") ||
    s.includes("exécut") ||
    s.includes("termin");
  return isSignalType && isValidated;
}

function updateWithdrawalsPrivacyButton() {
  const btn = document.getElementById("toggleWithdrawalsPrivacyBtn");
  if (!btn) return;
  if (hideWithdrawalsDetails) {
    btn.innerHTML = '<i class="fa-solid fa-eye"></i> Afficher';
  } else {
    btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Masquer';
  }
}

function toggleWithdrawalsPrivacy() {
  hideWithdrawalsDetails = !hideWithdrawalsDetails;
  updateWithdrawalsPrivacyButton();
  renderWithdrawalsHistory();
}

function renderWithdrawalsHistory() {
  const tbody = document.getElementById("withdrawalsHistoryTable");
  if (!tbody) return;

  updateWithdrawalsPrivacyButton();
  tbody.innerHTML = "";

  const withdrawals = Array.isArray(historyRecords)
    ? historyRecords.filter(isWithdrawalRecord)
    : [];

  if (withdrawals.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding: 15px; color:#64748b;">Aucun retrait demandé</td></tr>`;
    return;
  }

  withdrawals.forEach((rec) => {
    const isApproved =
      (typeof isApprovedStatus === "function" && isApprovedStatus(rec.status)) ||
      rec.statusClass === "text-green";
    const statusColor = isApproved ? "#22c55e" : "#eab308";
    const dateLabel = getRecordDateText(rec);
    const addrSource = rec.address || rec.withdrawAddress || rec.wallet || lockedWithdrawAddress || "";
    const addrText = addrSource ? `<div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">Adresse : ${formatPrivacyText(addrSource)}</div>` : "";
    const amountText = hideWithdrawalsDetails ? formatPrivacyText(rec.amount, "$•••") : (rec.amount || "$0.00");

    const tr = document.createElement("tr");
// --- HISTORIQUE SÉPARÉ : RETRAITS (AVEC MASQUAGE) & SIGNAUX VALIDÉS ---
let hideWithdrawalsDetails = true;

function formatPrivacyText(value, fallback = "••••••") {
  if (!value) return hideWithdrawalsDetails ? fallback : "-";
  const str = String(value);
  if (!hideWithdrawalsDetails) return str;
  if (str.length <= 8) return "••••••";
  return str.slice(0, 4) + "••••" + str.slice(-4);
}

function getRecordDateText(rec) {
  return rec.date || rec.created_at || rec.day || "Date non précisée";
}

function isWithdrawalRecord(rec) {
  const t = String(rec.type || "").toLowerCase();
  return t.includes("retrait") || t.includes("withdraw");
}

function isValidatedSignalRecord(rec) {
  const t = String(rec.type || "").toLowerCase();
  const s = String(rec.status || "").toLowerCase();
  const isSignalType =
    t.includes("signal") ||
    t.includes("gain") ||
    t.includes("trade") ||
    t.includes("trading") ||
    t.includes("minage") ||
    t.includes("position");
  const isValidated =
    (typeof isApprovedStatus === "function" && isApprovedStatus(rec.status)) ||
    rec.statusClass === "text-green" ||
    s.includes("valid") ||
    s.includes("approuv") ||
    s.includes("execut") ||
    s.includes("exécut") ||
    s.includes("termin");
  return isSignalType && isValidated;
}

function updateWithdrawalsPrivacyButton() {
  const btn = document.getElementById("toggleWithdrawalsPrivacyBtn");
  if (!btn) return;
  if (hideWithdrawalsDetails) {
    btn.innerHTML = '<i class="fa-solid fa-eye"></i> Afficher';
  } else {
    btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Masquer';
  }
}

function toggleWithdrawalsPrivacy() {
  hideWithdrawalsDetails = !hideWithdrawalsDetails;
  updateWithdrawalsPrivacyButton();
  renderWithdrawalsHistory();
}

function renderWithdrawalsHistory() {
  const tbody = document.getElementById("withdrawalsHistoryTable");
  if (!tbody) return;

  updateWithdrawalsPrivacyButton();
  tbody.innerHTML = "";

  const withdrawals = Array.isArray(historyRecords)
    ? historyRecords.filter(isWithdrawalRecord)
    : [];

  if (withdrawals.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding: 15px; color:#64748b;">Aucun retrait demandé</td></tr>`;
    return;
  }

  withdrawals.forEach((rec) => {
    const isApproved =
      (typeof isApprovedStatus === "function" && isApprovedStatus(rec.status)) ||
      rec.statusClass === "text-green";
    const statusColor = isApproved ? "#22c55e" : "#eab308";
    const dateLabel = getRecordDateText(rec);
    const addrSource = rec.address || rec.withdrawAddress || rec.wallet || lockedWithdrawAddress || "";
    const addrText = addrSource ? `<div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">Adresse : ${formatPrivacyText(addrSource)}</div>` : "";
    const amountText = hideWithdrawalsDetails ? formatPrivacyText(rec.amount, "$•••") : (rec.amount || "$0.00");

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td style="padding: 10px 5px; font-size: 12px; color: #cbd5e1;">
        <div><b>${dateLabel}</b></div>
        ${addrText}
      </td>
      <td style="padding: 10px 5px; font-weight: bold; font-size: 13px; color: #f8fafc;">${amountText}</td>
      <td style="padding: 10px 5px; font-weight: bold; font-size: 12px; color: ${statusColor};">${rec.status || "En attente"}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderSignalsHistory() {
  const tbody = document.getElementById("signalsHistoryTable");
  if (!tbody) return;

  tbody.innerHTML = "";

  const signals = Array.isArray(historyRecords)
    ? historyRecords.filter(isValidatedSignalRecord)
    : [];

  if (signals.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding: 15px; color:#64748b;">Aucun signal validé</td></tr>`;
    return;
  }

  signals.forEach((rec) => {
    const dateLabel = getRecordDateText(rec);
    const signalName = rec.signal || rec.asset || rec.type || "Signal validé";
    const gainText = rec.amount || "+$0.00";

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td style="padding: 10px 5px; font-size: 12px; color: #cbd5e1;">${dateLabel}</td>
      <td style="padding: 10px 5px; font-weight: bold; font-size: 12px; color: #38bdf8;">${signalName}</td>
      <td style="padding: 10px 5px; font-weight: bold; font-size: 13px; color: #22c55e;">${gainText}</td>
    `;
    tbody.appendChild(tr);
  });
}

function openWithdrawalsHistoryModal() {
  renderWithdrawalsHistory();
  if (typeof openModal === "function") {
    openModal("withdrawalsHistoryModal");
  } else {
    const modal = document.getElementById("withdrawalsHistoryModal");
    if (modal) modal.classList.remove("hidden");
  }
}

function openSignalsHistoryModal() {
  renderSignalsHistory();
  if (typeof openModal === "function") {
    openModal("signalsHistoryModal");
  } else {
    const modal = document.getElementById("signalsHistoryModal");
    if (modal) modal.classList.remove("hidden");
  }
}

                      
function copyInviteCodeOnly() {
  const input = document.getElementById('inviteCodeOnlyDisplay');
  if (input && input.value) {
    navigator.clipboard.writeText(input.value).catch(() => {});
    alert("Code d'invitation copié : " + input.value);
  }
}

function copyInviteCode() {
  const input = document.getElementById('inviteCodeDisplay');
  if (input && input.value) {
    navigator.clipboard.writeText(input.value).catch(() => {});
    alert("Lien d'invitation copié !");
  }
}
