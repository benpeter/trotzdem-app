// An example: tickets of a made-up service become tasks. See docs/plugins.md.
const API = 'https://desk.acme.example/api';

async function get(request, path) {
  const res = await request(`${API}${path}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Acme Desk answered ${res.status}`);
  return res.json();
}

// All that waits for the person now. A ticket that comes back later has another id, by when it last changed hands.
export async function news({ request, settings, allowed }) {
  const { tickets } = await get(request, '/tickets?waiting_for=me');
  return {
    items: tickets
      .filter((t) => (!settings.teams.length || settings.teams.includes(t.team)) && (settings.questions || t.kind !== 'question'))
      .map((t) => ({
        id: `${t.number} ${t.waiting_since}`,
        url: t.url,
        name: `Desk ${t.number}`,
        title: t.title,
        lead: t.kind === 'question' ? 'Answer' : null,
        at: t.waiting_since,
        set: { ...settings.customers[t.customer], ...settings.urgency[t.urgency], due: t.due, top3: settings.top3 && allowed.top3 && t.urgency === 'high' },
      })),
  };
}

// Which of these are over, and why.
export async function state({ request, ids }) {
  const gone = [];
  for (const id of ids) {
    const t = await get(request, `/tickets/${encodeURIComponent(id.split(' ')[0])}`);
    if (t.closed) gone.push({ id, word: 'closed' });
    else if (t.waiting_for !== 'me') gone.push({ id, word: `waits for ${t.waiting_for}` });
  }
  return { gone };
}

export async function options({ request, name }) {
  const list = await get(request, `/${name}`);
  return list.map((x) => ({ value: x.id, label: x.name }));
}
