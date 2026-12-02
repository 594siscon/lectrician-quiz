// 電工技能測試刷題工具 - 核心業務邏輯
(function() {
  const SUBJECTS = {
    'mid_maintenance_electrician': {
      id: 'mid_maintenance_electrician',
      name: '中級維修電工',
      badge: '924 題 · 2026 最新版',
      getData: () => window.RAW_QUESTION_DATA,
      file: 'data/mid_maintenance_electrician.json'
    },
    'junior_maintenance_electrician': {
      id: 'junior_maintenance_electrician',
      name: '初級維修電工',
      badge: '610 題 · 完整官方題庫',
      getData: () => window.RAW_JUNIOR_ELECTRICIAN_DATA,
      file: 'data/junior_maintenance_electrician.json'
    },
    'junior_equipment_installer': {
      id: 'junior_equipment_installer',
      name: '初級電氣設備安裝工',
      badge: '328 題 · 完整官方題庫',
      getData: () => window.RAW_EQUIPMENT_INSTALLER_DATA,
      file: 'data/junior_equipment_installer.json'
    }
  };

  // 核心狀態
  const state = {
    currentSubject: localStorage.getItem('elec_current_subject') || 'mid_maintenance_electrician',
    allQuestions: [],
    categories: [],
    
    // 篩選與模式
    currentMode: 'practice', // 'practice' | 'shuffle' | 'exam' | 'mistakes' | 'bookmarks' | 'search'
    selectedCategory: 'all',
    selectedType: 'all', // 'all' | 'tf' | 'mc'
    onlyUndone: false,
    searchKeyword: '',
    
    // 當前模式題目列表與索引
    activeQuestions: [],
    currentIndex: 0,
    shuffleOrderIds: null,
    
    // 模擬考試狀態
    exam: {
      active: false,
      totalQuestions: 60, // 20 是非 + 40 選擇
      durationSeconds: 3600, // 60分鐘
      remainingSeconds: 3600,
      timerId: null,
      submitted: false,
      viewingScoreCard: false,
      viewingHistoryId: null,
      answers: {}, // { [index]: optionKey }
      result: null
    },
    
    // 持久化資料 (LocalStorage)
    history: {}, // { [id]: { answer, isCorrect, count } }
    mistakes: {}, // { [id]: count }
    bookmarks: new Set(), // Set of id
    notes: {}, // { [id]: string }
    examHistory: [], // Array of submitted mock exam records
    
    // 設定
    settings: {
      autoNext: true,
      autoNextDelay: 800,
      darkMode: false
    },
    
    // UI 控制
    showAnswerSheet: false,
    sheetFilter: 'all', // 'all' | 'done' | 'undone' | 'wrong'
    showImageModal: false,
    modalImageUrl: '',
    showSettingsModal: false,
    showExamModal: false
  };

  // 安全跳脫 HTML 特殊字元，防止題目與選項中含 <, >, & 被解析為 HTML 標籤（如 <U 被解析為 <u> 底線標籤）
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 載入當前科目題庫資料
  function loadSubjectData(subjId) {
    const safeSubjId = SUBJECTS[subjId] ? subjId : 'mid_maintenance_electrician';
    state.currentSubject = safeSubjId;
    localStorage.setItem('elec_current_subject', safeSubjId);
    
    const subj = SUBJECTS[safeSubjId];
    if (!subj) return;
    
    // 更新科目下拉框與徽章
    const sel = document.getElementById('subject-selector');
    if (sel) sel.value = safeSubjId;
    const badge = document.getElementById('subject-badge');
    if (badge) badge.innerText = subj.badge;
    
    let raw = subj.getData();
    if (raw) {
      setupApp(raw);
    } else {
      fetch(subj.file)
        .then(res => res.json())
        .then(data => setupApp(data))
        .catch(err => alert("無法載入題庫檔案：" + subj.file));
    }
  }

  function initData() {
    loadSubjectData(state.currentSubject);
  }

  function getViewStateKey(subjId = state.currentSubject) {
    return `elec_${subjId}_view_state`;
  }

  function readSavedViewState(subjId = state.currentSubject) {
    try {
      const raw = localStorage.getItem(getViewStateKey(subjId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch (e) {
      console.error("Error reading view state:", e);
      return null;
    }
  }

  function syncFilterControlsUI() {
    const subjSel = document.getElementById('subject-selector');
    if (subjSel) subjSel.value = state.currentSubject;

    const catSel = document.getElementById('category-filter');
    if (catSel) {
      catSel.value = state.selectedCategory;
      if (catSel.value !== state.selectedCategory) {
        state.selectedCategory = 'all';
        catSel.value = 'all';
      }
    }

    document.querySelectorAll('.type-filter-btn').forEach(btn => {
      btn.className = btn.dataset.type === state.selectedType
        ? "type-filter-btn px-2.5 py-1 text-xs font-semibold rounded-md bg-blue-600 text-white whitespace-nowrap transition"
        : "type-filter-btn px-2.5 py-1 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap transition";
    });

    const undoneToggle = document.getElementById('only-undone-toggle');
    if (undoneToggle) undoneToggle.checked = Boolean(state.onlyUndone);

    const searchInput = document.getElementById('search-input');
    if (searchInput && searchInput.value !== state.searchKeyword) {
      searchInput.value = state.searchKeyword;
    }
    const clearSearchBtn = document.getElementById('clear-search-btn');
    if (clearSearchBtn) {
      clearSearchBtn.classList.toggle('hidden', !state.searchKeyword.length);
    }
  }

  function getExamHistoryKey(subjId = state.currentSubject) {
    return `elec_${subjId}_exam_history`;
  }

  function loadExamHistory(subjId = state.currentSubject) {
    try {
      const raw = localStorage.getItem(getExamHistoryKey(subjId));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter(item => item && item.id && Array.isArray(item.questionIds) && item.result)
        : [];
    } catch (e) {
      console.error("Error loading exam history:", e);
      return [];
    }
  }

  function saveExamHistory(list, subjId = state.currentSubject) {
    try {
      const sanitized = (Array.isArray(list) ? list : []).slice(0, 50);
      localStorage.setItem(getExamHistoryKey(subjId), JSON.stringify(sanitized));
      if (subjId === state.currentSubject) {
        state.examHistory = sanitized;
      }
    } catch (e) {
      console.error("Error saving exam history:", e);
    }
  }

  function addExamHistoryRecord(record, subjId = state.currentSubject) {
    const existing = loadExamHistory(subjId).filter(item => item.id !== record.id);
    const updated = [record, ...existing]
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .slice(0, 50);
    saveExamHistory(updated, subjId);
    return updated;
  }

  function getExamRecordById(examId) {
    if (!examId) return null;
    return (state.examHistory || []).find(item => item.id === examId) || null;
  }

  function formatExamDateTime(ts) {
    const d = new Date(Number(ts) || Date.now());
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getExamQuestionsFromRecord(record) {
    if (!record || !Array.isArray(record.questionIds)) return [];
    const qMap = new Map(state.allQuestions.map(q => [q.id, q]));
    return record.questionIds.map(id => qMap.get(id)).filter(Boolean);
  }

  function openHistoryExamReview(examId, options = {}) {
    const record = getExamRecordById(examId);
    if (!record) return false;
    const questions = getExamQuestionsFromRecord(record);
    if (questions.length === 0) return false;

    // 若原本正在進行模擬考試（未交卷），先暫停保存以免遺失
    if (state.currentMode === 'exam' && state.exam.active && !state.exam.submitted) {
      pauseExamState();
    }
    if (state.exam.timerId) {
      clearInterval(state.exam.timerId);
      state.exam.timerId = null;
    }

    const targetIndex = (typeof options.questionIndex === 'number' && !isNaN(options.questionIndex))
      ? Math.min(Math.max(0, Math.floor(options.questionIndex)), questions.length - 1)
      : 0;

    state.currentMode = 'exam';
    state.activeQuestions = questions;
    state.currentIndex = targetIndex;
    state.exam.active = false;
    state.exam.submitted = true;
    state.exam.totalQuestions = questions.length;
    state.exam.durationSeconds = Number(record.durationSeconds) || 3600;
    state.exam.remainingSeconds = Math.max(0, state.exam.durationSeconds - (Number(record.result?.usedTimeSeconds) || 0));
    state.exam.answers = (record.answers && typeof record.answers === 'object') ? Object.assign({}, record.answers) : {};
    state.exam.result = record.result ? Object.assign({}, record.result) : null;
    state.exam.viewingHistoryId = record.id;
    state.exam.viewingScoreCard = Boolean(options.showScoreCard);
    if (typeof options.openAnswerSheet === 'boolean') {
      state.showAnswerSheet = options.openAnswerSheet;
    }

    saveViewState();
    return true;
  }

  function saveViewState() {
    try {
      const pfx = `elec_${state.currentSubject}_`;
      const isExamReview = (state.currentMode === 'exam' && state.exam.submitted && state.exam.viewingHistoryId);
      const currentQ = getCurrentQuestion();
      const payload = {
        currentMode: isExamReview ? 'exam' : state.currentMode,
        selectedCategory: state.selectedCategory,
        selectedType: state.selectedType,
        onlyUndone: Boolean(state.onlyUndone),
        searchKeyword: state.searchKeyword || '',
        currentIndex: state.currentIndex,
        currentQuestionId: currentQ ? currentQ.id : null,
        shuffleOrderIds: (state.currentMode === 'shuffle' && Array.isArray(state.shuffleOrderIds))
          ? state.shuffleOrderIds
          : null,
        reviewExamId: isExamReview ? state.exam.viewingHistoryId : null,
        viewingScoreCard: isExamReview ? Boolean(state.exam.viewingScoreCard) : false,
        showAnswerSheet: Boolean(state.showAnswerSheet),
        sheetFilter: state.sheetFilter || 'all',
        scrollY: Math.max(0, Math.round(window.scrollY || 0)),
        updatedAt: Date.now()
      };
      localStorage.setItem(getViewStateKey(), JSON.stringify(payload));
      if (state.currentMode === 'practice' && currentQ) {
        localStorage.setItem(`${pfx}last_qid`, currentQ.id);
      }
    } catch (e) {
      console.error("Error saving view state:", e);
    }
  }

  function restoreViewState() {
    const saved = readSavedViewState();
    state.exam.active = false;
    state.exam.submitted = false;
    state.exam.result = null;
    state.exam.viewingScoreCard = false;
    state.exam.viewingHistoryId = null;

    if (!saved) {
      state.currentMode = 'practice';
      state.selectedCategory = 'all';
      state.selectedType = 'all';
      state.onlyUndone = false;
      state.searchKeyword = '';
      state.shuffleOrderIds = null;
      state.showAnswerSheet = false;
      state.sheetFilter = 'all';
      state.currentIndex = 0;
      syncFilterControlsUI();
      updateActiveQuestions({ preserveShuffle: false });
      restoreLastPracticeIndex();
      return;
    }

    state.sheetFilter = ['all', 'done', 'undone', 'wrong'].includes(saved.sheetFilter) ? saved.sheetFilter : 'all';
    state.showAnswerSheet = Boolean(saved.showAnswerSheet);

    // 若上次停留在已交卷的模擬考／歷史模擬考檢討頁面，嘗試還原該場紀錄
    if (saved.currentMode === 'exam' && saved.reviewExamId) {
      if (openHistoryExamReview(saved.reviewExamId, {
        questionIndex: saved.currentIndex,
        showScoreCard: Boolean(saved.viewingScoreCard),
        openAnswerSheet: state.showAnswerSheet
      })) {
        syncFilterControlsUI();
        return;
      }
    }

    const validModes = ['practice', 'shuffle', 'exam_history', 'mistakes', 'bookmarks', 'search'];
    state.currentMode = validModes.includes(saved.currentMode) ? saved.currentMode : 'practice';
    state.selectedCategory = (typeof saved.selectedCategory === 'string') ? saved.selectedCategory : 'all';
    state.selectedType = ['all', 'tf', 'mc'].includes(saved.selectedType) ? saved.selectedType : 'all';
    state.onlyUndone = Boolean(saved.onlyUndone);
    state.searchKeyword = (typeof saved.searchKeyword === 'string') ? saved.searchKeyword : '';

    if (state.currentMode === 'search' && !state.searchKeyword.trim()) {
      state.currentMode = 'practice';
    }

    state.shuffleOrderIds = (state.currentMode === 'shuffle' && Array.isArray(saved.shuffleOrderIds))
      ? saved.shuffleOrderIds
      : null;

    syncFilterControlsUI();
    state.currentIndex = 0;
    updateActiveQuestions({ preserveShuffle: true });

    if (state.activeQuestions.length > 0) {
      let targetIdx = -1;
      if (saved.currentQuestionId) {
        targetIdx = state.activeQuestions.findIndex(q => q.id === saved.currentQuestionId);
      }
      if (targetIdx !== -1) {
        state.currentIndex = targetIdx;
      } else if (typeof saved.currentIndex === 'number' && !isNaN(saved.currentIndex)) {
        state.currentIndex = Math.min(Math.max(0, Math.floor(saved.currentIndex)), state.activeQuestions.length - 1);
      } else {
        restoreLastPracticeIndex();
      }
    } else {
      state.showAnswerSheet = false;
    }
  }

  function setupApp(data) {
    state.allQuestions = data.questions;
    state.categories = data.categories;
    
    // 動態更新章節篩選下拉框
    const catSelect = document.getElementById('category-filter');
    if (catSelect) {
      let optHtml = `<option value="all">全部章節 (${data.total_count} 題)</option>`;
      data.categories.forEach((c, idx) => {
        const cnt = state.allQuestions.filter(q => q.category === c).length;
        optHtml += `<option value="${c}">${idx + 1}. ${c} (${cnt} 題)</option>`;
      });
      catSelect.innerHTML = optHtml;
    }

    // 讀取該科目的 LocalStorage 記錄
    loadUserData();
    
    if (state.settings.darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    
    if (state.exam.timerId) {
      clearInterval(state.exam.timerId);
      state.exam.timerId = null;
    }

    const savedView = readSavedViewState();
    const pendingScrollY = (savedView && typeof savedView.scrollY === 'number') ? savedView.scrollY : 0;

    if (!restoreExamState()) {
      restoreViewState();
    } else {
      syncFilterControlsUI();
      if (savedView) {
        state.sheetFilter = ['all', 'done', 'undone', 'wrong'].includes(savedView.sheetFilter) ? savedView.sheetFilter : 'all';
        state.showAnswerSheet = Boolean(savedView.showAnswerSheet);
      }
    }
    
    render();
    if (pendingScrollY > 0) {
      requestAnimationFrame(() => {
        window.scrollTo(0, pendingScrollY);
      });
    }
    bindEvents();
    bindKeyboardShortcuts();
  }

  // 讀取使用者本機歷史 (按科目隔離)
  function loadUserData() {
    try {
      const pfx = `elec_${state.currentSubject}_`;
      // 相容舊 key
      const savedHist = localStorage.getItem(pfx + 'history') || (state.currentSubject === 'mid_maintenance_electrician' ? localStorage.getItem('elec_history') : null);
      state.history = savedHist ? JSON.parse(savedHist) : {};
      
      const savedMis = localStorage.getItem(pfx + 'mistakes') || (state.currentSubject === 'mid_maintenance_electrician' ? localStorage.getItem('elec_mistakes') : null);
      state.mistakes = savedMis ? JSON.parse(savedMis) : {};
      
      const savedBmk = localStorage.getItem(pfx + 'bookmarks') || (state.currentSubject === 'mid_maintenance_electrician' ? localStorage.getItem('elec_bookmarks') : null);
      state.bookmarks = savedBmk ? new Set(JSON.parse(savedBmk)) : new Set();
      
      const savedNotes = localStorage.getItem(pfx + 'notes') || (state.currentSubject === 'mid_maintenance_electrician' ? localStorage.getItem('elec_notes') : null);
      state.notes = savedNotes ? JSON.parse(savedNotes) : {};

      state.examHistory = loadExamHistory(state.currentSubject);
      
      const savedSet = localStorage.getItem('elec_settings');
      if (savedSet) state.settings = Object.assign(state.settings, JSON.parse(savedSet));
    } catch (e) {
      console.error("Error loading localStorage:", e);
    }
  }

  // 保存使用者本機資料 (按科目隔離)
  function saveUserData() {
    try {
      const pfx = `elec_${state.currentSubject}_`;
      localStorage.setItem(pfx + 'history', JSON.stringify(state.history));
      localStorage.setItem(pfx + 'mistakes', JSON.stringify(state.mistakes));
      localStorage.setItem(pfx + 'bookmarks', JSON.stringify(Array.from(state.bookmarks)));
      localStorage.setItem(pfx + 'notes', JSON.stringify(state.notes));
      localStorage.setItem('elec_settings', JSON.stringify(state.settings));
      saveViewState();

      // 觸發雲端自動同步 (方案 C: 背景防抖上傳)
      if (typeof window.triggerCloudSync === 'function') {
        window.triggerCloudSync();
      }
    } catch (e) {
      console.error("Error saving localStorage:", e);
    }
  }

  // 篩選啟用模式的題目
  function updateActiveQuestions(options = {}) {
    if (state.currentMode === 'exam') return;
    const preserveShuffle = Boolean(options && options.preserveShuffle);
    let list = [...state.allQuestions];
    
    // 模式篩選
    if (state.currentMode === 'mistakes') {
      const mistakeIds = Object.keys(state.mistakes).filter(id => state.mistakes[id] > 0);
      list = list.filter(q => mistakeIds.includes(q.id));
    } else if (state.currentMode === 'bookmarks') {
      list = list.filter(q => state.bookmarks.has(q.id));
    } else if (state.currentMode === 'search') {
      const kw = state.searchKeyword.trim().toLowerCase();
      if (kw) {
        list = list.filter(q => 
          q.question.toLowerCase().includes(kw) || 
          q.options.some(o => o.text.toLowerCase().includes(kw))
        );
      }
    }
    
    // 章節與題型篩選 (在非模擬考試模式下生效)
    if (state.currentMode !== 'exam') {
      if (state.selectedCategory !== 'all') {
        list = list.filter(q => q.category === state.selectedCategory);
      }
      if (state.selectedType !== 'all') {
        list = list.filter(q => q.type === state.selectedType);
      }
      if (state.onlyUndone) {
        list = list.filter(q => !state.history[q.id]);
      }
    }
    
    // 隨機模式打亂順序（刷新頁面或背景同步時保留原洗牌序列）
    if (state.currentMode === 'shuffle') {
      if (preserveShuffle && Array.isArray(state.shuffleOrderIds) && state.shuffleOrderIds.length > 0) {
        const itemMap = new Map(list.map(q => [q.id, q]));
        const ordered = [];
        const usedIds = new Set();
        state.shuffleOrderIds.forEach(id => {
          const item = itemMap.get(id);
          if (item && !usedIds.has(id)) {
            ordered.push(item);
            usedIds.add(id);
          }
        });
        list.forEach(q => {
          if (!usedIds.has(q.id)) ordered.push(q);
        });
        list = ordered;
      } else {
        list = shuffleArray(list);
      }
      state.shuffleOrderIds = list.map(q => q.id);
    } else {
      state.shuffleOrderIds = null;
    }
    
    state.activeQuestions = list;
    if (state.currentIndex >= list.length) {
      state.currentIndex = Math.max(0, list.length - 1);
    }
  }

  function shuffleArray(arr) {
    const clone = [...arr];
    for (let i = clone.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [clone[i], clone[j]] = [clone[j], clone[i]];
    }
    return clone;
  }

  function getCurrentQuestion() {
    if (!state.activeQuestions || state.activeQuestions.length === 0) return null;
    return state.activeQuestions[state.currentIndex];
  }

  function getExamStorageKey(subjId = state.currentSubject) {
    return `elec_${subjId}_active_exam`;
  }

  function formatExamTime(totalSeconds) {
    const safeSec = Math.max(0, Number(totalSeconds) || 0);
    const mins = Math.floor(safeSec / 60);
    const secs = safeSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function readSavedExam(subjId = state.currentSubject) {
    try {
      const raw = localStorage.getItem(getExamStorageKey(subjId));
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || !Array.isArray(saved.questionIds) || saved.questionIds.length === 0) {
        return null;
      }
      if (!saved.active && !saved.paused && !(saved.submitted && saved.result)) {
        return null;
      }
      return saved;
    } catch (e) {
      console.error("Error reading saved exam:", e);
      return null;
    }
  }

  function getUnfinishedExamSummary(subjId = state.currentSubject) {
    const saved = readSavedExam(subjId);
    if (!saved || saved.submitted || (!saved.active && !saved.paused)) return null;
    const answers = (saved.answers && typeof saved.answers === 'object') ? saved.answers : {};
    return {
      total: saved.questionIds.length,
      answeredCount: Object.keys(answers).length,
      remainingSeconds: Math.max(0, Number(saved.remainingSeconds ?? saved.durationSeconds ?? 3600)),
      currentIndex: Math.max(0, Number(saved.currentIndex) || 0)
    };
  }

  // 保存當前模擬考試進度至 LocalStorage，避免重新整理或中途退出後遺失
  function saveExamState(overrides = {}) {
    if (state.currentMode !== 'exam' || !state.activeQuestions || state.activeQuestions.length === 0) {
      return;
    }
    try {
      const payload = Object.assign({
        subject: state.currentSubject,
        questionIds: state.activeQuestions.map(q => q.id),
        currentIndex: state.currentIndex,
        totalQuestions: state.exam.totalQuestions,
        durationSeconds: state.exam.durationSeconds,
        remainingSeconds: state.exam.remainingSeconds,
        active: state.exam.active,
        paused: false,
        submitted: state.exam.submitted,
        answers: state.exam.answers,
        result: state.exam.result,
        updatedAt: Date.now()
      }, overrides);
      localStorage.setItem(getExamStorageKey(), JSON.stringify(payload));
    } catch (e) {
      console.error("Error saving exam state:", e);
    }
  }

  function clearExamState(subjId = state.currentSubject) {
    try {
      localStorage.removeItem(getExamStorageKey(subjId));
    } catch (e) {
      console.error("Error clearing exam state:", e);
    }
  }

  function pauseExamState() {
    if (state.exam.timerId) {
      clearInterval(state.exam.timerId);
      state.exam.timerId = null;
    }
    if (state.currentMode === 'exam' && state.exam.active && !state.exam.submitted) {
      saveExamState({ active: false, paused: true });
      state.exam.active = false;
    }
  }

  function restoreLastPracticeIndex() {
    const savedLastId = localStorage.getItem(`elec_${state.currentSubject}_last_qid`);
    if (savedLastId && state.currentMode === 'practice') {
      const idx = state.activeQuestions.findIndex(q => q.id === savedLastId);
      if (idx !== -1) state.currentIndex = idx;
    }
  }

  function startExamTimer() {
    if (state.exam.timerId) clearInterval(state.exam.timerId);
    state.exam.timerId = setInterval(() => {
      if (state.exam.remainingSeconds > 0) {
        state.exam.remainingSeconds--;
        renderTimer();
        saveExamState();
      } else {
        clearInterval(state.exam.timerId);
        state.exam.timerId = null;
        submitExam(true);
      }
    }, 1000);
  }

  function restoreExamState(forceResume = false) {
    const saved = readSavedExam();
    if (!saved) {
      clearExamState();
      return false;
    }
    // 若使用者先前已主動「暫停退出」，重整頁面時維持停留在原本頁面並顯示返回橫幅
    if (!forceResume && saved.paused && !saved.active && !saved.submitted) {
      return false;
    }

    const qMap = new Map(state.allQuestions.map(q => [q.id, q]));
    const restoredQuestions = saved.questionIds.map(id => qMap.get(id)).filter(Boolean);
    if (restoredQuestions.length !== saved.questionIds.length) {
      clearExamState();
      return false;
    }

    const isSubmitted = Boolean(saved.submitted && saved.result);
    if (isSubmitted) {
      // 相容舊版：將仍停留在 active_exam 的已交卷試卷自動轉存至模擬考試歷史記錄
      const legacyId = 'exam_' + (Number(saved.updatedAt) || Date.now());
      const legacyRecord = {
        id: legacyId,
        createdAt: Number(saved.updatedAt) || Date.now(),
        subject: state.currentSubject,
        questionIds: restoredQuestions.map(q => q.id),
        answers: (saved.answers && typeof saved.answers === 'object') ? saved.answers : {},
        durationSeconds: Number(saved.durationSeconds) || 3600,
        result: saved.result
      };
      addExamHistoryRecord(legacyRecord);
      clearExamState();
      return openHistoryExamReview(legacyId, { showScoreCard: true });
    }

    state.currentMode = 'exam';
    state.activeQuestions = restoredQuestions;
    state.currentIndex = Math.min(
      Math.max(0, Number(saved.currentIndex) || 0),
      restoredQuestions.length - 1
    );
    state.exam.totalQuestions = restoredQuestions.length;
    state.exam.durationSeconds = Number(saved.durationSeconds) || 3600;
    state.exam.remainingSeconds = Math.max(0, Number(saved.remainingSeconds ?? state.exam.durationSeconds));
    state.exam.active = true;
    state.exam.submitted = false;
    state.exam.viewingScoreCard = false;
    state.exam.viewingHistoryId = null;
    state.exam.answers = (saved.answers && typeof saved.answers === 'object') ? saved.answers : {};
    state.exam.result = null;

    saveExamState({ active: true, paused: false });
    if (state.exam.remainingSeconds <= 0) {
      submitExam(true);
    } else {
      startExamTimer();
    }
    return true;
  }

  // 啟動模擬考試
  function startExam(customTfCount = 20, customMcCount = 40) {
    const tfList = shuffleArray(state.allQuestions.filter(q => q.type === 'tf')).slice(0, customTfCount);
    const mcList = shuffleArray(state.allQuestions.filter(q => q.type === 'mc')).slice(0, customMcCount);
    
    state.activeQuestions = [...tfList, ...mcList];
    state.currentIndex = 0;
    state.currentMode = 'exam';
    
    state.exam.totalQuestions = state.activeQuestions.length;
    state.exam.active = true;
    state.exam.submitted = false;
    state.exam.viewingScoreCard = false;
    state.exam.viewingHistoryId = null;
    state.exam.answers = {};
    state.exam.result = null;
    state.exam.remainingSeconds = state.exam.durationSeconds;
    
    startExamTimer();
    saveExamState();
    render();
  }

  // 交卷結算
  function submitExam(force = false) {
    if (!force && !confirm("確定要交卷嗎？交卷後將揭曉成績與完整答案解析！")) {
      return;
    }
    
    clearInterval(state.exam.timerId);
    state.exam.timerId = null;
    state.exam.active = false;
    state.exam.submitted = true;
    
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;
    
    state.activeQuestions.forEach((q, idx) => {
      const userAns = state.exam.answers[idx];
      if (!userAns) {
        unansweredCount++;
      } else if (userAns === q.answer) {
        correctCount++;
        // 記錄到歷史
        recordAnswer(q.id, userAns, true);
      } else {
        wrongCount++;
        recordAnswer(q.id, userAns, false);
      }
    });
    
    const totalCount = state.activeQuestions.length;
    const score = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
    state.exam.result = {
      score,
      isPassed: score >= 60,
      correctCount,
      wrongCount,
      unansweredCount,
      total: totalCount,
      usedTimeSeconds: Math.max(0, state.exam.durationSeconds - state.exam.remainingSeconds)
    };

    const nowTs = Date.now();
    const examRecord = {
      id: `exam_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: nowTs,
      subject: state.currentSubject,
      questionIds: state.activeQuestions.map(q => q.id),
      answers: Object.assign({}, state.exam.answers),
      durationSeconds: state.exam.durationSeconds,
      result: Object.assign({}, state.exam.result)
    };
    addExamHistoryRecord(examRecord);
    clearExamState();

    state.exam.viewingHistoryId = examRecord.id;
    state.exam.viewingScoreCard = true;

    saveUserData();
    render();
  }

  // 記錄單題作答結果
  function recordAnswer(qid, selectedKey, isCorrect) {
    state.history[qid] = {
      answer: selectedKey,
      isCorrect: isCorrect,
      timestamp: Date.now()
    };
    
    if (!isCorrect) {
      state.mistakes[qid] = (state.mistakes[qid] || 0) + 1;
    } else {
      // 若答對，在錯題模式下減少錯誤次數
      if (state.mistakes[qid]) {
        state.mistakes[qid]--;
        if (state.mistakes[qid] <= 0) {
          delete state.mistakes[qid];
        }
      }
    }
  }

  // 作答動作
  function answerQuestion(selectedKey) {
    const q = getCurrentQuestion();
    if (!q) return;
    
    // 模擬考試模式
    if (state.currentMode === 'exam') {
      if (state.exam.submitted) return; // 已交卷不可改
      state.exam.answers[state.currentIndex] = selectedKey;
      saveExamState();
      render();
      
      if (state.settings.autoNext && state.currentIndex < state.activeQuestions.length - 1) {
        setTimeout(() => {
          if (state.currentMode === 'exam' && state.exam.active) {
            goToNext();
          }
        }, 300);
      }
      return;
    }
    
    // 練習模式即時作答
    const isCorrect = (selectedKey === q.answer);
    recordAnswer(q.id, selectedKey, isCorrect);
    saveUserData();
    render();
    
    // 自動下一題
    if (state.settings.autoNext && isCorrect) {
      setTimeout(() => {
        if (state.currentIndex < state.activeQuestions.length - 1) {
          goToNext();
        }
      }, state.settings.autoNextDelay);
    }
  }

  function goToPrev() {
    if (state.currentIndex > 0) {
      state.currentIndex--;
      if (state.currentMode === 'exam' && state.exam.active) saveExamState();
      else saveViewState();
      render();
    }
  }

  function goToNext() {
    if (state.currentIndex < state.activeQuestions.length - 1) {
      state.currentIndex++;
      if (state.currentMode === 'exam' && state.exam.active) saveExamState();
      else saveViewState();
      render();
    }
  }

  function toggleBookmark(qid) {
    if (state.bookmarks.has(qid)) {
      state.bookmarks.delete(qid);
    } else {
      state.bookmarks.add(qid);
    }
    saveUserData();
    render();
  }

  // 渲染主介面
  function render() {
    renderHeader();
    renderExamStatusBanner();
    renderMainCard();
    renderFooter();
    renderModals();
  }

  function renderExamStatusBanner() {
    const banner = document.getElementById('exam-status-banner');
    if (!banner) return;

    if (state.currentMode === 'exam' && state.exam.active) {
      const answeredCount = Object.keys(state.exam.answers || {}).length;
      const total = state.activeQuestions.length || 1;
      const pct = Math.round((answeredCount / total) * 100);
      banner.className = "mb-4 px-4 py-3 rounded-2xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/80 flex flex-col gap-2.5 shadow-sm";
      banner.innerHTML = `
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 text-xs sm:text-sm text-blue-900 dark:text-blue-200 font-medium flex-wrap">
            <span>📝</span>
            <span>模擬考試進行中</span>
            <span class="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md bg-blue-100 dark:bg-blue-900/70 text-blue-700 dark:text-blue-300">已作答 ${answeredCount} / ${total} 題 (${pct}%)</span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" onclick="window.pauseExam()" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-700 text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-slate-700 transition">
              ⏸ 暫停退出
            </button>
            <button type="button" onclick="window.discardExam()" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition">
              🗑️ 捨棄考試
            </button>
          </div>
        </div>
        <div class="w-full h-2 bg-blue-200/70 dark:bg-blue-900/60 rounded-full overflow-hidden" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
          <div style="width: ${pct}%" class="h-full bg-blue-600 dark:bg-blue-400 rounded-full transition-all duration-300"></div>
        </div>
      `;
      return;
    }

    if (state.currentMode === 'exam' && state.exam.submitted && state.exam.result && !state.exam.viewingScoreCard) {
      const res = state.exam.result;
      const rec = getExamRecordById(state.exam.viewingHistoryId);
      const timeStr = rec ? formatExamDateTime(rec.createdAt) : '';
      banner.className = "mb-4 px-4 py-3 rounded-2xl bg-indigo-50/90 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/80 flex items-center justify-between gap-2.5 flex-wrap shadow-sm";
      banner.innerHTML = `
        <div class="flex items-center gap-2 text-xs sm:text-sm text-indigo-950 dark:text-indigo-100 font-medium flex-wrap">
          <span>📋</span>
          <span>模擬考試對錯檢討${timeStr ? `（${escapeHtml(timeStr)}）` : ''}</span>
          <span class="px-2 py-0.5 text-[11px] font-mono font-bold rounded-md ${res.isPassed ? 'bg-green-100 text-green-700 dark:bg-green-900/60 dark:text-green-300' : 'bg-red-100 text-red-700 dark:bg-red-900/60 dark:text-red-300'}">${res.score} 分</span>
          <span class="text-xs font-mono text-indigo-700 dark:text-indigo-300">對 ${res.correctCount} · 錯 ${res.wrongCount} · 未答 ${res.unansweredCount}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0 flex-wrap">
          <button type="button" onclick="window.showExamScoreCard()" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 dark:hover:bg-slate-700 transition">
            📊 成績報告
          </button>
          <button type="button" onclick="window.openExamAnswerSheet()" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition">
            📋 答題卡
          </button>
          <button type="button" onclick="window.switchToMode('exam_history')" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
            📜 模考記錄
          </button>
          <button type="button" onclick="window.switchToMode('practice')" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
            ✕ 返回練習
          </button>
        </div>
      `;
      return;
    }

    if (state.currentMode !== 'exam') {
      const summary = getUnfinishedExamSummary();
      if (summary) {
        const pct = Math.round((summary.answeredCount / Math.max(1, summary.total)) * 100);
        banner.className = "mb-4 px-4 py-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 flex flex-col gap-2.5 shadow-sm";
        banner.innerHTML = `
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2 text-xs sm:text-sm text-amber-900 dark:text-amber-200 font-medium">
              <span>⏸</span>
              <span>正在進行的模擬考試（已作答 ${summary.answeredCount} / ${summary.total} 題 · 剩餘 ${formatExamTime(summary.remainingSeconds)}）</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button type="button" onclick="window.resumeExam()" class="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition">
                ▶ 繼續考試
              </button>
              <button type="button" onclick="window.discardExam()" class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition">
                🗑️ 捨棄
              </button>
            </div>
          </div>
          <div class="w-full h-1.5 bg-amber-200/70 dark:bg-amber-900/60 rounded-full overflow-hidden">
            <div style="width: ${pct}%" class="h-full bg-amber-500 dark:bg-amber-400 rounded-full transition-all duration-300"></div>
          </div>
        `;
        return;
      }
    }

    banner.className = "hidden mb-4";
    banner.innerHTML = '';
  }

  function renderHeader() {
    // 模式切換按鈕狀態
    document.querySelectorAll('.mode-btn').forEach(btn => {
      const mode = btn.dataset.mode;
      if (mode === state.currentMode) {
        btn.className = "mode-btn flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg bg-blue-600 text-white shadow-sm whitespace-nowrap shrink-0 transition";
      } else {
        btn.className = "mode-btn flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition";
      }
    });
    
    // 模考記錄筆數徽章
    const examHistCount = (state.examHistory || []).length;
    const examHistBadge = document.getElementById('exam-history-count-badge');
    if (examHistBadge) {
      examHistBadge.innerText = examHistCount;
      examHistBadge.style.display = examHistCount > 0 ? 'inline-block' : 'none';
    }

    // 錯題數徽章
    const mistakeCount = Object.keys(state.mistakes).length;
    const misBadge = document.getElementById('mistake-count-badge');
    if (misBadge) {
      misBadge.innerText = mistakeCount;
      misBadge.style.display = mistakeCount > 0 ? 'inline-block' : 'none';
    }
    
    // 收藏數徽章
    const bmkCount = state.bookmarks.size;
    const bmkBadge = document.getElementById('bookmark-count-badge');
    if (bmkBadge) {
      bmkBadge.innerText = bmkCount;
      bmkBadge.style.display = bmkCount > 0 ? 'inline-block' : 'none';
    }
    
    // 考試計時器顯示
    const timerBox = document.getElementById('exam-timer-box');
    if (timerBox) {
      if (state.currentMode === 'exam' && state.exam.active) {
        timerBox.classList.remove('hidden');
        renderTimer();
      } else {
        timerBox.classList.add('hidden');
      }
    }
    
    // 篩選列控制：考試模式與模考記錄頁隱藏章節篩選
    const filterSection = document.getElementById('filter-section');
    if (filterSection) {
      filterSection.style.display = (state.currentMode === 'exam' || state.currentMode === 'exam_history') ? 'none' : 'block';
    }
  }

  function renderTimer() {
    const timerText = document.getElementById('exam-timer-text');
    if (!timerText) return;
    timerText.innerText = formatExamTime(state.exam.remainingSeconds);
    
    if (state.exam.remainingSeconds <= 300) {
      timerText.classList.add('text-red-500', 'animate-pulse');
    } else {
      timerText.classList.remove('text-red-500', 'animate-pulse');
    }
  }

  function renderMainCard() {
    const container = document.getElementById('question-area');
    if (!container) return;

    // 專屬「模考記錄」頁面
    if (state.currentMode === 'exam_history') {
      renderExamHistoryPage(container);
      return;
    }
    
    // 檢查是否有題目
    if (!state.activeQuestions || state.activeQuestions.length === 0) {
      container.innerHTML = `
        <div class="flex flex-col items-center justify-center p-12 text-center bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700">
          <div class="w-16 h-16 bg-blue-50 dark:bg-slate-700 rounded-full flex items-center justify-center text-blue-500 mb-4 text-2xl font-bold">
            ℹ️
          </div>
          <h3 class="text-xl font-bold text-slate-800 dark:text-slate-100 mb-2">此條件下沒有題目</h3>
          <p class="text-slate-500 dark:text-slate-400 max-w-md mb-6">請調整篩選分類，或返回「順序刷題」模式開始學習！</p>
          <button id="reset-filter-btn" class="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl transition shadow-sm">
            重置篩選
          </button>
        </div>
      `;
      document.getElementById('reset-filter-btn')?.addEventListener('click', () => {
        state.currentMode = 'practice';
        state.selectedCategory = 'all';
        state.selectedType = 'all';
        state.onlyUndone = false;
        state.searchKeyword = '';
        state.currentIndex = 0;
        syncFilterControlsUI();
        updateActiveQuestions({ preserveShuffle: false });
        restoreLastPracticeIndex();
        saveViewState();
        render();
      });
      return;
    }

    // 模擬考試交卷後的成績報告單（僅在處於成績報告畫面時顯示，點擊答題卡或逐題檢討時改顯示題目卡片）
    if (state.currentMode === 'exam' && state.exam.submitted && state.exam.result && state.exam.viewingScoreCard) {
      renderExamScoreCard(container);
      return;
    }

    const q = getCurrentQuestion();
    const isBookmarked = state.bookmarks.has(q.id);
    const userAns = state.currentMode === 'exam' 
      ? state.exam.answers[state.currentIndex] 
      : (state.history[q.id]?.answer);
    const hasAnswered = !!userAns;
    const isCorrect = userAns === q.answer;
    const isExamInProgress = (state.currentMode === 'exam' && !state.exam.submitted);
    const isExamReview = (state.currentMode === 'exam' && state.exam.submitted);
    
    // 題型徽章
    const typeBadge = q.type === 'tf' 
      ? `<span class="px-2.5 py-0.5 text-xs font-semibold rounded-md bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">是非題</span>`
      : `<span class="px-2.5 py-0.5 text-xs font-semibold rounded-md bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300">單選題</span>`;

    // 題目圖片區域
    const imgHtml = q.image ? `
      <div class="diagram-container my-4 p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center">
        <img src="${q.image}" alt="題目圖形" class="rounded cursor-zoom-in" onclick="window.viewImage('${q.image}')" />
        <span class="text-xs text-slate-400 mt-1.5 flex items-center gap-1">🔍 點擊查看放大圖</span>
      </div>
    ` : '';

    // 選項列表
    let optionsHtml = '';
    q.options.forEach((opt, idx) => {
      let cardStyle = isExamReview
        ? "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
        : "border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200";
      let keyStyle = "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300";
      let statusIcon = '';
      
      // 判定狀態
      if (isExamInProgress) {
        // 考試作答中：只高亮選取的選項
        if (hasAnswered && userAns === opt.key) {
          cardStyle = "border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20";
          keyStyle = "bg-blue-600 text-white font-bold";
        }
      } else if (hasAnswered || isExamReview) {
        // 練習模式已作答或模擬考交卷檢討：即時揭曉對錯（未作答亦標示正確答案）
        if (opt.key === q.answer) {
          cardStyle = "border-green-500 bg-green-50 dark:bg-green-950/40 text-green-900 dark:text-green-200 ring-2 ring-green-500/30";
          keyStyle = "bg-green-600 text-white font-bold";
          statusIcon = `<span class="ml-2 text-green-600 dark:text-green-400 font-bold text-sm sm:text-base shrink-0">✓ 正確</span>`;
        } else if (hasAnswered && opt.key === userAns) {
          cardStyle = "border-red-500 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 ring-2 ring-red-500/30";
          keyStyle = "bg-red-600 text-white font-bold";
          statusIcon = `<span class="ml-2 text-red-600 dark:text-red-400 font-bold text-sm sm:text-base shrink-0">✗ 你的選擇</span>`;
        }
      }

      // 快速鍵提示標籤
      const kbdKey = opt.key;
      const optionTextHtml = (opt.text && opt.text.trim())
        ? escapeHtml(opt.text)
        : '<span class="text-slate-400 dark:text-slate-500 italic text-sm">（請參考題目附圖選項）</span>';
      optionsHtml += `
        <div class="option-card flex items-center p-3.5 sm:p-4 rounded-xl border-2 ${isExamReview ? 'cursor-default disabled' : 'cursor-pointer'} transition select-none ${cardStyle}"
             ${isExamReview ? '' : `onclick="window.handleSelectOption('${opt.key}')"`}>
          <div class="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm shrink-0 mr-3 sm:mr-3.5 ${keyStyle}">
            ${opt.key}
          </div>
          <div class="text-sm sm:text-base leading-relaxed flex-1">${optionTextHtml}</div>
          ${statusIcon}
          <span class="kbd-badge ml-3 hidden sm:inline-flex text-xs opacity-60">${kbdKey}</span>
        </div>
      `;
    });

    // 答案揭曉與反饋區塊 (練習模式已作答，或模擬考交卷後逐題檢討)
    let feedbackHtml = '';
    if (isExamReview || (hasAnswered && state.currentMode !== 'exam')) {
      const boxStyle = !hasAnswered
        ? 'bg-slate-50 dark:bg-slate-700/40 border-slate-200 dark:border-slate-600'
        : (isCorrect ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800' : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800');
      const titleColor = !hasAnswered
        ? 'text-slate-700 dark:text-slate-200'
        : (isCorrect ? 'text-green-800 dark:text-green-300' : 'text-red-800 dark:text-red-300');
      const titleText = !hasAnswered
        ? '⬜ 本題未作答'
        : (isCorrect ? '🎉 回答正確！' : `❌ 回答錯誤！${isExamReview ? `（你的選擇：${escapeHtml(userAns)}）` : ''}`);
      feedbackHtml = `
        <div class="mt-6 p-4 rounded-xl border ${boxStyle}">
          <div class="flex items-center gap-2 mb-1.5 font-bold flex-wrap ${titleColor}">
            <span>${titleText}</span>
            <span class="text-sm font-normal text-slate-600 dark:text-slate-400 ml-2">標準答案：<strong class="text-base text-blue-600 dark:text-blue-400">${escapeHtml(q.answer)}</strong></span>
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-2 flex items-center justify-between">
            <span>章節出處：${escapeHtml(q.category)}</span>
            <span>官方手冊頁碼：P.${q.page}</span>
          </div>
        </div>
      `;
    }

    const isSequenceMode = state.currentMode === 'exam' || state.currentMode === 'shuffle';
    const displayNum = isSequenceMode ? (state.currentIndex + 1) : q.num;
    const origNumBadge = isSequenceMode
      ? `<span class="text-xs px-2 py-0.5 rounded-md bg-slate-100/90 text-slate-500 dark:bg-slate-700/80 dark:text-slate-400 font-mono">原題 #${q.num}</span>`
      : '';

    container.innerHTML = `
      <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-5 sm:p-8 animate-fade-in">
        <!-- 頂部資訊列 -->
        <div class="flex items-center justify-between mb-5 flex-wrap gap-2 pb-4 border-b border-slate-100 dark:border-slate-700/60">
          <div class="flex items-center gap-2 flex-wrap">
            ${typeBadge}
            <span class="text-xs px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 font-medium">
              ${escapeHtml(q.category)}
            </span>
            ${origNumBadge}
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <!-- 快速跳轉指定題號小元件 -->
            <div class="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700/60 px-2.5 py-1 rounded-xl border border-slate-200/80 dark:border-slate-600/60 shadow-inner">
              <span class="text-xs font-medium text-slate-500 dark:text-slate-400">第</span>
              <input type="number" min="1" max="${state.activeQuestions.length}" value="${state.currentIndex + 1}"
                     title="點擊可直接輸入題號跳轉，按 Enter 前往"
                     onchange="window.handleQuickJump(this.value)"
                     onkeydown="if(event.key==='Enter') window.handleQuickJump(this.value)"
                     class="w-12 text-center font-mono font-bold text-xs bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-600 rounded-lg px-1 py-0.5 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <span class="text-xs font-mono text-slate-500 dark:text-slate-400 font-medium">/ ${state.activeQuestions.length} 題</span>
            </div>
            <button onclick="window.handleToggleBookmark('${q.id}')" title="收藏本題 (快捷鍵 S)" class="p-2 rounded-lg text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
              <span class="text-xl ${isBookmarked ? 'text-amber-500' : ''}">${isBookmarked ? '★' : '☆'}</span>
            </button>
          </div>
        </div>

        <!-- 題目內文 -->
        <div class="text-base sm:text-lg md:text-xl font-medium text-slate-900 dark:text-slate-100 leading-relaxed tracking-wide mb-6">
          <span class="text-blue-600 dark:text-blue-400 font-bold font-mono mr-1.5">#${displayNum}.</span>
          ${escapeHtml(q.question)}
        </div>

        <!-- 題目圖形 (如有) -->
        ${imgHtml}

        <!-- 選項列表 -->
        <div class="space-y-3 mb-6">
          ${optionsHtml}
        </div>

        <!-- 回饋結果 -->
        ${feedbackHtml}
      </div>
    `;
  }

  // 渲染模擬考試成績報告單
  function renderExamScoreCard(container) {
    const res = state.exam.result;
    const rec = getExamRecordById(state.exam.viewingHistoryId);
    const timeLabel = rec ? `交卷時間：${formatExamDateTime(rec.createdAt)} ｜ ` : '';
    const mins = Math.floor(res.usedTimeSeconds / 60);
    const secs = res.usedTimeSeconds % 60;
    
    container.innerHTML = `
      <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6 sm:p-8 text-center animate-fade-in">
        <div class="inline-flex items-center justify-center w-24 h-24 rounded-full mb-4 ${res.isPassed ? 'bg-green-100 text-green-600 dark:bg-green-950 dark:text-green-400' : 'bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400'}">
          <span class="text-4xl font-extrabold font-mono">${res.score}</span>
        </div>
        <h2 class="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-1">
          ${res.isPassed ? '🎉 恭喜及格！通過技能測試！' : '💪 還需加油！未達及格標準 (60分)'}
        </h2>
        <p class="text-slate-500 dark:text-slate-400 text-xs sm:text-sm mb-6">
          ${escapeHtml(timeLabel)}考試總題數：${res.total} 題 ｜ 作答用時：${mins} 分 ${secs} 秒
        </p>

        <!-- 統計數據卡 -->
        <div class="grid grid-cols-3 gap-3 sm:gap-4 max-w-lg mx-auto mb-7">
          <div class="p-3.5 bg-green-50 dark:bg-green-950/40 rounded-xl border border-green-200 dark:border-green-900">
            <div class="text-2xl font-bold text-green-600 dark:text-green-400 font-mono">${res.correctCount}</div>
            <div class="text-xs text-green-800 dark:text-green-300 font-medium">答對題數</div>
          </div>
          <div class="p-3.5 bg-red-50 dark:bg-red-950/40 rounded-xl border border-red-200 dark:border-red-900">
            <div class="text-2xl font-bold text-red-600 dark:text-red-400 font-mono">${res.wrongCount}</div>
            <div class="text-xs text-red-800 dark:text-red-300 font-medium">答錯題數</div>
          </div>
          <div class="p-3.5 bg-slate-50 dark:bg-slate-700/50 rounded-xl border border-slate-200 dark:border-slate-700">
            <div class="text-2xl font-bold text-slate-600 dark:text-slate-300 font-mono">${res.unansweredCount}</div>
            <div class="text-xs text-slate-600 dark:text-slate-400 font-medium">未作答</div>
          </div>
        </div>

        <div class="flex items-center justify-center gap-3 flex-wrap mb-3">
          <button onclick="window.openExamAnswerSheet()" class="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center gap-1.5">
            <span>📋</span> 答題卡看對錯
          </button>
          <button onclick="window.enterExamReviewMode()" class="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center gap-1.5">
            <span>🔍</span> 逐題檢討詳情
          </button>
        </div>

        <div class="flex items-center justify-center gap-3 flex-wrap">
          <button onclick="window.startNewExam()" class="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-xl transition shadow-sm">
            重新模擬考
          </button>
          <button onclick="window.switchToMode('exam_history')" class="px-5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-sm font-medium rounded-xl transition">
            📜 返回模考記錄
          </button>
          <button onclick="window.reviewExamMistakes()" class="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-xl transition shadow-sm">
            查看總錯題本
          </button>
          <button onclick="window.switchToMode('practice')" class="px-5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-sm font-medium rounded-xl transition">
            返回順序練習
          </button>
        </div>
      </div>
    `;
  }

  // 渲染「模考記錄」專屬頁面
  function renderExamHistoryPage(container) {
    const list = state.examHistory || [];
    if (list.length === 0) {
      container.innerHTML = `
        <div class="flex flex-col items-center justify-center p-10 sm:p-12 text-center bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 animate-fade-in">
          <div class="w-16 h-16 bg-indigo-50 dark:bg-indigo-950/60 rounded-full flex items-center justify-center text-3xl mb-4">
            📜
          </div>
          <h3 class="text-xl font-bold text-slate-800 dark:text-slate-100 mb-2">目前尚未有模擬考試記錄</h3>
          <p class="text-slate-500 dark:text-slate-400 text-sm max-w-md mb-6">
            完成模擬考試並交卷後，系統會自動保存每次的成績與每題作答明細，方便日後透過答題卡查看對錯與檢討錯題。
          </p>
          <button type="button" onclick="window.openExamSetupModal()" class="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition shadow-sm flex items-center gap-2">
            <span>📝</span> 立即開始模擬考試
          </button>
        </div>
      `;
      return;
    }

    const totalExams = list.length;
    const passedCount = list.filter(r => r.result && r.result.isPassed).length;
    const scores = list.map(r => Number(r.result?.score) || 0);
    const bestScore = Math.max(...scores);
    const avgScore = Math.round(scores.reduce((acc, s) => acc + s, 0) / totalExams);

    const rowsHtml = list.map((rec, idx) => {
      const r = rec.result || {};
      const mins = Math.floor((r.usedTimeSeconds || 0) / 60);
      const secs = (r.usedTimeSeconds || 0) % 60;
      const badgeCls = r.isPassed
        ? 'bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300 border-green-200 dark:border-green-800'
        : 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300 border-red-200 dark:border-red-800';
      const isCurrentlyViewing = (state.currentMode === 'exam' && state.exam.viewingHistoryId === rec.id);

      return `
        <div class="p-4 rounded-2xl bg-white dark:bg-slate-800 border ${isCurrentlyViewing ? 'border-indigo-400 ring-2 ring-indigo-500/20' : 'border-slate-200 dark:border-slate-700'} shadow-xs hover:shadow-sm transition flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div class="flex items-center gap-3.5 min-w-0">
            <div class="w-14 h-14 rounded-2xl border flex flex-col items-center justify-center shrink-0 font-mono ${badgeCls}">
              <span class="text-xl font-extrabold leading-none">${r.score ?? 0}</span>
              <span class="text-[10px] font-semibold mt-1">${r.isPassed ? '及格' : '未及格'}</span>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-sm font-bold text-slate-800 dark:text-slate-100">第 ${totalExams - idx} 次模擬考</span>
                <span class="text-xs font-mono text-slate-500 dark:text-slate-400">${escapeHtml(formatExamDateTime(rec.createdAt))}</span>
              </div>
              <div class="flex items-center gap-2.5 flex-wrap mt-1 text-xs font-mono">
                <span class="text-slate-600 dark:text-slate-300">共 ${r.total ?? rec.questionIds.length} 題</span>
                <span class="text-green-600 dark:text-green-400 font-semibold">✓ 對 ${r.correctCount ?? 0}</span>
                <span class="text-red-600 dark:text-red-400 font-semibold">✗ 錯 ${r.wrongCount ?? 0}</span>
                <span class="text-slate-400">⬜ 未答 ${r.unansweredCount ?? 0}</span>
                <span class="text-slate-400">· 用時 ${mins}分${secs}秒</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
            <button type="button" onclick="window.openHistoryExamAnswerSheet('${escapeHtml(rec.id)}')" class="flex-1 sm:flex-initial px-3.5 py-2 text-xs font-semibold rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition flex items-center justify-center gap-1.5">
              <span>📋</span> 答題卡看對錯
            </button>
            <button type="button" onclick="window.openHistoryExamScoreCard('${escapeHtml(rec.id)}')" class="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition">
              📊 成績單
            </button>
            <button type="button" onclick="window.deleteExamHistory('${escapeHtml(rec.id)}')" title="刪除此筆紀錄" class="p-2 text-xs rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition">
              🗑️
            </button>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div class="space-y-4 animate-fade-in">
        <!-- 概覽統計卡片 -->
        <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-5">
          <div class="flex items-center justify-between gap-2 flex-wrap mb-4">
            <div class="flex items-center gap-2">
              <span class="text-xl">📜</span>
              <div>
                <h2 class="text-lg font-bold text-slate-900 dark:text-white">模擬考試記錄</h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">點擊任一場次的「答題卡看對錯」，即可檢視紅綠對錯分佈並點選錯題解析</p>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" onclick="window.openExamSetupModal()" class="px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition">
                📝 開始新考試
              </button>
              <button type="button" onclick="window.clearAllExamHistory()" class="px-3 py-1.5 text-xs font-medium rounded-xl border border-red-200 dark:border-red-800/80 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition">
                清空記錄
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/70">
              <div class="text-xs text-slate-500 dark:text-slate-400">累計模考</div>
              <div class="text-lg font-bold font-mono text-slate-800 dark:text-slate-100">${totalExams} 次</div>
            </div>
            <div class="p-3 rounded-xl bg-green-50 dark:bg-green-950/30 border border-green-100 dark:border-green-900/60">
              <div class="text-xs text-green-700 dark:text-green-300">及格次數</div>
              <div class="text-lg font-bold font-mono text-green-600 dark:text-green-400">${passedCount} 次</div>
            </div>
            <div class="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/60">
              <div class="text-xs text-blue-700 dark:text-blue-300">最高分數</div>
              <div class="text-lg font-bold font-mono text-blue-600 dark:text-blue-400">${bestScore} 分</div>
            </div>
            <div class="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/60">
              <div class="text-xs text-indigo-700 dark:text-indigo-300">平均分數</div>
              <div class="text-lg font-bold font-mono text-indigo-600 dark:text-indigo-400">${avgScore} 分</div>
            </div>
          </div>
        </div>

        <!-- 紀錄列表 -->
        <div class="space-y-3">
          ${rowsHtml}
        </div>
      </div>
    `;
  }

  function renderFooter() {
    const footerEl = document.querySelector('footer');
    if (footerEl) {
      footerEl.classList.toggle('hidden', state.currentMode === 'exam_history');
    }

    const prevBtn = document.getElementById('prev-btn');
    const nextBtn = document.getElementById('next-btn');
    const submitBtn = document.getElementById('submit-exam-btn');
    
    if (prevBtn) {
      prevBtn.disabled = state.currentIndex <= 0;
      prevBtn.className = `flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-xl border transition ${
        state.currentIndex <= 0 
          ? 'opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-700 text-slate-400' 
          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
      }`;
    }
    
    if (nextBtn) {
      const isLast = state.currentIndex >= state.activeQuestions.length - 1;
      nextBtn.disabled = isLast;
      nextBtn.className = `flex items-center gap-1.5 px-5 py-2 text-sm font-semibold rounded-xl border transition ${
        isLast 
          ? 'opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-700 text-slate-400' 
          : 'bg-blue-600 hover:bg-blue-700 border-transparent text-white shadow-sm'
      }`;
    }

    // 模擬考試模式下的交卷按鈕
    if (submitBtn) {
      if (state.currentMode === 'exam' && state.exam.active) {
        submitBtn.classList.remove('hidden');
      } else {
        submitBtn.classList.add('hidden');
      }
    }
    
    // 自動下一題開關狀態
    const autoNextCheckbox = document.getElementById('auto-next-toggle');
    if (autoNextCheckbox) {
      autoNextCheckbox.checked = state.settings.autoNext;
    }
  }

  // 渲染所有彈出視窗
  function renderModals() {
    renderAnswerSheetModal();
  }

  // 學習進度與答題卡跳轉網格彈窗
  function renderAnswerSheetModal() {
    const modal = document.getElementById('answer-sheet-modal');
    if (!modal) return;
    
    if (!state.showAnswerSheet) {
      modal.classList.add('hidden');
      return;
    }
    modal.classList.remove('hidden');
    
    const summaryBox = document.getElementById('progress-summary-box');
    const gridContainer = document.getElementById('answer-sheet-grid');
    if (!gridContainer) return;

    const isExamMode = state.currentMode === 'exam';
    const isExamSubmitted = isExamMode && state.exam.submitted;
    const isExamInProgress = isExamMode && !state.exam.submitted;

    // 計算每題作答狀態
    const items = state.activeQuestions.map((q, idx) => {
      let isDone = false;
      let isCorrect = false;
      let isWrong = false;
      let userAns = null;
      
      if (isExamMode) {
        userAns = (state.exam.answers && state.exam.answers[idx]) || null;
        if (userAns) {
          isDone = true;
          if (isExamSubmitted) {
            isCorrect = (userAns === q.answer);
            isWrong = !isCorrect;
          }
        }
      } else {
        const hist = state.history[q.id];
        if (hist) {
          isDone = true;
          userAns = hist.answer;
          isCorrect = hist.isCorrect;
          isWrong = !hist.isCorrect;
        }
      }
      
      return { q, idx, isDone, isCorrect, isWrong, userAns };
    });

    const total = items.length;
    const doneCount = items.filter(i => i.isDone).length;
    const correctCount = items.filter(i => i.isCorrect).length;
    const wrongCount = items.filter(i => i.isWrong).length;
    const undoneCount = total - doneCount;
    const completionRate = total > 0 ? Math.round((doneCount / total) * 100) : 0;
    const accuracyRate = isExamSubmitted
      ? (total > 0 ? Math.round((correctCount / total) * 100) : 0)
      : (doneCount > 0 ? Math.round((correctCount / doneCount) * 100) : 0);
    
    // 1. 渲染進度統計面版
    if (summaryBox) {
      const safeTotal = Math.max(1, total);
      const barHtml = isExamInProgress
        ? `<div style="width: ${(doneCount / safeTotal) * 100}%" class="bg-blue-500 h-full transition-all duration-300" title="已作答：${doneCount} 題"></div>`
        : `<div style="width: ${(correctCount / safeTotal) * 100}%" class="bg-green-500 h-full transition-all duration-300" title="答對：${correctCount} 題"></div>
           <div style="width: ${(wrongCount / safeTotal) * 100}%" class="bg-red-500 h-full transition-all duration-300" title="答錯：${wrongCount} 題"></div>`;
      summaryBox.innerHTML = `
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-3 text-center">
          <div class="p-2.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <div class="text-xs text-slate-500 dark:text-slate-400">總題數</div>
            <div class="text-lg font-bold font-mono text-slate-800 dark:text-slate-100">${total} 題</div>
          </div>
          <div class="p-2.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <div class="text-xs text-slate-500 dark:text-slate-400">已完成</div>
            <div class="text-lg font-bold font-mono text-blue-600 dark:text-blue-400">${doneCount} 題 <span class="text-xs font-normal">(${completionRate}%)</span></div>
          </div>
          <div class="p-2.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <div class="text-xs text-slate-500 dark:text-slate-400">${isExamSubmitted ? '答對 (得分)' : '答對題數'}</div>
            <div class="text-lg font-bold font-mono text-green-600 dark:text-green-400">${correctCount} 題 <span class="text-xs font-normal">(${accuracyRate}${isExamSubmitted ? '分' : '%'})</span></div>
          </div>
          <div class="p-2.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
            <div class="text-xs text-slate-500 dark:text-slate-400">答錯題數</div>
            <div class="text-lg font-bold font-mono text-red-600 dark:text-red-400">${wrongCount} 題</div>
          </div>
        </div>

        <!-- 進度長條圖 -->
        <div class="space-y-1">
          <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>${isExamSubmitted ? '本場考試對錯分佈（點擊題號可查看詳細題目與解答）' : '完成進度條'}</span>
            <span>已做 ${doneCount} / 未做 ${undoneCount} 題</span>
          </div>
          <div class="w-full h-3 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden flex">
            ${barHtml}
          </div>
        </div>
      `;
    }

    // 2. 更新篩選標籤 Tab 樣式與計數
    const tabs = [
      { id: 'sheet-tab-all', key: 'all', label: `全部 (${total})` },
      { id: 'sheet-tab-done', key: 'done', label: `✅ 已完成 (${doneCount})` },
      { id: 'sheet-tab-undone', key: 'undone', label: `⬜ 未完成 (${undoneCount})` },
      { id: 'sheet-tab-wrong', key: 'wrong', label: `❌ 做錯 (${wrongCount})` },
    ];
    tabs.forEach(tab => {
      const el = document.getElementById(tab.id);
      if (el) {
        el.innerText = tab.label;
        if (state.sheetFilter === tab.key) {
          el.className = "sheet-tab-btn px-3 py-1.5 font-semibold rounded-lg bg-blue-600 text-white shadow-sm";
        } else {
          el.className = "sheet-tab-btn px-3 py-1.5 font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition";
        }
      }
    });

    // 3. 依據篩選條件過濾要展示在網格中的題目
    let displayItems = items;
    if (state.sheetFilter === 'done') {
      displayItems = items.filter(i => i.isDone);
    } else if (state.sheetFilter === 'undone') {
      displayItems = items.filter(i => !i.isDone);
    } else if (state.sheetFilter === 'wrong') {
      displayItems = items.filter(i => i.isWrong);
    }

    if (displayItems.length === 0) {
      gridContainer.innerHTML = `
        <div class="col-span-full py-12 text-center text-slate-400">
          <div class="text-3xl mb-2">🔍</div>
          <p class="text-sm">此分類下暫無題目</p>
        </div>
      `;
      return;
    }

    let buttonsHtml = '';
    displayItems.forEach(item => {
      const idx = item.idx;
      const isCurrent = (idx === state.currentIndex);
      let bg = "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600";
      
      if (isExamMode) {
        if (isExamSubmitted) {
          if (item.isCorrect) bg = "bg-green-500 text-white font-bold";
          else if (item.isWrong) bg = "bg-red-500 text-white font-bold";
          else bg = "bg-slate-200 text-slate-600 dark:bg-slate-600 dark:text-slate-200 border border-slate-300 dark:border-slate-500";
        } else {
          if (item.isDone) bg = "bg-blue-600 text-white font-bold";
        }
      } else {
        if (item.isCorrect) bg = "bg-green-500 text-white font-bold";
        else if (item.isWrong) bg = "bg-red-500 text-white font-bold";
      }

      const statusTooltip = isExamSubmitted
        ? (item.isDone
            ? (item.isCorrect ? `已答對：${item.userAns}` : `你的選擇：${item.userAns} / 正確：${item.q.answer}`)
            : `未作答 / 正確：${item.q.answer}`)
        : (item.isDone ? (isExamInProgress ? `已選：${item.userAns}` : (item.isCorrect ? '已答對' : '已答錯')) : '未作答');
      
      const currentRing = isCurrent ? "ring-2 ring-offset-2 ring-blue-600 dark:ring-offset-slate-800 scale-105 font-extrabold shadow-md" : "";
      buttonsHtml += `
        <button onclick="window.jumpToQuestion(${idx})" title="第 #${idx + 1} 題（原題 #${item.q.num}）· ${escapeHtml(statusTooltip)}" class="answer-grid-btn h-9 rounded-lg flex items-center justify-center text-xs font-mono font-medium ${bg} ${currentRing}">
          ${idx + 1}
        </button>
      `;
    });
    
    gridContainer.innerHTML = buttonsHtml;
  }

  // 鍵盤快速鍵監聽（僅綁定一次，避免切換科目重複註冊）
  let isShortcutsBound = false;
  function bindKeyboardShortcuts() {
    if (isShortcutsBound) return;
    isShortcutsBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const imgModal = document.getElementById('image-modal');
        if (imgModal && !imgModal.classList.contains('hidden')) {
          window.closeImageModal();
          return;
        }
      }

      // 避免在輸入框或任一彈出視窗開啟時觸發刷題快捷鍵
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      const modalIds = ['exam-modal', 'answer-sheet-modal', 'cloud-sync-modal', 'image-modal'];
      if (modalIds.some(id => {
        const el = document.getElementById(id);
        return el && !el.classList.contains('hidden');
      })) {
        return;
      }
      
      const key = e.key.toUpperCase();
      const q = getCurrentQuestion();
      if (!q) return;
      
      // 導航
      if (e.key === 'ArrowLeft') {
        goToPrev();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        goToNext();
      }
      
      // 收藏
      if (key === 'S') {
        toggleBookmark(q.id);
      }
      
      // 是非題按鍵
      if (q.type === 'tf') {
        if (['1', 'T', 'O'].includes(key)) {
          answerQuestion('O');
        } else if (['2', 'F', 'X'].includes(key)) {
          answerQuestion('X');
        }
      } 
      // 選擇題按鍵
      else if (q.type === 'mc') {
        if (['A', '1'].includes(key)) answerQuestion('A');
        else if (['B', '2'].includes(key)) answerQuestion('B');
        else if (['C', '3'].includes(key)) answerQuestion('C');
        else if (['D', '4'].includes(key)) answerQuestion('D');
      }
    });
  }

  // 綁定 UI 元素事件（僅綁定一次，避免切換科目重複註冊）
  let isEventsBound = false;
  function bindEvents() {
    if (isEventsBound) return;
    isEventsBound = true;
    // 模式切換
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        if (mode === 'exam') {
          openExamSetupModal();
        } else {
          switchMode(mode);
        }
      });
    });

    // 章節下拉選單
    const catSelect = document.getElementById('category-filter');
    if (catSelect) {
      catSelect.addEventListener('change', (e) => {
        state.selectedCategory = e.target.value;
        state.currentIndex = 0;
        updateActiveQuestions({ preserveShuffle: false });
        saveViewState();
        render();
      });
    }

    // 題型按鈕
    document.querySelectorAll('.type-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedType = btn.dataset.type;
        syncFilterControlsUI();
        state.currentIndex = 0;
        updateActiveQuestions({ preserveShuffle: false });
        saveViewState();
        render();
      });
    });

    // 導航按鈕
    document.getElementById('prev-btn')?.addEventListener('click', goToPrev);
    document.getElementById('next-btn')?.addEventListener('click', goToNext);
    
    // 自動下一題勾選
    document.getElementById('auto-next-toggle')?.addEventListener('change', (e) => {
      state.settings.autoNext = e.target.checked;
      saveUserData();
    });

    // 深色模式開關
    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      state.settings.darkMode = !state.settings.darkMode;
      if (state.settings.darkMode) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      saveUserData();
    });

    // 答題卡按鈕
    document.getElementById('open-answer-sheet-btn')?.addEventListener('click', () => {
      state.showAnswerSheet = true;
      saveViewState();
      renderAnswerSheetModal();
    });
    document.getElementById('close-answer-sheet-btn')?.addEventListener('click', () => {
      state.showAnswerSheet = false;
      saveViewState();
      renderAnswerSheetModal();
    });

    // 交卷按鈕
    document.getElementById('submit-exam-btn')?.addEventListener('click', () => {
      submitExam(false);
    });

    // 搜尋輸入框與清除按鈕
    const searchInput = document.getElementById('search-input');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.searchKeyword = e.target.value;
        if (clearSearchBtn) {
          clearSearchBtn.classList.toggle('hidden', !state.searchKeyword.length);
        }
        if (state.searchKeyword.trim()) {
          state.currentMode = 'search';
          state.currentIndex = 0;
        } else if (state.currentMode === 'search') {
          state.currentMode = 'practice';
          state.currentIndex = 0;
        }
        updateActiveQuestions({ preserveShuffle: false });
        if (state.currentMode === 'practice') {
          restoreLastPracticeIndex();
        }
        saveViewState();
        render();
      });
    }
    if (clearSearchBtn && !clearSearchBtn.getAttribute('onclick')) {
      clearSearchBtn.addEventListener('click', () => window.clearSearch());
    }

    // 頁面重新整理或關閉前立即保存當前頁面與模擬考試狀態
    const persistBeforeUnload = () => {
      if (state.currentMode === 'exam' && state.exam.active) {
        saveExamState();
      } else {
        saveViewState();
      }
    };
    window.addEventListener('beforeunload', persistBeforeUnload);
    window.addEventListener('pagehide', persistBeforeUnload);
  }

  function switchMode(newMode) {
    if (state.currentMode === 'exam') {
      if (state.exam.active && !state.exam.submitted) {
        // 中途切換到其他模式時自動暫停並保留進度，之後可返回繼續或捨棄
        pauseExamState();
      } else {
        if (state.exam.timerId) {
          clearInterval(state.exam.timerId);
          state.exam.timerId = null;
        }
        state.exam.active = false;
        state.exam.submitted = false;
        state.exam.viewingScoreCard = false;
        state.exam.viewingHistoryId = null;
        state.exam.result = null;
        clearExamState();
      }
    }
    
    state.currentMode = newMode;
    state.currentIndex = 0;
    updateActiveQuestions({ preserveShuffle: false });
    restoreLastPracticeIndex();
    saveViewState();
    render();
  }

  function updateExamResumeCard() {
    const card = document.getElementById('exam-resume-card');
    const startBtn = document.getElementById('exam-start-btn');
    const summary = getUnfinishedExamSummary();

    if (!summary) {
      if (card) {
        card.classList.add('hidden');
        card.innerHTML = '';
      }
      if (startBtn) {
        startBtn.innerText = '開始考試';
        startBtn.className = 'px-5 py-2 text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition shadow-sm';
      }
      return;
    }

    const pct = Math.round((summary.answeredCount / Math.max(1, summary.total)) * 100);
    if (card) {
      card.classList.remove('hidden');
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs sm:text-sm font-bold text-blue-900 dark:text-blue-100">
            ⏸ 正在進行的模擬考試
          </span>
          <span class="text-xs font-mono font-semibold text-blue-700 dark:text-blue-300">
            ${summary.answeredCount} / ${summary.total} 題 · 剩餘 ${formatExamTime(summary.remainingSeconds)}
          </span>
        </div>
        <div class="w-full h-1.5 bg-blue-200/80 dark:bg-blue-900/70 rounded-full overflow-hidden mb-3">
          <div style="width: ${pct}%" class="h-full bg-blue-600 dark:bg-blue-400 rounded-full transition-all duration-300"></div>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" onclick="window.resumeExam()" class="flex-1 py-2.5 px-4 text-sm font-bold rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-md transition flex items-center justify-center gap-1.5">
            <span>▶</span> 繼續考試
          </button>
          <button type="button" onclick="window.discardExam()" class="py-2.5 px-3 text-xs font-semibold rounded-xl bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition shrink-0">
            🗑️ 捨棄
          </button>
        </div>
      `;
    }

    if (startBtn) {
      startBtn.innerText = '重新開始考試';
      startBtn.className = 'px-4 py-2 text-sm font-semibold border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded-xl transition';
    }
  }

  function openExamSetupModal() {
    const totalEl = document.getElementById('exam-modal-total-count');
    if (totalEl) totalEl.innerText = state.allQuestions.length;
    const tfSelect = document.getElementById('exam-tf-count');
    const mcSelect = document.getElementById('exam-mc-count');
    if (tfSelect) tfSelect.value = '20';
    if (mcSelect) mcSelect.value = '40';
    updateExamResumeCard();
    const modal = document.getElementById('exam-modal');
    if (modal) modal.classList.remove('hidden');
  }

  // 全域暴露給 HTML 點擊調用的函數
  window.handleSelectOption = answerQuestion;
  window.handleToggleBookmark = toggleBookmark;
  window.toggleOnlyUndone = function(checked) {
    state.onlyUndone = Boolean(checked);
    state.currentIndex = 0;
    updateActiveQuestions({ preserveShuffle: false });
    saveViewState();
    render();
  };
  window.clearSearch = function() {
    const searchInput = document.getElementById('search-input');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    if (clearSearchBtn) {
      clearSearchBtn.classList.add('hidden');
    }
    state.searchKeyword = '';
    if (state.currentMode === 'search') {
      state.currentMode = 'practice';
      state.currentIndex = 0;
    }
    updateActiveQuestions({ preserveShuffle: false });
    if (state.currentMode === 'practice') {
      restoreLastPracticeIndex();
    }
    saveViewState();
    render();
  };
  window.jumpToQuestion = function(idx) {
    state.currentIndex = idx;
    state.showAnswerSheet = false;
    if (state.currentMode === 'exam' && state.exam.submitted) {
      state.exam.viewingScoreCard = false;
    }
    if (state.currentMode === 'exam' && state.exam.active) saveExamState();
    else saveViewState();
    render();
  };
  window.handleQuickJump = function(val) {
    const num = parseInt(val, 10);
    if (!isNaN(num) && num >= 1 && num <= state.activeQuestions.length) {
      state.currentIndex = num - 1;
      if (state.currentMode === 'exam' && state.exam.active) saveExamState();
      else saveViewState();
      render();
    }
  };
  window.setAnswerSheetFilter = function(filter) {
    state.sheetFilter = filter;
    saveViewState();
    renderAnswerSheetModal();
  };
  window.jumpBySheetInput = function() {
    const input = document.getElementById('sheet-jump-input');
    if (!input) return;
    const maxTotal = state.activeQuestions.length;
    const num = parseInt(input.value, 10);
    if (!isNaN(num) && num >= 1 && num <= maxTotal) {
      window.jumpToQuestion(num - 1);
      input.value = '';
    } else {
      alert(`請輸入 1 到 ${maxTotal} 之間的有效題號！`);
    }
  };
  window.openExamAnswerSheet = function() {
    state.showAnswerSheet = true;
    saveViewState();
    renderAnswerSheetModal();
  };
  window.enterExamReviewMode = function() {
    if (state.currentMode === 'exam' && state.exam.submitted) {
      state.exam.viewingScoreCard = false;
      state.currentIndex = 0;
      saveViewState();
      render();
    }
  };
  window.showExamScoreCard = function() {
    if (state.currentMode === 'exam' && state.exam.submitted && state.exam.result) {
      state.exam.viewingScoreCard = true;
      saveViewState();
      render();
    }
  };
  window.openHistoryExamAnswerSheet = function(examId) {
    state.sheetFilter = 'all';
    if (openHistoryExamReview(examId, { showScoreCard: true, openAnswerSheet: true })) {
      document.getElementById('exam-modal')?.classList.add('hidden');
      render();
    }
  };
  window.openHistoryExamScoreCard = function(examId) {
    if (openHistoryExamReview(examId, { showScoreCard: true, openAnswerSheet: false })) {
      document.getElementById('exam-modal')?.classList.add('hidden');
      render();
    }
  };
  window.deleteExamHistory = function(examId) {
    if (!confirm("確定要刪除這筆模擬考試記錄嗎？")) return;
    const updated = (state.examHistory || []).filter(r => r.id !== examId);
    saveExamHistory(updated);
    if (state.currentMode === 'exam' && state.exam.submitted && state.exam.viewingHistoryId === examId) {
      state.currentMode = 'exam_history';
      state.exam.submitted = false;
      state.exam.viewingScoreCard = false;
      state.exam.viewingHistoryId = null;
      state.exam.result = null;
      updateActiveQuestions({ preserveShuffle: false });
    }
    saveUserData();
    saveViewState();
    render();
  };
  window.clearAllExamHistory = function() {
    if (!confirm("確定要清空本科目的全部模擬考試記錄嗎？此操作無法復原。")) return;
    saveExamHistory([]);
    if (state.currentMode === 'exam' && state.exam.submitted) {
      state.currentMode = 'exam_history';
      state.exam.submitted = false;
      state.exam.viewingScoreCard = false;
      state.exam.viewingHistoryId = null;
      state.exam.result = null;
      updateActiveQuestions({ preserveShuffle: false });
    }
    saveUserData();
    saveViewState();
    render();
  };
  window.openExamSetupModal = openExamSetupModal;
  window.switchToMode = switchMode;
  window.startNewExam = function() {
    startExam(20, 40);
  };
  window.reviewExamMistakes = function() {
    switchMode('mistakes');
  };
  window.viewImage = function(src) {
    const modal = document.getElementById('image-modal');
    const imgEl = document.getElementById('modal-expanded-img');
    if (modal && imgEl) {
      imgEl.src = src;
      modal.classList.remove('hidden');
    }
  };
  window.closeImageModal = function() {
    const modal = document.getElementById('image-modal');
    if (modal) modal.classList.add('hidden');
  };
  window.pauseExam = function() {
    pauseExamState();
    state.currentMode = 'practice';
    state.currentIndex = 0;
    updateActiveQuestions({ preserveShuffle: false });
    restoreLastPracticeIndex();
    saveViewState();
    render();
  };
  window.resumeExam = function() {
    document.getElementById('exam-modal')?.classList.add('hidden');
    if (state.currentMode === 'exam' && state.exam.active && !state.exam.submitted) {
      render();
      return;
    }
    if (!restoreExamState(true)) {
      alert("找不到可恢復的模擬考試紀錄，請重新開始測驗。");
      render();
      return;
    }
    render();
  };
  window.discardExam = function() {
    const hasUnfinished = Boolean(getUnfinishedExamSummary()) || (state.currentMode === 'exam' && state.exam.active);
    if (hasUnfinished && !confirm("確定要捨棄目前的模擬考試嗎？已作答紀錄與剩餘時間將會清除，無法復原。")) {
      return;
    }
    if (state.exam.timerId) {
      clearInterval(state.exam.timerId);
      state.exam.timerId = null;
    }
    clearExamState();
    state.exam.active = false;
    state.exam.submitted = false;
    state.exam.viewingScoreCard = false;
    state.exam.viewingHistoryId = null;
    state.exam.answers = {};
    state.exam.result = null;
    updateExamResumeCard();

    if (state.currentMode === 'exam') {
      state.currentMode = 'practice';
      state.currentIndex = 0;
      updateActiveQuestions({ preserveShuffle: false });
      restoreLastPracticeIndex();
      saveViewState();
    }
    render();
  };
  window.confirmStartExam = function() {
    if (getUnfinishedExamSummary() && !confirm("目前有一場尚未交卷的模擬考試，確定要捨棄舊試卷並開始新考試嗎？")) {
      return;
    }
    const tfCount = parseInt(document.getElementById('exam-tf-count')?.value || 20, 10);
    const mcCount = parseInt(document.getElementById('exam-mc-count')?.value || 40, 10);
    document.getElementById('exam-modal')?.classList.add('hidden');
    startExam(tfCount, mcCount);
  };
  window.closeExamModal = function() {
    document.getElementById('exam-modal')?.classList.add('hidden');
  };

  // 題目解析/筆記編輯操作
  // 科目切換
  window.switchSubject = function(subjId) {
    if (state.currentMode === 'exam') {
      if (state.exam.active && !state.exam.submitted) {
        // 切換科目時保留原科目的未交卷模擬考試為暫停狀態，切回該科目時仍可繼續
        pauseExamState();
      } else {
        saveViewState();
      }
      state.currentMode = 'practice';
    } else {
      saveViewState();
    }
    if (state.exam.timerId) {
      clearInterval(state.exam.timerId);
      state.exam.timerId = null;
    }
    state.exam.active = false;
    state.exam.submitted = false;
    state.exam.viewingScoreCard = false;
    state.exam.viewingHistoryId = null;
    state.exam.result = null;
    state.selectedCategory = 'all';
    state.selectedType = 'all';
    state.onlyUndone = false;
    state.searchKeyword = '';
    state.shuffleOrderIds = null;
    state.showAnswerSheet = false;
    state.sheetFilter = 'all';
    loadSubjectData(subjId);
  };

  // 匯出/匯入作答進度備份 (支援全科目完整備份與跨裝置智慧合併)
  window.exportProgress = function() {
    const subjects = ['mid_maintenance_electrician', 'junior_maintenance_electrician', 'junior_equipment_installer'];
    const backup = {
      version: '2.1',
      exportDate: new Date().toISOString(),
      currentSubject: state.currentSubject,
      subjects: {}
    };

    subjects.forEach(subj => {
      const pfx = `elec_${subj}_`;
      let hist = {};
      let mis = {};
      let bmk = [];
      let examHist = [];
      try {
        if (subj === state.currentSubject) {
          hist = state.history;
          mis = state.mistakes;
          bmk = Array.from(state.bookmarks);
          examHist = state.examHistory || [];
        } else {
          hist = JSON.parse(localStorage.getItem(pfx + 'history') || '{}');
          mis = JSON.parse(localStorage.getItem(pfx + 'mistakes') || '{}');
          bmk = JSON.parse(localStorage.getItem(pfx + 'bookmarks') || '[]');
          examHist = loadExamHistory(subj);
        }
      } catch (e) {}
      backup.subjects[subj] = { history: hist, mistakes: mis, bookmarks: bmk, examHistory: examHist };
    });

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `電工全題庫進度備份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  window.importProgress = function(input) {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target.result);
        const subjects = ['mid_maintenance_electrician', 'junior_maintenance_electrician', 'junior_equipment_installer'];

        if (data.subjects) {
          // 全科目格式 (v2.0+)
          subjects.forEach(subj => {
            const pfx = `elec_${subj}_`;
            const remote = data.subjects[subj];
            if (!remote) return;
            
            let localHist = {};
            let localMis = {};
            let localBmk = [];
            const localExamHist = loadExamHistory(subj);
            try {
              localHist = JSON.parse(localStorage.getItem(pfx + 'history') || '{}');
              localMis = JSON.parse(localStorage.getItem(pfx + 'mistakes') || '{}');
              localBmk = JSON.parse(localStorage.getItem(pfx + 'bookmarks') || '[]');
            } catch (err) {}

            const mergedHist = Object.assign({}, remote.history || {}, localHist);
            const mergedMis = Object.assign({}, remote.mistakes || {});
            Object.keys(localMis).forEach(qid => {
              mergedMis[qid] = Math.max(mergedMis[qid] || 0, localMis[qid]);
            });
            const mergedBmk = Array.from(new Set([...(remote.bookmarks || []), ...localBmk]));

            const examMap = new Map();
            [...(Array.isArray(remote.examHistory) ? remote.examHistory : []), ...localExamHist].forEach(item => {
              if (item && item.id && Array.isArray(item.questionIds) && !examMap.has(item.id)) {
                examMap.set(item.id, item);
              }
            });
            const mergedExamHist = Array.from(examMap.values())
              .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
              .slice(0, 50);

            localStorage.setItem(pfx + 'history', JSON.stringify(mergedHist));
            localStorage.setItem(pfx + 'mistakes', JSON.stringify(mergedMis));
            localStorage.setItem(pfx + 'bookmarks', JSON.stringify(mergedBmk));
            localStorage.setItem(getExamHistoryKey(subj), JSON.stringify(mergedExamHist));
          });
        } else {
          // 單一科目相容格式 (v1.0)
          if (data.history) state.history = Object.assign({}, data.history, state.history);
          if (data.mistakes) {
            Object.keys(data.mistakes).forEach(qid => {
              state.mistakes[qid] = Math.max(state.mistakes[qid] || 0, data.mistakes[qid]);
            });
          }
          if (data.bookmarks) {
            data.bookmarks.forEach(id => state.bookmarks.add(id));
          }
          saveUserData();
        }

        const prevQid = getCurrentQuestion()?.id;
        loadUserData();
        updateActiveQuestions({ preserveShuffle: true });
        if (state.currentMode !== 'exam' && prevQid) {
          const keptIdx = state.activeQuestions.findIndex(q => q.id === prevQid);
          if (keptIdx !== -1) state.currentIndex = keptIdx;
        }
        render();
        alert("進度已成功匯入並與本機智慧合併！");
      } catch (err) {
        alert("匯入失敗：檔案格式不正確！");
      }
      input.value = '';
    };
    reader.readAsText(file);
  };

  // 供雲端同步模組 (sync.js) 更新狀態後重新整理介面
  window.refreshCurrentSubjectData = function() {
    const prevQid = getCurrentQuestion()?.id;
    loadUserData();
    updateActiveQuestions({ preserveShuffle: true });
    if (state.currentMode !== 'exam' && prevQid) {
      const keptIdx = state.activeQuestions.findIndex(q => q.id === prevQid);
      if (keptIdx !== -1) state.currentIndex = keptIdx;
    }
    render();
  };

  // 啟動應用
  window.addEventListener('DOMContentLoaded', initData);
})();

