(() => {
  const STORAGE_KEY = 'taskflow.tasks.v1';

  /** @type {Array<{id:string,title:string,description:string,dueDate:string,dueTime:string,priority:'high'|'medium'|'low',completed:boolean,createdAt:number}>} */
  let tasks = [];
  let currentFilter = 'all';
  let searchQuery = '';
  let editingId = null;

  const $ = (id) => document.getElementById(id);
  const form = $('taskForm');
  const titleEl = $('title');
  const descEl = $('description');
  const dueDateEl = $('dueDate');
  const dueTimeEl = $('dueTime');
  const priorityEl = $('priority');
  const repeatEl = $('repeat');
  const categoryEl = $('category');
  const submitBtn = $('submitBtn');
  const cancelBtn = $('cancelBtn');
  const notifyBtn = $('notifyBtn');
  const searchInput = $('searchInput');
  const filtersEl = $('filters');
  const pendingList = $('pendingList');
  const completedList = $('completedList');
  const pendingEmpty = $('pendingEmpty');
  const completedEmpty = $('completedEmpty');
  const toast = $('toast');
  const themeToggle = $('themeToggle');

  const CATEGORIES = {
    general:  { label: 'General',  icon: '📌' },
    fitness:  { label: 'Fitness',  icon: '💪' },
    health:   { label: 'Health',   icon: '❤️' },
    food:     { label: 'Food',     icon: '🍱' },
    water:    { label: 'Water',    icon: '💧' },
    study:    { label: 'Study',    icon: '📚' },
    meetings: { label: 'Meetings', icon: '📅' },
  };

  // ---------- Theme ----------
  const THEME_KEY = 'taskflow.theme';
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    themeToggle.textContent = theme === 'light' ? '🌙' : '☀️';
    themeToggle.title = theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
  }
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || 'dark';
    applyTheme(saved);
  }
  themeToggle.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });

  // ---------- Storage ----------
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      tasks = raw ? JSON.parse(raw) : [];
    } catch { tasks = []; }
  }
  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  }

  // ---------- Utils ----------
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  function formatDateTime(date, time) {
    if (!date) return '';
    try {
      const dt = new Date(`${date}T${time || '00:00'}`);
      const opts = { month: 'short', day: 'numeric', year: 'numeric' };
      let out = dt.toLocaleDateString(undefined, opts);
      if (time) out += ' · ' + dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      return out;
    } catch { return date + (time ? ' ' + time : ''); }
  }

  function isOverdue(task) {
    if (task.completed || !task.dueDate) return false;
    const dt = new Date(`${task.dueDate}T${task.dueTime || '23:59'}`);
    return dt.getTime() < Date.now();
  }

  function showToast(msg, type = 'info') {
    toast.textContent = msg;
    toast.className = `toast show ${type}`;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { toast.className = 'toast'; }, 2600);
  }

  // ---------- CRUD ----------
  function addTask(data) {
    tasks.unshift({
      id: uid(),
      title: data.title,
      description: data.description,
      dueDate: data.dueDate,
      dueTime: data.dueTime,
      priority: data.priority,
      category: data.category || 'general',
      repeat: data.repeat || 'once',
      completed: false,
      createdAt: Date.now(),
      lastNotified: 0,
    });
    save(); render(); scheduleReminders();
    showToast('Task added successfully', 'success');
  }

  function updateTask(id, data) {
    const t = tasks.find(t => t.id === id);
    if (!t) return;
    Object.assign(t, data);
    t.lastNotified = 0;
    save(); render(); scheduleReminders();
    showToast('Task updated', 'success');
  }

  function deleteTask(id) {
    if (!confirm('Delete this task?')) return;
    tasks = tasks.filter(t => t.id !== id);
    save(); render();
    showToast('Task deleted', 'info');
  }

  function toggleComplete(id) {
    const t = tasks.find(t => t.id === id);
    if (!t) return;
    t.completed = !t.completed;
    save(); render();
    showToast(t.completed ? 'Task completed 🎉' : 'Marked as pending', t.completed ? 'success' : 'info');
  }

  function startEdit(id) {
    const t = tasks.find(t => t.id === id);
    if (!t) return;
    editingId = id;
    titleEl.value = t.title;
    descEl.value = t.description;
    dueDateEl.value = t.dueDate;
    dueTimeEl.value = t.dueTime;
    priorityEl.value = t.priority;
    categoryEl.value = t.category || 'general';
    repeatEl.value = t.repeat || 'once';
    submitBtn.textContent = 'Save Changes';
    cancelBtn.classList.remove('hidden');
    titleEl.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function cancelEdit() {
    editingId = null;
    form.reset();
    priorityEl.value = 'medium';
    categoryEl.value = 'general';
    repeatEl.value = 'once';
    submitBtn.textContent = '+ Add Task';
    cancelBtn.classList.add('hidden');
  }

  // ---------- Notifications & Reminders ----------
  const REPEAT_DAYS = {
    daily:    [0,1,2,3,4,5,6],
    weekdays: [1,2,3,4,5],
    weekends: [0,6],
    '3xweek': [1,3,5],
    '2xweek': [2,4],
    weekly:   null,
    once:     null,
  };

  function repeatLabel(r) {
    return ({
      once: 'Once', daily: 'Daily', weekdays: 'Weekdays',
      weekends: 'Weekends', '3xweek': '3×/week', '2xweek': '2×/week', weekly: 'Weekly'
    })[r] || 'Once';
  }

  async function requestNotifyPermission() {
    if (!('Notification' in window)) {
      showToast('Notifications not supported in this browser', 'error');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      showToast('Notifications enabled 🔔', 'success');
      notifyBtn.classList.add('hidden');
      scheduleReminders();
    } else {
      showToast('Notifications blocked', 'error');
    }
  }

  function shouldRemindNow(t, now) {
    if (t.completed || !t.dueTime) return false;
    const [h, m] = t.dueTime.split(':').map(Number);
    if (now.getHours() !== h || now.getMinutes() !== m) return false;
    const minuteKey = Math.floor(now.getTime() / 60000);
    if (t.lastNotified === minuteKey) return false;

    const r = t.repeat || 'once';
    if (r === 'once') {
      if (!t.dueDate) return false;
      const today = now.toISOString().slice(0,10);
      return today === t.dueDate;
    }
    if (r === 'weekly') {
      if (!t.dueDate) return false;
      const orig = new Date(t.dueDate + 'T00:00');
      return orig.getDay() === now.getDay();
    }
    const days = REPEAT_DAYS[r];
    return days ? days.includes(now.getDay()) : false;
  }

  function fireNotification(t) {
    t.lastNotified = Math.floor(Date.now() / 60000);
    save();
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('⏰ ' + t.title, {
          body: t.description || `Reminder for your ${CATEGORIES[t.category]?.label || 'task'}`,
          tag: t.id,
        });
      } catch {}
    }
    showToast('🔔 Reminder: ' + t.title, 'info');
  }

  function scheduleReminders() {
    if (scheduleReminders._timer) return;
    const tick = () => {
      const now = new Date();
      tasks.forEach(t => { if (shouldRemindNow(t, now)) fireNotification(t); });
    };
    scheduleReminders._timer = setInterval(tick, 20000);
    tick();
  }

  // ---------- Filtering ----------
  function getFilteredTasks() {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter(t => {
      if (q && !t.title.toLowerCase().includes(q)) return false;
      if (currentFilter.startsWith('cat:')) {
        return (t.category || 'general') === currentFilter.slice(4);
      }
      switch (currentFilter) {
        case 'pending': return !t.completed;
        case 'completed': return t.completed;
        case 'high':
        case 'medium':
        case 'low': return t.priority === currentFilter;
        default: return true;
      }
    });
  }

  // ---------- Rendering ----------
  function taskCard(t) {
    const overdue = isOverdue(t);
    const due = formatDateTime(t.dueDate, t.dueTime);
    const created = new Date(t.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `
      <article class="task ${t.completed ? 'completed' : ''}" data-id="${t.id}">
        <div class="task-top">
          <div>
            <div class="task-title">${escapeHtml(t.title)}</div>
            ${t.description ? `<div class="task-desc">${escapeHtml(t.description)}</div>` : ''}
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
            <span class="badge badge-cat">${CATEGORIES[t.category]?.icon || '📌'} ${CATEGORIES[t.category]?.label || 'General'}</span>
            <span class="badge badge-${t.priority}">${t.priority}</span>
            ${(t.repeat && t.repeat !== 'once') ? `<span class="badge badge-repeat">🔁 ${repeatLabel(t.repeat)}</span>` : ''}
            ${t.completed ? '<span class="badge badge-completed">Completed</span>' : ''}
            ${overdue ? '<span class="badge badge-overdue">Overdue</span>' : ''}
          </div>
        </div>
        <div class="task-meta">
          ${due ? `<span>📅 ${due}</span><span class="dot"></span>` : ''}
          <span>Created ${created}</span>
        </div>
        <div class="task-actions">
          <button class="icon-btn complete" data-action="toggle">${t.completed ? '↺ Undo' : '✓ Complete'}</button>
          <button class="icon-btn edit" data-action="edit">✎ Edit</button>
          <button class="icon-btn delete" data-action="delete">🗑 Delete</button>
        </div>
      </article>
    `;
  }

  function renderStats() {
    const total = tasks.length;
    const done = tasks.filter(t => t.completed).length;
    const pending = total - done;
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('statTotal').textContent = total;
    $('statCompleted').textContent = done;
    $('statPending').textContent = pending;
    $('statPercent').textContent = pct + '%';
    $('progressBar').style.width = pct + '%';
  }

  function render() {
    const visible = getFilteredTasks();
    const pend = visible.filter(t => !t.completed);
    const comp = visible.filter(t => t.completed);

    pendingList.innerHTML = pend.map(taskCard).join('');
    completedList.innerHTML = comp.map(taskCard).join('');

    $('pendingCount').textContent = pend.length;
    $('completedCount').textContent = comp.length;
    pendingEmpty.classList.toggle('hidden', pend.length > 0);
    completedEmpty.classList.toggle('hidden', comp.length > 0);

    renderStats();
  }

  // ---------- Events ----------
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = titleEl.value.trim();
    if (!title) {
      titleEl.focus();
      showToast('⚠ Task title cannot be empty', 'error');
      return;
    }
    const data = {
      title,
      description: descEl.value.trim(),
      dueDate: dueDateEl.value,
      dueTime: dueTimeEl.value,
      priority: priorityEl.value,
      category: categoryEl.value,
      repeat: repeatEl.value,
    };
    if (editingId) {
      updateTask(editingId, data);
      cancelEdit();
    } else {
      addTask(data);
      form.reset();
      priorityEl.value = 'medium';
      categoryEl.value = 'general';
      repeatEl.value = 'once';
    }
  });

  cancelBtn.addEventListener('click', cancelEdit);
  notifyBtn.addEventListener('click', requestNotifyPermission);

  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    render();
  });

  filtersEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    currentFilter = btn.dataset.filter;
    filtersEl.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
    render();
  });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('.task');
    if (!card) return;
    const id = card.dataset.id;
    const action = btn.dataset.action;
    if (action === 'toggle') toggleComplete(id);
    else if (action === 'edit') startEdit(id);
    else if (action === 'delete') deleteTask(id);
  });

  // ---------- Init ----------
  initTheme();
  load();
  render();
  if ('Notification' in window && Notification.permission === 'granted') {
    notifyBtn.classList.add('hidden');
  }
  scheduleReminders();
})();
