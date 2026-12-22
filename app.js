/* ==========================================================================
   备用金记账 — 极简三栏版（总账 / 支出 / 收入）+ 一键扎账
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'petty_cash_cycle_v3';
  const THEME_KEY = 'petty_cash_theme_v1';

  const DEFAULT_CATEGORIES = [
    '云服务/AI充值',
    '招聘费用',
    '员工激励/金种子',
    '通讯宽带',
    '月度报销汇总',
    '办公采购',
    '差旅交通',
    '餐饮招待',
    '快递物流',
    '其他支出'
  ];

  const CATEGORY_COLORS = [
    '#007AFF', '#34C759', '#FF9500', '#AF52DE',
    '#FF2D55', '#5856D6', '#00C7BE', '#FF3B30', '#A2845E'
  ];

  function createDefaultState() {
    const start = todayStr();
    return {
      ledgerName: '个人备用金账本',
      warnThreshold: 500,
      categories: [...DEFAULT_CATEGORIES],
      currentCycle: {
        startDate: start,
        endDate: addOneMonth(start),
        openingBalanceCents: 0,
        records: []
      },
      archivedCycles: []
    };
  }

  let state = createDefaultState();

  let ui = {
    activeTab: 'overview',
    expenseCategoryFilter: 'all',
    editingId: null,
    formType: 'expense',
    formCategory: DEFAULT_CATEGORIES[0],
    formMethod: '微信',
    readOnly: false,
    isPreviewMode: false,
    bossSnapshotAt: null,
    backupStateBeforePreview: null
  };

  const $ = (id) => document.getElementById(id);

  // Helpers
  function toCents(val) {
    const num = parseFloat(val);
    return Number.isFinite(num) ? Math.round(num * 100) : 0;
  }

  function formatMoney(cents, showSign = false) {
    const abs = Math.abs(cents) / 100;
    const formatted = abs.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (cents < 0) return `-¥${formatted}`;
    if (showSign && cents > 0) return `+¥${formatted}`;
    return `¥${formatted}`;
  }

  function formatPlainNumber(cents) {
    return (cents / 100).toFixed(2);
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function shortDate(dateStr) {
    if (!dateStr || dateStr.length < 10) return dateStr || '';
    return `${dateStr.slice(5, 7)}/${dateStr.slice(8, 10)}`;
  }

  function addOneMonth(dateStr) {
    if (!dateStr) return todayStr();
    const parts = dateStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1], parts[2]);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getCategoryColor(cat) {
    const idx = state.categories.indexOf(cat);
    const safeIdx = idx >= 0 ? idx : Math.abs(hashCode(cat));
    return CATEGORY_COLORS[safeIdx % CATEGORY_COLORS.length];
  }

  function hashCode(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    return h;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toastPill');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
  }

  // Interruptible Spring-like Number Rolling (Apple Wallet / Stocks feel)
  const moneyAnimMap = new WeakMap();
  function animateMoney(el, targetCents, showSign = false) {
    if (!el) return;
    const prev = moneyAnimMap.get(el);
    if (prev && prev.raf) cancelAnimationFrame(prev.raf);

    const startCents = prev ? prev.current : targetCents;
    if (startCents === targetCents) {
      el.textContent = formatMoney(targetCents, showSign);
      moneyAnimMap.set(el, { current: targetCents, raf: null });
      return;
    }

    const duration = 420;
    const startTime = performance.now();

    function step(now) {
      const t = Math.min(1, (now - startTime) / duration);
      // Exponential ease-out (Apple deceleration feel)
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const cur = Math.round(startCents + (targetCents - startCents) * eased);
      el.textContent = formatMoney(cur, showSign);
      if (t < 1) {
        const raf = requestAnimationFrame(step);
        moneyAnimMap.set(el, { current: cur, raf });
      } else {
        moneyAnimMap.set(el, { current: targetCents, raf: null });
      }
    }
    const raf = requestAnimationFrame(step);
    moneyAnimMap.set(el, { current: startCents, raf });
  }

  // Persistence & Theme
  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.currentCycle && Array.isArray(parsed.currentCycle.records)) {
          state = parsed;
          if (!Array.isArray(state.archivedCycles)) state.archivedCycles = [];
          if (!Array.isArray(state.categories) || !state.categories.length) state.categories = [...DEFAULT_CATEGORIES];
          return;
        }
      }
      state = createDefaultState();
      saveLocalState();
    } catch (_) {
      state = createDefaultState();
    }
  }

  function saveLocalState() {
    if (ui.readOnly) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      showToast('本地存储空间不足，请先导出备份');
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (prefersDark ? 'dark' : 'light'));
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
    const meta = $('themeColorMeta');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#000000' : '#F2F2F7');
    const icon = $('themeIcon');
    if (icon) {
      icon.innerHTML = theme === 'dark'
        ? '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>'
        : '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>';
    }
  }

  // Computations
  function computeCycleMetrics(cycle) {
    let totalFund = 0, totalExpense = 0, fundCount = 0, expenseCount = 0;
    (cycle.records || []).forEach((r) => {
      if (r.type === 'fund') { totalFund += r.amountCents; fundCount++; }
      else { totalExpense += r.amountCents; expenseCount++; }
    });
    const opening = cycle.openingBalanceCents || 0;
    const totalAvailable = opening + totalFund;
    const remaining = totalAvailable - totalExpense;
    return { opening, totalFund, totalExpense, totalAvailable, remaining, fundCount, expenseCount };
  }

  function getEnrichedCycleRecords(cycle) {
    const asc = [...(cycle.records || [])].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    let running = cycle.openingBalanceCents || 0;
    return asc.map((rec) => {
      running += rec.type === 'fund' ? rec.amountCents : -rec.amountCents;
      return { ...rec, balanceAfterCents: running };
    }).reverse();
  }

  function getCategoryStats(records) {
    const map = new Map();
    let totalExp = 0;
    (records || []).forEach((r) => {
      if (r.type !== 'expense') return;
      const cat = r.category || '其他支出';
      const cur = map.get(cat) || { category: cat, amountCents: 0, count: 0 };
      cur.amountCents += r.amountCents;
      cur.count += 1;
      map.set(cat, cur);
      totalExp += r.amountCents;
    });
    return Array.from(map.values())
      .sort((a, b) => b.amountCents - a.amountCents)
      .map((item) => ({
        ...item,
        pct: totalExp > 0 ? Math.round((item.amountCents / totalExp) * 1000) / 10 : 0
      }));
  }

  // Boss Snapshot URL
  function encodeBossPayload() {
    const bytes = new TextEncoder().encode(JSON.stringify({ v: 2, t: new Date().toLocaleString('zh-CN', { hour12: false }), s: state }));
    let binary = '';
    bytes.forEach((b) => { binary += String.fromCharCode(b); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function tryLoadBossHash() {
    const hash = window.location.hash || '';
    if (!hash.startsWith('#boss=')) return false;
    try {
      let b64 = hash.slice(6).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const payload = JSON.parse(new TextDecoder().decode(bytes));
      if (!payload || !payload.s || !payload.s.currentCycle) return false;
      state = payload.s;
      ui.readOnly = true;
      ui.isPreviewMode = false;
      ui.bossSnapshotAt = payload.t || '';
      return true;
    } catch (_) {
      return false;
    }
  }

  // =========================================================================
  // Rendering 3 Tabs + Tools Drawer
  // =========================================================================
  function renderAll() {
    renderReadOnlyState();
    renderOverviewTab();
    renderExpenseTab();
    renderIncomeTab();
    renderToolsDrawer();
  }

  function renderReadOnlyState() {
    $('bossBanner').classList.toggle('hidden', !ui.readOnly);
    $('closeCycleBlock').classList.toggle('hidden', ui.readOnly);
    $('btnAddExpense').classList.toggle('hidden', ui.readOnly);
    $('btnAddIncome').classList.toggle('hidden', ui.readOnly);
    $('bossShareSection').classList.toggle('hidden', ui.readOnly);
    $('settingsSection').classList.toggle('hidden', ui.readOnly);
    $('editCycleBtn').style.pointerEvents = ui.readOnly ? 'none' : 'auto';
    $('exitPreviewBtn').classList.toggle('hidden', !(ui.readOnly && ui.isPreviewMode));
    if (ui.readOnly) {
      $('bossSnapshotTime').textContent = ui.bossSnapshotAt
        ? `快照时间：${ui.bossSnapshotAt} · 仅可查看与导出`
        : '仅可查看与导出，无法修改账目';
    }
  }

  // TAB 1: 总账
  function renderOverviewTab() {
    const cycle = state.currentCycle;
    const m = computeCycleMetrics(cycle);

    $('ledgerSubtitle').textContent = state.ledgerName || '备用金账本';
    $('cycleRangeLabel').textContent = `${shortDate(cycle.startDate)} - ${shortDate(cycle.endDate)}`;

    const remEl = $('remainingAmount');
    animateMoney(remEl, m.remaining);
    remEl.className = 'hero-amount tabular' + (m.remaining < 0 ? ' text-red' : '');

    animateMoney($('totalFundAmount'), m.totalAvailable);
    $('totalFundSub').textContent = m.totalFund > 0
      ? `期初 ${formatMoney(m.opening)} + 收入 ${formatMoney(m.totalFund)}`
      : `期初结转 ${formatMoney(m.opening)}`;

    animateMoney($('totalExpenseAmount'), m.totalExpense);
    $('totalExpenseSub').textContent = `共 ${m.expenseCount} 笔支出`;
    $('cycleExpenseInline').textContent = `本期已支出 ${formatMoney(m.totalExpense)}`;

    const pct = m.totalAvailable > 0
      ? Math.min(100, Math.round((m.totalExpense / m.totalAvailable) * 100))
      : (m.totalExpense > 0 ? 100 : 0);
    const fill = $('usageProgressFill');
    fill.style.width = `${pct}%`;
    $('usagePercentText').textContent = m.totalAvailable > 0
      ? `已使用 ${Math.round((m.totalExpense / m.totalAvailable) * 100)}%`
      : '尚未录入备用金';

    const warnCents = toCents(state.warnThreshold);
    const badge = $('balanceStatusBadge');
    badge.className = 'status-badge';
    fill.className = 'hero-progress-fill';
    if (m.remaining < 0) {
      badge.textContent = '已超支 · 需补款';
      badge.classList.add('status-danger');
      fill.classList.add('danger');
    } else if (m.remaining <= warnCents) {
      badge.textContent = '余额偏低 · 建议补款';
      badge.classList.add('status-warn');
      fill.classList.add('warn');
    } else {
      badge.textContent = '余额充足';
      badge.classList.add('status-healthy');
    }

    // 支出去了哪里
    const catStats = getCategoryStats(cycle.records);
    const catBox = $('overviewCategoryList');
    if (catStats.length === 0) {
      catBox.innerHTML = '<div class="empty-list-placeholder">本周期暂无支出，点击底部「支出」开始记账</div>';
    } else {
      catBox.innerHTML = catStats.map((c) => renderCategoryRowHtml(c)).join('');
      catBox.querySelectorAll('.category-row').forEach((row) => {
        row.addEventListener('click', () => {
          ui.expenseCategoryFilter = row.dataset.cat;
          switchTab('expense');
        });
      });
    }
  }

  // TAB 2: 支出 (纯时间线，无冗余分类标签)
  function renderExpenseTab() {
    const cycle = state.currentCycle;
    const m = computeCycleMetrics(cycle);
    const allExpenses = getEnrichedCycleRecords(cycle).filter((r) => r.type === 'expense');

    $('expensePeriodSub').textContent = `周期 ${shortDate(cycle.startDate)} - ${shortDate(cycle.endDate)}`;
    $('expenseHeaderTotal').textContent = m.totalExpense > 0 ? `-${formatMoney(m.totalExpense)}` : '¥0.00';

    const filtered = ui.expenseCategoryFilter === 'all'
      ? allExpenses
      : allExpenses.filter((r) => (r.category || '其他支出') === ui.expenseCategoryFilter);

    $('expenseListTitle').textContent = ui.expenseCategoryFilter === 'all' ? '全部支出明细' : `${ui.expenseCategoryFilter} 明细`;
    $('clearExpenseFilterBtn').classList.toggle('hidden', ui.expenseCategoryFilter === 'all');
    $('expenseListCount').textContent = `共 ${filtered.length} 笔`;

    const listBox = $('expenseRecordsList');
    if (filtered.length === 0) {
      listBox.innerHTML = '<div class="empty-list-placeholder">暂无支出记录</div>';
    } else {
      listBox.innerHTML = filtered.map((r) => renderRecordRowHtml(r)).join('');
      bindRecordRowClicks(listBox, filtered);
    }
  }

  // TAB 3: 收入
  function renderIncomeTab() {
    const cycle = state.currentCycle;
    const m = computeCycleMetrics(cycle);
    const allIncomes = getEnrichedCycleRecords(cycle).filter((r) => r.type === 'fund');

    $('incomePeriodSub').textContent = `周期 ${shortDate(cycle.startDate)} - ${shortDate(cycle.endDate)}`;
    $('incomeHeaderTotal').textContent = formatMoney(m.totalAvailable);
    $('incomeOpeningAmount').textContent = formatMoney(m.opening);
    $('openingCycleNote').textContent = `上期结转进入本周期（${cycle.startDate} 起）`;
    $('incomeListCount').textContent = `共 ${allIncomes.length} 笔`;

    const listBox = $('incomeRecordsList');
    if (allIncomes.length === 0) {
      listBox.innerHTML = '<div class="empty-list-placeholder">本周期暂无新增老板打款，收到备用金时点击上方绿色按钮录入</div>';
    } else {
      listBox.innerHTML = allIncomes.map((r) => renderRecordRowHtml(r)).join('');
      bindRecordRowClicks(listBox, allIncomes);
    }
  }

  // Tools / Archive Drawer
  function renderToolsDrawer() {
    const sel = $('exportCycleSelect');
    const prev = sel.value || 'current';
    const curLabel = `当前周期（${state.currentCycle.startDate} 至 ${state.currentCycle.endDate}）`;
    sel.innerHTML = [
      `<option value="current">${escapeHtml(curLabel)}</option>`,
      ...(state.archivedCycles || []).map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.title)}</option>`)
    ].join('');
    if (prev === 'current' || (state.archivedCycles || []).some((a) => a.id === prev)) sel.value = prev;

    const list = state.archivedCycles || [];
    $('historyCountLabel').textContent = `共 ${list.length} 期`;
    const box = $('historyList');
    if (list.length === 0) {
      box.innerHTML = '<div class="inset-card empty-list-placeholder">还没有已扎账周期</div>';
    } else {
      box.innerHTML = list.map((arch) => `
        <button type="button" class="history-card" data-arch-id="${escapeHtml(arch.id)}">
          <div class="history-card-top">
            <span class="history-card-title">${escapeHtml(arch.title)}</span>
            <span class="history-card-badge">已扎账</span>
          </div>
          <div class="history-card-grid">
            <div class="history-metric">
              <span>备用金总额</span>
              <strong class="tabular">${formatMoney((arch.openingBalanceCents || 0) + (arch.totalFundCents || 0))}</strong>
            </div>
            <div class="history-metric">
              <span>本期支出</span>
              <strong class="text-red tabular">-${formatMoney(arch.totalExpenseCents || 0)}</strong>
            </div>
            <div class="history-metric">
              <span>扎账结余</span>
              <strong class="text-green tabular">${formatMoney(arch.closingBalanceCents || 0)}</strong>
            </div>
          </div>
          <div class="history-card-foot">
            <span>共 ${(arch.records || []).length} 笔明细</span>
            <span>查看明细 / 导出 ›</span>
          </div>
        </button>
      `).join('');

      box.querySelectorAll('.history-card').forEach((card) => {
        card.addEventListener('click', () => {
          const arch = list.find((a) => a.id === card.dataset.archId);
          if (arch) {
            closeAllSheets();
            setTimeout(() => openHistoryDetailSheet(arch), 180);
          }
        });
      });
    }
  }

  function renderCategoryRowHtml(c) {
    const color = getCategoryColor(c.category);
    return `
      <div class="category-row" data-cat="${escapeHtml(c.category)}">
        <div class="category-row-top">
          <div class="category-name-wrap">
            <span class="category-dot" style="background:${color}"></span>
            <span>${escapeHtml(c.category)}</span>
            <span class="category-count-tag">${c.count}笔</span>
          </div>
          <div class="category-amt-wrap">
            <span class="category-amt tabular">${formatMoney(c.amountCents)}</span>
            <span class="category-pct tabular">${c.pct}%</span>
          </div>
        </div>
        <div class="category-bar-track">
          <div class="category-bar-fill" style="width:${Math.max(c.pct, 2)}%;background:${color}"></div>
        </div>
      </div>
    `;
  }

  function getCategoryVisual(cat, isFund) {
    if (isFund) {
      return {
        color: '#34C759',
        bg: 'rgba(52, 199, 89, 0.14)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>'
      };
    }
    const name = String(cat || '');
    if (name.includes('云') || name.includes('AI') || name.includes('充值')) {
      return {
        color: '#007AFF',
        bg: 'rgba(0, 122, 255, 0.12)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>'
      };
    }
    if (name.includes('招聘') || name.includes('人力') || name.includes('BOSS')) {
      return {
        color: '#5856D6',
        bg: 'rgba(88, 86, 214, 0.13)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>'
      };
    }
    if (name.includes('金种子') || name.includes('激励') || name.includes('奖')) {
      return {
        color: '#FF9500',
        bg: 'rgba(255, 149, 0, 0.14)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
      };
    }
    if (name.includes('通讯') || name.includes('宽带') || name.includes('话费') || name.includes('电信')) {
      return {
        color: '#00C7BE',
        bg: 'rgba(0, 199, 190, 0.14)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>'
      };
    }
    if (name.includes('报销') || name.includes('汇总')) {
      return {
        color: '#AF52DE',
        bg: 'rgba(175, 82, 222, 0.13)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>'
      };
    }
    if (name.includes('餐饮') || name.includes('招待') || name.includes('吃')) {
      return {
        color: '#FF2D55',
        bg: 'rgba(255, 45, 85, 0.13)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>'
      };
    }
    if (name.includes('差旅') || name.includes('交通') || name.includes('打车')) {
      return {
        color: '#FF9500',
        bg: 'rgba(255, 149, 0, 0.14)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="17.5" r="2.5"/></svg>'
      };
    }
    if (name.includes('快递') || name.includes('物流')) {
      return {
        color: '#A2845E',
        bg: 'rgba(162, 132, 94, 0.15)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>'
      };
    }
    if (name.includes('办公') || name.includes('采购')) {
      return {
        color: '#007AFF',
        bg: 'rgba(0, 122, 255, 0.12)',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>'
      };
    }
    return {
      color: getCategoryColor(name),
      bg: 'rgba(120, 120, 128, 0.12)',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>'
    };
  }

  function renderRecordRowHtml(r, allowSwipe = true) {
    const isFund = r.type === 'fund';
    const title = isFund ? '老板打款 / 收入' : (r.category || '其他支出');
    const vis = getCategoryVisual(title, isFund);
    const amtText = isFund ? `+${formatMoney(r.amountCents)}` : `-${formatMoney(r.amountCents)}`;
    const amtClass = isFund ? 'text-green' : 'text-primary';
    const noteText = r.note ? escapeHtml(r.note) : (isFund ? '备用金入账' : '无备注');

    const rowHtml = `
      <button type="button" class="record-row" data-id="${escapeHtml(r.id)}">
        <div class="record-avatar" style="background:${vis.bg};color:${vis.color}">${vis.svg}</div>
        <div class="record-main">
          <div class="record-title-line">
            <span class="record-cat">${escapeHtml(title)}</span>
            <span class="record-method-tag">${escapeHtml(r.method || '微信')}</span>
          </div>
          <div class="record-note">${noteText}</div>
          <div class="record-date tabular">${escapeHtml(r.date)}</div>
        </div>
        <div class="record-right">
          <div class="record-amount tabular ${amtClass}">${amtText}</div>
          <div class="record-balance-after tabular">余 ${formatMoney(r.balanceAfterCents)}</div>
        </div>
      </button>
    `;

    if (!allowSwipe || ui.readOnly) return rowHtml;

    return `
      <div class="swipe-item" data-id="${escapeHtml(r.id)}">
        <button type="button" class="swipe-delete-btn" data-del-id="${escapeHtml(r.id)}" aria-label="删除">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
          <span>删除</span>
        </button>
        ${rowHtml}
      </div>
    `;
  }

  let openSwipeRow = null;
  function closeOpenSwipe(exceptRow = null) {
    if (openSwipeRow && openSwipeRow !== exceptRow) {
      openSwipeRow.style.transform = '';
      openSwipeRow.dataset.open = '0';
      openSwipeRow = null;
    }
  }

  function bindRecordRowClicks(container, enrichedList) {
    container.querySelectorAll('.swipe-delete-btn').forEach((delBtn) => {
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = delBtn.dataset.delId;
        if (!confirm('确定删除这条记录吗？删除后剩余备用金将实时重算。')) {
          closeOpenSwipe();
          return;
        }
        state.currentCycle.records = state.currentCycle.records.filter((r) => r.id !== id);
        openSwipeRow = null;
        saveLocalState();
        renderAll();
        showToast('已删除并重算余额');
      });
    });

    container.querySelectorAll('.record-row').forEach((btn) => {
      const swipeWrap = btn.closest('.swipe-item');
      let movedHoriz = false;

      if (swipeWrap && !ui.readOnly) {
        let sx = 0, sy = 0, baseOffset = 0, curOffset = 0, locked = null;

        btn.addEventListener('pointerdown', (e) => {
          sx = e.clientX;
          sy = e.clientY;
          baseOffset = btn.dataset.open === '1' ? -80 : 0;
          curOffset = baseOffset;
          locked = null;
          movedHoriz = false;
          closeOpenSwipe(btn);
        });

        btn.addEventListener('pointermove', (e) => {
          if (sx === 0 && sy === 0) return;
          const dx = e.clientX - sx;
          const dy = e.clientY - sy;
          if (!locked) {
            if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
              locked = 'x';
              swipeWrap.classList.add('swiping');
              btn.setPointerCapture(e.pointerId);
            } else if (Math.abs(dy) > 8) {
              locked = 'y';
            }
          }
          if (locked === 'x') {
            movedHoriz = true;
            curOffset = Math.max(-96, Math.min(0, baseOffset + dx));
            btn.style.transform = `translateX(${curOffset}px)`;
          }
        });

        const endSwipe = () => {
          if (locked === 'x') {
            swipeWrap.classList.remove('swiping');
            if (curOffset < -38) {
              btn.style.transform = 'translateX(-80px)';
              btn.dataset.open = '1';
              openSwipeRow = btn;
            } else {
              btn.style.transform = '';
              btn.dataset.open = '0';
              if (openSwipeRow === btn) openSwipeRow = null;
            }
          }
          sx = 0; sy = 0; locked = null;
        };

        btn.addEventListener('pointerup', endSwipe);
        btn.addEventListener('pointercancel', endSwipe);
      }

      btn.addEventListener('click', () => {
        if (movedHoriz) { movedHoriz = false; return; }
        if (btn.dataset.open === '1') { closeOpenSwipe(); return; }
        closeOpenSwipe();
        const rec = enrichedList.find((r) => r.id === btn.dataset.id);
        if (!rec) return;
        if (ui.readOnly) openReadOnlyDetailSheet(rec);
        else openRecordSheet(rec.type, rec);
      });
    });
  }

  function switchTab(tabName) {
    ui.activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `view-${tabName}`));
    const tabs = Array.from(document.querySelectorAll('.tab-item'));
    const idx = Math.max(0, tabs.findIndex((b) => b.dataset.tab === tabName));
    tabs.forEach((b, i) => b.classList.toggle('active', i === idx));
    const pill = $('tabActivePill');
    if (pill) pill.style.transform = `translateX(${idx * 100}%)`;
    const activeView = $(`view-${tabName}`);
    if (activeView) $('navCompactTitle').textContent = activeView.dataset.title || '总账';
    const appShell = $('app');
    if (appShell) appShell.scrollTo({ top: 0, behavior: 'instant' });
    renderAll();
  }

  // =========================================================================
  // Sheets & Fluid Drag Physics + iOS Modal Depth Interpolation
  // =========================================================================
  function openSheet(sheetEl) {
    sheetEl.style.transform = '';
    const backdrop = $('sheetBackdrop');
    backdrop.style.opacity = '';
    backdrop.classList.add('open');
    sheetEl.classList.add('open');
    sheetEl.setAttribute('aria-hidden', 'false');
    const appShell = $('app');
    appShell.style.transform = '';
    appShell.classList.add('modal-depth-active');
    document.body.style.overflow = 'hidden';
  }

  function closeAllSheets() {
    const backdrop = $('sheetBackdrop');
    backdrop.style.opacity = '';
    backdrop.classList.remove('open');
    document.querySelectorAll('.bottom-sheet').forEach((s) => {
      s.classList.remove('open', 'dragging');
      s.style.transform = '';
      s.setAttribute('aria-hidden', 'true');
    });
    const appShell = $('app');
    appShell.style.transform = '';
    appShell.classList.remove('modal-depth-active');
    document.body.style.overflow = '';
  }

  function attachSheetDragPhysics(sheetEl, grabberEl) {
    let startY = 0, lastY = 0, lastTime = 0, velocity = 0, dragging = false;
    const backdrop = $('sheetBackdrop');
    const appShell = $('app');

    grabberEl.addEventListener('pointerdown', (e) => {
      dragging = true;
      startY = lastY = e.clientY;
      lastTime = performance.now();
      velocity = 0;
      sheetEl.classList.add('dragging');
      appShell.style.transition = 'none';
      backdrop.style.transition = 'none';
      grabberEl.setPointerCapture(e.pointerId);
    });
    grabberEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const now = performance.now();
      const dy = Math.max(0, e.clientY - startY);
      velocity = (e.clientY - lastY) / Math.max(1, now - lastTime);
      lastY = e.clientY;
      lastTime = now;
      sheetEl.style.transform = `translate(-50%, ${dy}px)`;

      // Continuous interpolation for backdrop & modal depth
      const progress = Math.min(1, dy / 380);
      const scale = 0.955 + progress * 0.045;
      const ty = 8 * (1 - progress);
      appShell.style.transform = `scale(${scale.toFixed(4)}) translateY(${ty.toFixed(1)}px)`;
      backdrop.style.opacity = String((1 - progress * 0.85).toFixed(3));
    });
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      sheetEl.classList.remove('dragging');
      appShell.style.transition = '';
      backdrop.style.transition = '';
      if (Math.max(0, e.clientY - startY) > 110 || velocity > 0.55) {
        closeAllSheets();
      } else {
        sheetEl.style.transform = '';
        appShell.style.transform = '';
        backdrop.style.opacity = '';
      }
    };
    grabberEl.addEventListener('pointerup', endDrag);
    grabberEl.addEventListener('pointercancel', endDrag);
  }

  // Record Form Sheet
  function openRecordSheet(type = 'expense', editRecord = null) {
    ui.editingId = editRecord ? editRecord.id : null;
    ui.formType = editRecord ? editRecord.type : type;
    ui.formCategory = editRecord && editRecord.category ? editRecord.category : (state.categories[0] || '其他支出');
    ui.formMethod = editRecord && editRecord.method ? editRecord.method : '微信';

    $('fieldAmount').value = editRecord ? formatPlainNumber(editRecord.amountCents) : '';
    $('fieldDate').value = editRecord ? editRecord.date : todayStr();
    $('fieldNote').value = editRecord ? (editRecord.note || '') : '';
    $('sheetDeleteBtn').classList.toggle('hidden', !editRecord);

    const isFund = ui.formType === 'fund';
    $('sheetTitle').textContent = ui.editingId
      ? (isFund ? '编辑收入记录' : '编辑支出记录')
      : (isFund ? '记一笔老板打款 / 收入' : '记一笔支出');
    $('categoryFieldGroup').classList.toggle('hidden', isFund);
    $('methodLabel').textContent = isFund ? '打款方式' : '支付方式';
    $('noteLabel').textContent = isFund ? '打款/收入说明' : '具体去向说明（支持多行）';
    $('fieldNote').placeholder = isFund
      ? '例如：银行卡备用金打款、老板微信转账...'
      : '例如：云服务充值、办公采购明细...';

    renderCategoryChips();
    syncMethodChips();
    openSheet($('recordSheet'));
    if (!editRecord) setTimeout(() => $('fieldAmount').focus(), 260);
  }

  function renderCategoryChips() {
    const box = $('categoryChips');
    box.innerHTML = state.categories.map((cat) => `
      <button type="button" class="chip ${ui.formCategory === cat ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>
    `).join('');
    box.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.formCategory = btn.dataset.cat;
        renderCategoryChips();
      });
    });
  }

  function syncMethodChips() {
    document.querySelectorAll('#methodChips .chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.method === ui.formMethod);
    });
  }

  function saveRecordFromSheet() {
    const rawVal = $('fieldAmount').value.trim();
    const amountCents = toCents(rawVal);
    if (rawVal === '' || !Number.isFinite(parseFloat(rawVal)) || amountCents < 0) {
      showToast('请输入有效的金额');
      return;
    }
    if (ui.formType === 'fund' && amountCents <= 0) {
      showToast('收入金额需大于 0');
      return;
    }
    const date = $('fieldDate').value || todayStr();
    const note = $('fieldNote').value.trim();
    if (ui.formType === 'expense' && !note) {
      showToast('请写明具体支出说明');
      $('fieldNote').focus();
      return;
    }

    const records = state.currentCycle.records;
    const recordData = {
      id: ui.editingId || `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: ui.formType,
      amountCents,
      category: ui.formType === 'fund' ? '老板打款' : ui.formCategory,
      method: ui.formMethod,
      date,
      note,
      createdAt: ui.editingId ? (records.find((r) => r.id === ui.editingId)?.createdAt || Date.now()) : Date.now()
    };

    if (ui.editingId) {
      const idx = records.findIndex((r) => r.id === ui.editingId);
      if (idx >= 0) records[idx] = recordData;
      showToast('记录已更新，总账已实时重算');
    } else {
      records.push(recordData);
      showToast(ui.formType === 'fund' ? '收入已入账，备用金总额已更新' : '支出已记录，剩余备用金已扣减');
    }

    saveLocalState();
    closeAllSheets();
    renderAll();
  }

  // Cycle Edit & Close Cycle
  function openCycleEditSheet() {
    if (ui.readOnly) return;
    $('cycleStartInput').value = state.currentCycle.startDate;
    $('cycleEndInput').value = state.currentCycle.endDate;
    $('cycleOpeningInput').value = formatPlainNumber(state.currentCycle.openingBalanceCents);
    openSheet($('cycleEditSheet'));
  }

  function saveCycleEdit() {
    state.currentCycle.startDate = $('cycleStartInput').value || todayStr();
    state.currentCycle.endDate = $('cycleEndInput').value || addOneMonth(state.currentCycle.startDate);
    state.currentCycle.openingBalanceCents = toCents($('cycleOpeningInput').value);
    saveLocalState();
    closeAllSheets();
    renderAll();
    showToast('周期设置已保存');
  }

  function openCloseCycleSheet() {
    const cycle = state.currentCycle;
    const m = computeCycleMetrics(cycle);

    $('closeSummaryCard').innerHTML = `
      <div class="close-summary-hero">
        <span>本周期扎账结余（自动转入下期）</span>
        <strong class="tabular ${m.remaining < 0 ? 'text-red' : 'text-green'}">${formatMoney(m.remaining)}</strong>
      </div>
      <div class="close-summary-rows">
        <div class="close-summary-row"><span>记账周期</span><strong class="tabular">${escapeHtml(cycle.startDate)} 至 ${escapeHtml(cycle.endDate)}</strong></div>
        <div class="close-summary-row"><span>备用金总额</span><strong class="tabular">${formatMoney(m.totalAvailable)}</strong></div>
        <div class="close-summary-row"><span>本期总支出（${m.expenseCount}笔）</span><strong class="text-red tabular">-${formatMoney(m.totalExpense)}</strong></div>
      </div>
    `;

    $('closeTitleInput').value = `${shortDate(cycle.startDate)} - ${shortDate(cycle.endDate)} 周期`;
    const nextStart = cycle.endDate || todayStr();
    $('nextCycleStartInput').value = nextStart;
    $('nextCycleEndInput').value = addOneMonth(nextStart);
    openSheet($('closeCycleSheet'));
  }

  function confirmCloseCycle() {
    const cycle = state.currentCycle;
    const m = computeCycleMetrics(cycle);
    const title = $('closeTitleInput').value.trim() || `${cycle.startDate} 至 ${cycle.endDate}`;
    const nextStart = $('nextCycleStartInput').value || todayStr();
    const nextEnd = $('nextCycleEndInput').value || addOneMonth(nextStart);

    state.archivedCycles.unshift({
      id: `arch_${Date.now()}`,
      title,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
      closedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      openingBalanceCents: m.opening,
      totalFundCents: m.totalFund,
      totalExpenseCents: m.totalExpense,
      closingBalanceCents: m.remaining,
      records: JSON.parse(JSON.stringify(cycle.records))
    });

    state.currentCycle = {
      startDate: nextStart,
      endDate: nextEnd,
      openingBalanceCents: m.remaining,
      records: []
    };
    ui.expenseCategoryFilter = 'all';

    saveLocalState();
    closeAllSheets();
    renderAll();
    showToast(`已扎账！结余 ${formatMoney(m.remaining)} 已结转下期`);
  }

  // History Detail & Single Record Detail
  function openHistoryDetailSheet(arch) {
    $('historyDetailTitle').textContent = arch.title;
    const enriched = getEnrichedCycleRecords(arch);
    const catStats = getCategoryStats(arch.records);

    $('historyDetailBody').innerHTML = `
      <div class="close-summary-card">
        <div class="close-summary-hero">
          <span>本期扎账结余</span>
          <strong class="tabular ${arch.closingBalanceCents < 0 ? 'text-red' : 'text-green'}">${formatMoney(arch.closingBalanceCents)}</strong>
        </div>
        <div class="close-summary-rows">
          <div class="close-summary-row"><span>周期范围</span><strong class="tabular">${escapeHtml(arch.startDate)} 至 ${escapeHtml(arch.endDate)}</strong></div>
          <div class="close-summary-row"><span>备用金总额</span><strong class="tabular">${formatMoney((arch.openingBalanceCents || 0) + (arch.totalFundCents || 0))}</strong></div>
          <div class="close-summary-row"><span>本期总支出</span><strong class="text-red tabular">-${formatMoney(arch.totalExpenseCents || 0)}</strong></div>
        </div>
      </div>

      <div class="history-detail-actions">
        <button type="button" class="ios-btn ios-btn-primary" id="histExportXlsBtn">导出本期 Excel</button>
        <button type="button" class="ios-btn ios-btn-secondary" id="histCopyTextBtn">复制微信摘要</button>
      </div>

      ${catStats.length ? `
        <div class="section-block">
          <div class="section-header"><h3 class="section-title">支出去了哪里</h3></div>
          <div class="inset-card">${catStats.map((c) => renderCategoryRowHtml(c)).join('')}</div>
        </div>
      ` : ''}

      <div class="section-block">
        <div class="section-header"><h3 class="section-title">本期全部明细（${enriched.length}笔）</h3></div>
        <div class="inset-card list-group" id="histDetailRecordList">
          ${enriched.length ? enriched.map((r) => renderRecordRowHtml(r, false)).join('') : '<div class="empty-list-placeholder">无明细</div>'}
        </div>
      </div>
    `;

    $('histExportXlsBtn').addEventListener('click', () => exportCycleToExcel(arch, arch.title));
    $('histCopyTextBtn').addEventListener('click', () => copyCycleWeChatSummary(arch, arch.title));
    $('histDetailRecordList').querySelectorAll('.record-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = enriched.find((r) => r.id === btn.dataset.id);
        if (rec) openReadOnlyDetailSheet(rec);
      });
    });

    openSheet($('historyDetailSheet'));
  }

  function openReadOnlyDetailSheet(rec) {
    const isFund = rec.type === 'fund';
    $('detailSheetTitle').textContent = isFund ? '收入明细详情' : '支出明细详情';
    const amtStr = isFund ? `+${formatMoney(rec.amountCents)}` : `-${formatMoney(rec.amountCents)}`;
    $('detailSheetBody').innerHTML = `
      <div class="detail-amount-hero">
        <div class="detail-amount-label">${escapeHtml(isFund ? '老板打款 / 收入' : rec.category)}</div>
        <div class="detail-amount-val tabular ${isFund ? 'text-green' : 'text-primary'}">${amtStr}</div>
      </div>
      <div class="inset-card form-group">
        <div class="form-row"><label>发生日期</label><span class="tabular">${escapeHtml(rec.date)}</span></div>
        <div class="form-row"><label>${isFund ? '打款方式' : '支付方式'}</label><span>${escapeHtml(rec.method || '微信')}</span></div>
        <div class="form-row"><label>变动后剩余</label><span class="tabular">${formatMoney(rec.balanceAfterCents)}</span></div>
        <div class="form-row form-row-col">
          <label>${isFund ? '收入备注' : '具体去向说明'}</label>
          <pre class="detail-note-pre">${escapeHtml(rec.note || '无备注')}</pre>
        </div>
      </div>
    `;
    openSheet($('detailSheet'));
  }

  // =========================================================================
  // Export & Share
  // =========================================================================
  function getSelectedExportCycle() {
    const val = $('exportCycleSelect').value || 'current';
    if (val === 'current') {
      return { cycle: state.currentCycle, label: `当前周期_${state.currentCycle.startDate}至${state.currentCycle.endDate}` };
    }
    const arch = (state.archivedCycles || []).find((a) => a.id === val);
    return arch ? { cycle: arch, label: arch.title } : { cycle: state.currentCycle, label: '当前周期' };
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCycleToExcel(cycle, label) {
    const m = computeCycleMetrics(cycle);
    const rows = getEnrichedCycleRecords(cycle).reverse();
    const catStats = getCategoryStats(cycle.records);

    const tableRows = rows.map((r, i) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td style="text-align:center;">${escapeHtml(r.date)}</td>
        <td style="text-align:center;color:${r.type === 'fund' ? '#1E8E3E' : '#D93025'};font-weight:bold;">${r.type === 'fund' ? '收入' : '支出'}</td>
        <td>${escapeHtml(r.type === 'fund' ? '老板打款' : r.category)}</td>
        <td style="text-align:center;">${escapeHtml(r.method || '微信')}</td>
        <td style="text-align:right;">${r.type === 'fund' ? formatPlainNumber(r.amountCents) : ''}</td>
        <td style="text-align:right;">${r.type === 'expense' ? formatPlainNumber(r.amountCents) : ''}</td>
        <td style="text-align:right;font-weight:bold;">${formatPlainNumber(r.balanceAfterCents)}</td>
        <td>${escapeHtml(r.note || '').replace(/\n/g, '<br/>')}</td>
      </tr>
    `).join('');

    const catRows = catStats.map((c) => `
      <tr>
        <td colspan="3">${escapeHtml(c.category)}</td>
        <td style="text-align:center;">${c.count} 笔</td>
        <td style="text-align:right;">${formatPlainNumber(c.amountCents)}</td>
        <td style="text-align:right;">${c.pct}%</td>
        <td colspan="3"></td>
      </tr>
    `).join('');

    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head>
        <meta charset="UTF-8" />
        <style>
          body { font-family: "Microsoft YaHei", Arial, sans-serif; font-size: 11pt; }
          table { border-collapse: collapse; width: 100%; }
          th, td { border: 1px solid #D1D1D6; padding: 6px 10px; vertical-align: middle; }
          th { background: #F2F2F7; font-weight: bold; }
          .title { font-size: 15pt; font-weight: bold; background: #007AFF; color: #FFFFFF; text-align: center; padding: 10px; }
          .summary-label { background: #F8F8FA; font-weight: bold; }
        </style>
      </head>
      <body>
        <table>
          <tr><td colspan="9" class="title">${escapeHtml(state.ledgerName)} — ${escapeHtml(label)}</td></tr>
          <tr>
            <td colspan="2" class="summary-label">备用金总额（元）</td>
            <td style="text-align:right;font-weight:bold;color:#1E8E3E;">${formatPlainNumber(m.totalAvailable)}</td>
            <td colspan="2" class="summary-label">本期总支出（元）</td>
            <td style="text-align:right;font-weight:bold;color:#D93025;">${formatPlainNumber(m.totalExpense)}</td>
            <td colspan="2" class="summary-label">剩余备用金（元）</td>
            <td style="text-align:right;font-weight:bold;color:#007AFF;">${formatPlainNumber(m.remaining)}</td>
          </tr>
          <tr><td colspan="9"></td></tr>
          <tr>
            <th>序号</th><th>日期</th><th>类型</th><th>用途分类</th><th>方式</th>
            <th>收入(元)</th><th>支出(元)</th><th>变动后结余(元)</th><th>具体去向说明</th>
          </tr>
          ${tableRows || '<tr><td colspan="9" style="text-align:center;">无明细</td></tr>'}
          <tr><td colspan="9"></td></tr>
          <tr><th colspan="9" style="text-align:left;">支出构成汇总</th></tr>
          <tr><th colspan="3">支出分类</th><th>笔数</th><th>金额(元)</th><th>占比</th><th colspan="3">说明</th></tr>
          ${catRows || '<tr><td colspan="9">无支出</td></tr>'}
        </table>
      </body>
      </html>
    `;

    downloadFile(`${state.ledgerName}_${label}.xls`, '\uFEFF' + html, 'application/vnd.ms-excel;charset=utf-8');
    showToast('已导出 Excel 对账单 (.xls)');
  }

  function exportCycleToCsv(cycle, label) {
    const m = computeCycleMetrics(cycle);
    const rows = getEnrichedCycleRecords(cycle).reverse();
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

    const lines = [
      [csvEsc(`${state.ledgerName} - ${label}`)],
      ['备用金总额(元)', formatPlainNumber(m.totalAvailable), '本期支出(元)', formatPlainNumber(m.totalExpense), '剩余备用金(元)', formatPlainNumber(m.remaining)],
      [],
      ['序号', '日期', '类型', '用途分类', '方式', '收入(元)', '支出(元)', '变动后结余(元)', '具体去向说明'],
      ...rows.map((r, i) => [
        i + 1, r.date, r.type === 'fund' ? '收入' : '支出',
        r.type === 'fund' ? '老板打款' : r.category, r.method || '微信',
        r.type === 'fund' ? formatPlainNumber(r.amountCents) : '',
        r.type === 'expense' ? formatPlainNumber(r.amountCents) : '',
        formatPlainNumber(r.balanceAfterCents), r.note || ''
      ].map(csvEsc))
    ];

    downloadFile(`${state.ledgerName}_${label}.csv`, '\uFEFF' + lines.map((l) => l.join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    showToast('已导出 CSV 表格 (.csv)');
  }

  function copyCycleWeChatSummary(cycle, label) {
    const m = computeCycleMetrics(cycle);
    const catStats = getCategoryStats(cycle.records);
    const catLines = catStats.length
      ? catStats.map((c) => `  · ${c.category}：${formatMoney(c.amountCents)}（${c.pct}%，${c.count}笔）`).join('\n')
      : '  · 暂无支出';

    const text = [
      `【${state.ledgerName} · ${label}】`,
      `备用金总额：${formatMoney(m.totalAvailable)}`,
      `本期总支出：${formatMoney(m.totalExpense)}`,
      `目前剩余备用金：${formatMoney(m.remaining)}`,
      `————————————`,
      `支出去了哪里：`,
      catLines
    ].join('\n');

    copyText(text, '已复制文字对账摘要');
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return;
      }
    } catch (_) {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg);
    } catch (_) {
      showToast('复制失败，请手动复制');
    }
    document.body.removeChild(ta);
  }

  function enterBossPreview() {
    ui.backupStateBeforePreview = JSON.parse(JSON.stringify(state));
    ui.readOnly = true;
    ui.isPreviewMode = true;
    ui.bossSnapshotAt = new Date().toLocaleString('zh-CN', { hour12: false });
    closeAllSheets();
    switchTab('overview');
    showToast('已进入老板只读预览');
  }

  function exitBossPreview() {
    if (ui.backupStateBeforePreview) {
      state = ui.backupStateBeforePreview;
      ui.backupStateBeforePreview = null;
    }
    ui.readOnly = false;
    ui.isPreviewMode = false;
    ui.bossSnapshotAt = null;
    renderAll();
    showToast('已返回编辑模式');
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  function bindEvents() {
    const appShell = $('app');
    const navBar = $('navBar');
    const compactTitle = $('navCompactTitle');
    appShell.addEventListener('scroll', () => {
      const y = appShell.scrollTop;
      const p = Math.min(1, Math.max(0, (y - 16) / 36));
      compactTitle.style.opacity = String(p.toFixed(3));
      compactTitle.style.transform = `translateY(${((1 - p) * 5).toFixed(2)}px)`;
      navBar.classList.toggle('scrolled', p > 0.35);
      closeOpenSwipe();
    }, { passive: true });

    $('themeToggleBtn').addEventListener('click', () => {
      applyTheme((document.documentElement.getAttribute('data-theme') || 'light') === 'dark' ? 'light' : 'dark');
    });

    $('openToolsBtn').addEventListener('click', () => {
      renderToolsDrawer();
      openSheet($('toolsSheet'));
    });

    document.querySelectorAll('.tab-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Overview Tab
    $('editCycleBtn').addEventListener('click', openCycleEditSheet);
    $('openingBalanceCard').addEventListener('click', openCycleEditSheet);
    $('goToExpenseTabBtn').addEventListener('click', () => {
      ui.expenseCategoryFilter = 'all';
      switchTab('expense');
    });
    $('btnOpenCloseCycle').addEventListener('click', openCloseCycleSheet);

    // Expense & Income Tab CTAs
    $('btnAddExpense').addEventListener('click', () => openRecordSheet('expense'));
    $('btnAddIncome').addEventListener('click', () => openRecordSheet('fund'));
    $('clearExpenseFilterBtn').addEventListener('click', () => {
      ui.expenseCategoryFilter = 'all';
      renderExpenseTab();
    });

    // Record Sheet
    $('sheetBackdrop').addEventListener('click', closeAllSheets);
    $('sheetCancelBtn').addEventListener('click', closeAllSheets);
    $('sheetSaveBtn').addEventListener('click', saveRecordFromSheet);
    $('sheetDeleteBtn').addEventListener('click', () => {
      if (!ui.editingId) return;
      if (!confirm('确定删除这条记录吗？删除后备用金余额将实时重算。')) return;
      state.currentCycle.records = state.currentCycle.records.filter((r) => r.id !== ui.editingId);
      saveLocalState();
      closeAllSheets();
      renderAll();
      showToast('已删除并重算余额');
    });

    document.querySelectorAll('#methodChips .chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.formMethod = btn.dataset.method;
        syncMethodChips();
      });
    });

    $('quickAddCatBtn').addEventListener('click', () => {
      const name = prompt('请输入新的支出分类名称：');
      if (!name || !name.trim()) return;
      const clean = name.trim().slice(0, 12);
      if (!state.categories.includes(clean)) {
        state.categories.push(clean);
        saveLocalState();
      }
      ui.formCategory = clean;
      renderCategoryChips();
      showToast(`已新增分类「${clean}」`);
    });

    // Other Sheet Close/Save
    $('toolsCloseBtn').addEventListener('click', closeAllSheets);
    $('cycleEditCancelBtn').addEventListener('click', closeAllSheets);
    $('cycleEditSaveBtn').addEventListener('click', saveCycleEdit);
    $('closeCycleCancelBtn').addEventListener('click', closeAllSheets);
    $('confirmCloseCycleBtn').addEventListener('click', confirmCloseCycle);
    $('historyDetailCloseBtn').addEventListener('click', closeAllSheets);
    $('detailSheetCloseBtn').addEventListener('click', closeAllSheets);

    // Drag physics
    attachSheetDragPhysics($('recordSheet'), $('sheetGrabberZone'));
    attachSheetDragPhysics($('toolsSheet'), $('toolsGrabber'));
    attachSheetDragPhysics($('cycleEditSheet'), $('cycleEditGrabber'));
    attachSheetDragPhysics($('closeCycleSheet'), $('closeCycleGrabber'));
    attachSheetDragPhysics($('historyDetailSheet'), $('historyDetailGrabber'));
    attachSheetDragPhysics($('detailSheet'), $('detailSheetGrabberZone'));

    // Tools Drawer Actions
    $('exportExcelBtn').addEventListener('click', () => {
      const { cycle, label } = getSelectedExportCycle();
      exportCycleToExcel(cycle, label);
    });
    $('exportCsvBtn').addEventListener('click', () => {
      const { cycle, label } = getSelectedExportCycle();
      exportCycleToCsv(cycle, label);
    });
    $('copySummaryTextBtn').addEventListener('click', () => {
      const { cycle, label } = getSelectedExportCycle();
      copyCycleWeChatSummary(cycle, label);
    });
    $('copyBossLinkBtn').addEventListener('click', () => {
      copyText(`${window.location.href.split('#')[0]}#boss=${encodeBossPayload()}`, '已复制老板只读链接！');
    });
    $('previewBossViewBtn').addEventListener('click', enterBossPreview);
    $('exitPreviewBtn').addEventListener('click', exitBossPreview);

    $('backupJsonBtn').addEventListener('click', () => {
      downloadFile(`${state.ledgerName}_备份_${todayStr()}.json`, JSON.stringify(state, null, 2), 'application/json;charset=utf-8');
      showToast('已导出 JSON 备份');
    });

    $('restoreJsonInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || !parsed.currentCycle || !Array.isArray(parsed.currentCycle.records)) throw new Error('invalid');
          state = parsed;
          saveLocalState();
          renderAll();
          showToast('备份恢复成功');
        } catch (_) {
          showToast('备份文件格式无效');
        }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    $('resetDefaultDataBtn').addEventListener('click', () => {
      if (!confirm('确定重置为初始账本数据吗？')) return;
      state = createDefaultState();
      saveLocalState();
      closeAllSheets();
      renderAll();
      showToast('已重置为初始账本数据');
    });
  }

  function init() {
    initTheme();
    if (!tryLoadBossHash()) loadLocalState();
    bindEvents();
    renderAll();
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
