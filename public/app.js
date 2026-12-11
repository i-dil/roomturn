import { addDemoChore, cadences, categories, completeDemoChore, dateKey, exampleBoard, nextMember, roommateScores } from './board.mjs?v=3';

const $ = (selector) => document.querySelector(selector);
const savedId = 'roomturn.household';
const demoKey = 'roomturn.demo.v1';
const config = window.ROOMTURN_CONFIG;
const dialog = $('#dialog');
const form = $('#form');
const submit = $('#submit');
const errorBox = $('#form-error');
const available = Boolean(config?.supabaseUrl && config?.supabasePublishableKey);
const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const timeLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

let board = readDemo();
let household = null;
let filter = 'all';
let selectedMemberId;
let supabase;
let active = false;
let refreshToken = 0;
let modalHandler;
let toastTimeout;

function readDemo() {
  try {
    return JSON.parse(localStorage.getItem(demoKey)) || exampleBoard();
  } catch {
    return exampleBoard();
  }
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function nameOf(id) {
  return board.members.find((member) => member.id === id)?.name ?? 'Roommate';
}

function pendingInvite() {
  return new URLSearchParams(location.hash.slice(1)).get('invite');
}

function dueLabel(due, today) {
  const formatted = dateLabel.format(new Date(due + 'T12:00:00'));
  if (due === today) return 'Due today';
  return due < today ? 'Overdue · ' + formatted : 'Due ' + formatted;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { toast.hidden = true; }, 5200);
}

async function client() {
  if (!available) throw new Error('Connect a Supabase project to create or join a shared household.');
  if (!supabase) {
    supabase = import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm')
      .then(({ createClient }) => createClient(config.supabaseUrl, config.supabasePublishableKey))
      .catch((error) => {
        supabase = null;
        throw error;
      });
  }
  return supabase;
}

async function ensureSession() {
  const connection = await client();
  const { data, error } = await connection.auth.getSession();
  if (error) throw error;
  if (data.session) return;
  const signIn = await connection.auth.signInAnonymously();
  if (signIn.error) throw signIn.error;
}

async function rpc(name, parameters) {
  const connection = await client();
  const { data, error } = await connection.rpc(name, parameters);
  if (error) throw error;
  return data;
}

async function openHousehold(id) {
  const next = await rpc('rt_board', { p_household: id });
  refreshToken += 1;
  household = id;
  board = next;
  filter = 'all';
  localStorage.setItem(savedId, id);
  render();
}

async function refresh() {
  if (!household || active || dialog.open || document.hidden) return;
  const request = ++refreshToken;
  const next = await rpc('rt_board', { p_household: household });
  if (request === refreshToken && JSON.stringify(board) !== JSON.stringify(next)) {
    board = next;
    render();
  }
}

function render() {
  const today = dateKey();
  const tasks = board.chores.filter((chore) => !chore.completed_at);
  const yours = tasks.filter((chore) => chore.assignee_id === board.me);
  const due = tasks.filter((chore) => chore.due_on <= today).length;
  const who = board.members.find((member) => member.id === board.me)?.name;
  const roommate = filter === 'roommate' ? board.members.find((member) => member.id === selectedMemberId) : null;
  if (filter === 'roommate' && !roommate) filter = 'all';
  const roommateFilter = $('[data-filter="roommate"]');
  roommateFilter.hidden = !roommate;
  roommateFilter.textContent = roommate ? roommate.name + '’s turns' : '';
  $('#board-name').textContent = household ? board.name : 'Example household · demo';
  const householdAction = pendingInvite() ? 'Join household' : 'Create household';
  $('#household-button').textContent = household ? 'Invite roommates' : householdAction;
  $('#demo-button').textContent = household ? 'Try demo' : (localStorage.getItem(savedId) ? 'Back to household' : 'Reset demo');
  const visible = roommate ? tasks.filter((chore) => chore.assignee_id === roommate.id) : tasks;
  const summary = roommate
    ? [visible.filter((chore) => chore.due_on <= today).length + ' due now', visible.length + ' assigned to ' + roommate.name]
    : [due + ' due now', yours.length + ' assigned to ' + (household ? 'you' : who)];
  $('#summary').textContent = summary.join(' · ');
  $('#member-count').textContent = board.members.length;
  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  });
  const members = $('#members');
  const focusedMember = members.contains(document.activeElement) ? document.activeElement.dataset.member : null;
  members.replaceChildren(...board.members.map((member) => {
    const item = element('li');
    const button = element('button', '', 'member-button');
    button.type = 'button';
    button.dataset.member = member.id;
    const selected = filter === 'mine' && member.id === board.me || roommate?.id === member.id;
    button.setAttribute('aria-pressed', String(selected));
    const avatar = element('span', member.name.slice(0, 2).toUpperCase(), 'avatar');
    avatar.setAttribute('aria-hidden', 'true');
    const name = element('span', member.name, 'member-name');
    if (member.id === board.me && household) name.append(' ', element('span', '(you)', 'you'));
    const assigned = tasks.filter((chore) => chore.assignee_id === member.id).length;
    button.append(avatar, name, element('span', assigned + (assigned === 1 ? ' chore' : ' chores'), 'member-load'));
    item.append(button);
    return item;
  }));
  if (focusedMember) {
    [...members.querySelectorAll('button')].find((button) => button.dataset.member === focusedMember)?.focus({ preventScroll: true });
  }

  const list = $('#chores');
  const sorted = (filter === 'mine' ? yours : visible).slice().sort((a, b) => a.due_on.localeCompare(b.due_on));
  const cards = filter === 'done' ? board.history.map(renderFinished) : sorted.map((chore) => renderChore(chore, today));
  list.replaceChildren(...(cards.length ? cards : [element('p', {
    all: 'Your board is empty. Add a chore to get started.',
    mine: 'Nothing is assigned to you right now.',
    done: 'Completed chores will show up here.',
    roommate: roommate?.name + ' has no chores assigned right now.',
  }[filter], 'empty')]));

  const history = board.history.slice(0, 4).map((entry) => {
    const item = element('li');
    const next = entry.next_member_id ? ' · Next: ' + nameOf(entry.next_member_id) : '';
    const timestamp = element('time', timeLabel.format(new Date(entry.created_at)));
    timestamp.dateTime = entry.created_at;
    item.append(element('strong', nameOf(entry.member_id)), ' finished ' + entry.title + next, timestamp);
    return item;
  });
  $('#history').replaceChildren(...(history.length ? history : [element('li', 'No chores completed yet.')]));
  renderLeaderboard();
}

function renderLeaderboard() {
  const scores = roommateScores(board);
  const leaders = scores.filter((score) => score.rank === 1 && score.points > 0);
  const status = $('#leaderboard-status');
  if (!leaders.length) {
    status.textContent = 'Complete a chore to earn the first point.';
  } else if (leaders.length > 1) {
    status.textContent = leaders.length + ' roommates tied for first';
  } else {
    status.textContent = leaders[0].name + ' is in the lead';
  }
  $('#scores').replaceChildren(...scores.map((score) => {
    const row = element('li', '', score.rank === 1 && score.points ? 'score-leader' : '');
    row.append(
      element('span', score.points ? '#' + score.rank : '–', 'score-rank'),
      element('span', score.name, 'score-name'),
      element('span', score.points + (score.points === 1 ? ' pt' : ' pts'), 'score-points'),
    );
    return row;
  }));
}

function renderChore(chore, today) {
  const card = $('#chore-template').content.firstElementChild.cloneNode(true);
  const icon = card.querySelector('.category-icon');
  icon.textContent = categories[chore.category];
  icon.dataset.category = chore.category;
  const meta = card.querySelector('.chore-meta');
  const due = element('span', dueLabel(chore.due_on, today), chore.due_on < today ? 'past-due' : '');
  meta.append(chore.category + ' · ' + cadences[chore.cadence] + ' · ', due);
  card.querySelector('h3').textContent = chore.title;
  const handoff = card.querySelector('.handoff');
  handoff.append('Up now: ', element('strong', nameOf(chore.assignee_id)));
  if (chore.cadence) handoff.append(' · Then: ' + nextMember(board, chore.assignee_id).name);
  const complete = card.querySelector('.complete');
  complete.textContent = '✓ Mark done';
  complete.setAttribute('aria-label', 'Mark ' + chore.title + ' done');
  complete.addEventListener('click', () => completeChore(chore, complete));
  return card;
}

function renderFinished(entry) {
  const card = $('#chore-template').content.firstElementChild.cloneNode(true);
  card.querySelector('.category-icon').textContent = '✓';
  card.querySelector('.chore-meta').textContent = 'Done · ' + dateLabel.format(new Date(entry.created_at));
  card.querySelector('h3').textContent = entry.title;
  const next = entry.next_member_id ? ' · Next: ' + nameOf(entry.next_member_id) : '';
  card.querySelector('.handoff').textContent = 'Completed by ' + nameOf(entry.member_id) + next;
  card.querySelector('.complete').remove();
  return card;
}

async function completeChore(chore, button) {
  if (active) return;
  active = true;
  refreshToken += 1;
  button.disabled = true;
  const today = dateKey();
  try {
    let next;
    if (household) {
      await rpc('rt_complete_chore', { p_household: household, p_chore: chore.id, p_version: chore.version, p_today: today });
      const snapshot = await rpc('rt_board', { p_household: household }).catch(() => null);
      if (snapshot) {
        board = snapshot;
        const updatedChore = board.chores.find((item) => item.id === chore.id);
        if (updatedChore?.cadence) next = board.members.find((member) => member.id === updatedChore.assignee_id);
      }
    } else {
      next = completeDemoChore(board, chore, today);
      localStorage.setItem(demoKey, JSON.stringify(board));
    }
    render();
    showToast(next ? 'Chore done. ' + next.name + ' is up next!' : 'Chore marked done.');
  } catch (error) {
    showToast(error.message || 'Could not update the chore.');
  } finally {
    active = false;
    button.disabled = false;
  }
}

function input(name, details) {
  const control = document.createElement('input');
  Object.assign(control, { name, required: true, ...details });
  return control;
}

function select(name, options, selected) {
  const control = document.createElement('select');
  control.name = name;
  for (const [value, label] of options) control.add(new Option(label, value, false, String(value) === String(selected)));
  return control;
}

function field(label, control) {
  const wrapper = element('label', label);
  wrapper.append(control);
  return wrapper;
}

function modal(title, label, fields, handler) {
  if (active || dialog.open) return;
  refreshToken += 1;
  $('#dialog-title').textContent = title;
  $('#fields').replaceChildren(...fields);
  submit.textContent = label;
  errorBox.hidden = true;
  modalHandler = handler;
  dialog.showModal();
}

function nameField() {
  return field('Your name', input('name', { placeholder: 'e.g. Mia', maxLength: 28 }));
}

function openCreate() {
  modal('Create your household', 'Create household', [
    field('Household name', input('household', { placeholder: 'e.g. Maple Street', maxLength: 48 })),
    nameField(),
  ], async (values) => {
    await ensureSession();
    const id = await rpc('rt_create', { p_household: values.household.trim(), p_name: values.name.trim() });
    localStorage.setItem(savedId, id);
    await openHousehold(id);
    showToast('Household created. Use Invite roommates to share it.');
  });
}

function openJoin() {
  const inviteCode = pendingInvite();
  modal('Join your household', 'Join household', [nameField()], async (values) => {
    await ensureSession();
    const id = await rpc('rt_join', { p_invite: inviteCode, p_name: values.name.trim() });
    await openHousehold(id);
    history.replaceState(null, '', location.pathname + location.search);
    showToast('You joined ' + board.name + '.');
  });
}

function openInvite() {
  const link = new URL(location.href);
  link.hash = new URLSearchParams({ invite: board.invite }).toString();
  const control = input('link', { readOnly: true, value: link.href });
  modal('Invite your roommates', 'Copy invite link', [
    element('p', 'Anyone with this link can join your household.'),
    field('Invite link', control),
  ], async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      showToast('Invite link copied.');
    } catch {
      control.select();
      throw new Error('Copy the selected link to share it.');
    }
  });
}

function openAdd() {
  modal('Add a chore', 'Add chore', [
    field('Chore name', input('title', { placeholder: 'e.g. Take out the trash', maxLength: 64 })),
    field('Room', select('category', Object.keys(categories).map((category) => [category, category]))),
    field('First turn', select('assignee', board.members.map((member) => [member.id, member.name]), board.me)),
    field('First due date', input('due', { type: 'date', value: dateKey(), min: '2000-01-01', max: '9999-12-31' })),
    field('Repeat', select('cadence', Object.entries(cadences), 7)),
  ], async (values) => {
    const fields = {
      title: values.title.trim(), category: values.category, assignee_id: values.assignee,
      due_on: values.due, cadence: Number(values.cadence),
    };
    if (!fields.title) throw new Error('Enter a chore name.');
    if (household) {
      await rpc('rt_add_chore', {
        p_household: household, p_title: fields.title, p_category: fields.category,
        p_assignee: fields.assignee_id, p_cadence: fields.cadence, p_due: fields.due_on,
      });
      board = await rpc('rt_board', { p_household: household }).catch(() => board);
    } else {
      addDemoChore(board, fields);
      localStorage.setItem(demoKey, JSON.stringify(board));
    }
    filter = 'all';
    render();
    showToast('Chore added.');
  });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (active) return;
  submit.disabled = true;
  errorBox.hidden = true;
  active = true;
  try {
    const values = Object.fromEntries(new FormData(form));
    if ('name' in values && !values.name.trim()) throw new Error('Enter your name.');
    if ('household' in values && !values.household.trim()) throw new Error('Enter a household name.');
    await modalHandler(values);
    dialog.close();
  } catch (error) {
    errorBox.textContent = error.message || 'Something went wrong. Try again.';
    errorBox.hidden = false;
  } finally {
    active = false;
    submit.disabled = false;
  }
});

dialog.addEventListener('cancel', (event) => { if (active) event.preventDefault(); });
$('.close').addEventListener('click', () => { if (!active) dialog.close(); });
$('.filters').addEventListener('click', (event) => {
  const selected = event.target.closest('[data-filter]');
  if (!selected) return;
  filter = selected.dataset.filter;
  render();
});
$('#members').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-member]');
  if (!button) return;
  selectedMemberId = button.dataset.member;
  filter = button.getAttribute('aria-pressed') === 'true' ? 'all' : selectedMemberId === board.me ? 'mine' : 'roommate';
  render();
  const heading = $('#chores-title');
  if (heading.getBoundingClientRect().top < 0) heading.focus();
});
$('#add-button').addEventListener('click', openAdd);
$('#household-button').addEventListener('click', () => {
  if (household) openInvite();
  else if (pendingInvite()) openJoin();
  else openCreate();
});
$('#demo-button').addEventListener('click', async () => {
  if (active) return;
  const id = localStorage.getItem(savedId);
  if (!household && id) {
    active = true;
    try { await openHousehold(id); } catch (error) { showToast(error.message); } finally { active = false; }
    return;
  }
  refreshToken += 1;
  if (!household) localStorage.removeItem(demoKey);
  household = null;
  filter = 'all';
  board = readDemo();
  render();
  showToast('You’re using the example household.');
});

render();
if (pendingInvite()) {
  openJoin();
} else if (available && localStorage.getItem(savedId)) {
  active = true;
  openHousehold(localStorage.getItem(savedId)).catch((error) => showToast(error.message)).finally(() => { active = false; });
}
window.setInterval(() => refresh().catch(() => {}), 5000);
window.addEventListener('focus', () => refresh().catch(() => {}));
