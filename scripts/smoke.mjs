import {sampleMinutes,paragraphCount} from './sample-minutes.mjs';
import assert from 'node:assert/strict';

const base = process.env.API_BASE_URL || 'http://localhost:3001/api';
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'admin12345';
let token = '';
async function call(route, method = 'GET', body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const response = await fetch(`${base}/${route}`, { method, headers, body: payload });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const auth = await call('auth/login', 'POST', { username: 'admin', password });
token = auth.token;
const file = await sampleMinutes();
const form = new FormData();
form.append('file', new Blob([file]), '示例活动纪要.docx');
const source = await call('sources/file', 'POST', form);
assert.equal(source.paragraph_count, paragraphCount);
const analysis = await call(`sources/${source.id}/analyze`, 'POST', {});
const proposal = await call(`proposals/${analysis.proposal_id}`);
assert.ok(proposal.items.length >= 10);
const eventItem = proposal.items.find(item => item.kind === 'event.create');
assert.equal(eventItem.payload.canonical_name, null);
assert.equal(eventItem.payload.time_spec.date.value, null);
assert.equal(eventItem.payload.time_spec.time_of_day.start, '13:30');
assert.equal(eventItem.payload.location_spec.value, '示例楼104');
assert.equal(proposal.items.filter(item => item.kind === 'staffing.create').length, 4);
assert.equal(proposal.items.filter(item => item.kind === 'agenda.create').length, 4);
const half = proposal.items.slice(0, 5).map(item => item.id);
await call(`proposals/${proposal.id}/batch-review`, 'POST', { item_ids: half, decision: 'accepted' });
const mid = await call(`proposals/${proposal.id}`);
assert.equal(mid.items.filter(item => item.review_status === 'accepted').length, 5);
const later=mid.items.find(item=>item.review_status==='pending');
await call(`proposals/items/${later.id}/review`,'POST',{decision:'deferred'});
assert.ok((await call('proposals')).find(item=>item.id===proposal.id)?.pending_count > 0);
await call(`proposals/items/${later.id}/review`,'POST',{decision:'accepted'});
await call(`proposals/${proposal.id}/batch-review`, 'POST', { item_ids: mid.items.filter(item => item.review_status === 'pending' && item.id!==later.id).map(item => item.id), decision: 'accepted' });
const key = crypto.randomUUID();
const executed = await call(`proposals/${proposal.id}/execute`, 'POST', {}, { 'Idempotency-Key': key });
const replay = await call(`proposals/${proposal.id}/execute`, 'POST', {}, { 'Idempotency-Key': key });
assert.deepEqual(replay, executed);
const projects = await call('projects');
assert.equal(projects.filter(p => p.name === '新骨营').length, 1);
const project = await call(`projects/${projects.find(p => p.name === '新骨营').id}`);
assert.equal(project.events.length, 1);
const event = await call(`events/${project.events[0].id}`);
assert.equal(event.canonical_name, null);
assert.equal(event.agenda.length, 4);
assert.equal(event.staffing.length, 4);
const calendar = await call('calendar');
assert.ok(calendar.pending.some(x => x.id === event.id));
assert.ok(!calendar.dated.some(x => x.id === event.id));
const task = project.tasks.find(t => t.title === '确定游戏方案');
assert.ok(task);
const next = await call(`tasks/${task.id}/transitions`, 'POST', { to:'in_progress', expected_version:task.version });
assert.equal(next.workflow_state, 'in_progress');
const deleted = await call(`task/${task.id}`, 'DELETE');
assert.equal(deleted.deleted, true);
await call(`admin/restore/task/${task.id}`, 'POST', {});
assert.equal((await call(`tasks/${task.id}`)).workflow_state, 'in_progress');
console.log(JSON.stringify({ source:source.id, proposal:proposal.id, items:proposal.items.length, executed:executed.results.length,
  project:project.id, event:event.id, agenda:event.agenda.length, staffing:event.staffing.length, calendar_pending:calendar.pending.length }, null, 2));
