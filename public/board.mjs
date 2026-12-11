export const categories = {
  Kitchen: '🍽️',
  Bathroom: '🫧',
  'Living room': '🛋️',
  'Whole home': '🧹',
};

export const cadences = {
  0: 'One-time',
  1: 'Daily',
  3: 'Every 3 days',
  7: 'Weekly',
  14: 'Every 2 weeks',
  30: 'Every 30 days',
};

export function dateKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

export function offsetDate(date, days) {
  const result = new Date(date + 'T12:00:00');
  result.setDate(result.getDate() + days);
  return dateKey(result);
}

export function nextMember(board, assignee) {
  const index = board.members.findIndex((member) => member.id === assignee);
  return board.members[(index + 1) % board.members.length];
}

export function roommateScores(board) {
  const points = new Map();
  for (const completion of board.history.slice(0, 30)) {
    points.set(completion.member_id, (points.get(completion.member_id) ?? 0) + 1);
  }
  const scores = board.members.map((member) => ({ ...member, points: points.get(member.id) ?? 0 }));
  scores.sort((a, b) => b.points - a.points);
  let rank = 1;
  return scores.map((score, index) => {
    if (index > 0 && score.points < scores[index - 1].points) rank = index + 1;
    return { ...score, rank };
  });
}

export function addDemoChore(board, fields) {
  board.chores.push({ id: crypto.randomUUID(), version: 0, completed_at: null, ...fields });
}

export function completeDemoChore(board, chore, today) {
  const next = chore.cadence ? nextMember(board, chore.assignee_id) : null;
  const timestamp = new Date().toISOString();
  board.history.unshift({
    id: chore.id + '-' + chore.version,
    title: chore.title,
    member_id: board.me,
    next_member_id: next?.id,
    created_at: timestamp,
  });
  if (next) {
    chore.assignee_id = next.id;
    chore.due_on = offsetDate(chore.due_on > today ? chore.due_on : today, chore.cadence);
  } else {
    chore.completed_at = timestamp;
  }
  chore.version += 1;
  board.history = board.history.slice(0, 30);
  return next;
}

export function exampleBoard(today = dateKey()) {
  const members = [
    { id: 'mia', name: 'Mia' },
    { id: 'leah', name: 'Leah' },
    { id: 'jordan', name: 'Jordan' },
  ];
  const examples = [
    ['Take out the trash', 'Kitchen', 'mia', 3, 0],
    ['Wipe the kitchen counters', 'Kitchen', 'leah', 1, 0],
    ['Clean the bathroom', 'Bathroom', 'jordan', 7, 1],
    ['Vacuum the living room', 'Living room', 'mia', 7, 3],
    ['Pick up dish soap', 'Whole home', 'leah', 0, 4],
  ];
  return {
    name: 'Example household', me: 'mia', members,
    chores: examples.map(([title, category, assignee_id, cadence, offset], index) => ({
      id: 'example-' + index, title, category, assignee_id, cadence,
      due_on: offsetDate(today, offset), version: 0, completed_at: null,
    })),
    history: [
      { id: 'example-history', title: 'Restock the toilet paper', member_id: 'jordan', created_at: new Date().toISOString() },
    ],
  };
}
