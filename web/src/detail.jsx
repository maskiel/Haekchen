import * as m from './model.js'
import * as act from './actions.js'
import { dispatch, showToast } from './store.js'
import { AddTask, dueLabel, linkLabel } from './tasks.jsx'
import { Check, Icon, IconButton, LazyText, tagColor } from './ui.jsx'

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return m.isoDate(d) }

export function Detail({ ctx, task, onClose, focusSub }) {
  const { ix, state } = ctx
  const kids = ix.children(task.id)
  const followers = ix.followers(task.id)
  const prev = ix.byId.get(task.afterId)
  const waiting = m.isHidden(ix, task)
  const parents = m.ancestors(ix, task)
  const chained = new Set([task.afterId, ...followers.map((f) => f.id)])
  const blocked = new Set([task.id, ...m.descendants(ix, task.id).map((t) => t.id)])
  const parentChoices = state.tasks.filter((t) => t.listId === task.listId && !blocked.has(t.id) && (!t.done || t.id === task.parentId)
    && ![t, ...m.ancestors(ix, t)].some((a) => chained.has(a.id)))
  const label = (t) => [...m.ancestors(ix, t).reverse(), t].map((x) => x.title).join(' › ').slice(0, 90)
  const links = m.noteLinks(task.note ?? '')
  const creator = state.users.find((u) => u.id === task.createdBy)
  const set = (fields) => act.patch(task.id, fields)
  const sorted = !parents.length && !!ctx.sorts[task.listId] // dann hätte Verschieben keine sichtbare Wirkung
  const listTags = m.listTags(state.tasks, task.listId)
  const mine = new Set(m.tagsOf(task).map(m.tagKey))
  const inherited = m.cleanTags(parents.flatMap(m.tagsOf)).filter((t) => !mine.has(m.tagKey(t)))
  const toggleTag = (t) => set({ tags: mine.has(m.tagKey(t)) ? m.tagsOf(task).filter((x) => m.tagKey(x) !== m.tagKey(t)) : m.cleanTags([...m.tagsOf(task), t], listTags) })

  return (
    <aside class="detail" aria-label="Aufgabe bearbeiten">
      <div class="detail-bar">
        <IconButton icon="back" label="Schließen" onClick={onClose} />
        <span class="crumbs">{parents.length ? parents.reverse().map((p) => <button key={p.id} onClick={() => ctx.openTask(p.id)}>{p.title}</button>) : state.lists.find((l) => l.id === task.listId)?.name}</span>
        {!sorted && <><IconButton icon="up" size={18} label="Nach oben" onClick={() => act.shift(ix, task, -1)} />
          <IconButton icon="down" size={18} label="Nach unten" onClick={() => act.shift(ix, task, 1)} /></>}
      </div>
      <div class="detail-scroll">
        <section class="card title-card">
          {waiting ? <span class="check waiting"><Icon name="clock" size={14} /></span> : <Check done={task.done} title={task.title} onToggle={() => act.toggle(ix, task)} />}
          <LazyText multiline single class={task.done ? 'title-input is-done' : 'title-input'} aria-label="Titel" maxlength={500} value={task.title}
            onSave={(v) => (v.trim() ? set({ title: v.replace(/\s*\n\s*/g, ' ').trim() }) : false)} />
          <IconButton icon="star" active={task.important} label="Wichtig" onClick={() => set({ important: !task.important })} />
        </section>

        <section class="card">
          <h3><Icon name="note" size={17} />Notizen</h3>
          <LazyText multiline class="plain note" aria-label="Notizen" placeholder="Links, Zusatzinfos, Erklärungen …" maxlength={20000} value={task.note} onSave={(note) => set({ note })} />
          {links.length > 0 && <div class="note-links">{links.map((l) => <a key={l} href={l} target="_blank" rel="noreferrer noopener"><Icon name="link" size={15} /><span>{l.replace(/^https?:\/\/(www\.)?/i, '')}</span></a>)}</div>}
          <div class="line">
            <LazyText class="plain" aria-label="Link" placeholder="Hauptlink, in der Liste antippbar" inputmode="url" autocapitalize="off" maxlength={2000} value={task.link} onSave={(v) => {
              const link = m.normalizeLink(v)
              if (link === null) { showToast('Das sieht nicht nach einem Link aus.'); return false }
              set({ link })
            }} />
            {task.link && <a class="open-link" href={task.link} target="_blank" rel="noreferrer noopener" title={linkLabel(task.link)}>Öffnen</a>}
          </div>
        </section>

        <section class="card">
          <h3><Icon name="tag" size={17} />Tags{inherited.length > 0 && <em>geerbt: {inherited.join(', ')}</em>}</h3>
          {listTags.length > 0 && <div class="tag-pick">{listTags.map((t) => <button key={t} type="button" class={`tag-btn ${mine.has(m.tagKey(t)) ? 'only' : ''}`} data-color={tagColor(t)} aria-pressed={mine.has(m.tagKey(t))}
            onClick={() => toggleTag(t)}>{mine.has(m.tagKey(t)) && <Icon name="check" size={14} />}{t}</button>)}</div>}
          <AddTask small placeholder="Neuer Tag, z. B. LIDL" onAdd={(raw) => set({ tags: m.cleanTags([...m.tagsOf(task), ...raw.split(/[,;\n]/)], listTags) })} />
        </section>

        <section class="card">
          <h3><Icon name="tree" size={17} />Unteraufgaben
            {kids.length > 1 && <label class="switch" title="Jede Unteraufgabe erscheint erst, wenn die vorige erledigt ist">
              <input type="checkbox" checked={act.isSequence(kids)} onChange={(e) => act.setSequence(ix, kids, e.target.checked)} />nacheinander</label>}
          </h3>
          {kids.map((k) => (
            <div class={`mini ${k.done ? 'is-done' : ''} ${m.isHidden(ix, k) ? 'is-waiting' : ''}`} key={k.id}>
              {m.isHidden(ix, k) ? <span class="check waiting"><Icon name="clock" size={14} /></span> : <Check done={k.done} title={k.title} onToggle={() => act.toggle(ix, k)} />}
              <button onClick={() => ctx.openTask(k.id)}>{k.title}</button>
              <IconButton icon="x" size={15} label={`${k.title} löschen`} onClick={() => act.remove(ix, [k.id])} />
            </div>
          ))}
          <AddTask key={task.id + focusSub} small tags={listTags} autoFocus={!!focusSub} placeholder="Unteraufgabe hinzufügen" onAdd={(raw) => act.addTasks(ix, raw, { listId: task.listId, parentId: task.id })} />
        </section>

        <section class="card">
          <h3><Icon name="chain" size={17} />Kette</h3>
          <label class="line"><span>Erst nach</span>
            <select value={task.afterId && prev ? task.afterId : ''} onChange={(e) => set({ afterId: e.target.value || null })}>
              <option value="">Keiner anderen Aufgabe</option>
              {m.predecessorCandidates(ix, task, state.tasks).map((t) => <option key={t.id} value={t.id}>{label(t)}</option>)}
            </select>
          </label>
          {followers.map((f) => (
            <div class={`mini ${f.done ? 'is-done' : ''}`} key={f.id}>
              <span class="arrow">danach</span><button onClick={() => ctx.openTask(f.id)}>{f.title}</button>
              <IconButton icon="x" size={15} label={`${f.title} aus der Kette lösen`} onClick={() => act.patch(f.id, { afterId: null })} />
            </div>
          ))}
          <AddTask small tags={listTags} placeholder="Danach kommt …" onAdd={(raw) => act.addFollower(ix, task, raw)} />
        </section>

        <section class="card">
          <h3><Icon name="calendar" size={17} />Fällig{task.due && <em>{dueLabel(task.due)}</em>}</h3>
          <div class="line chips">
            <button class={task.due === day(0) ? 'on' : ''} onClick={() => set({ due: day(0) })}>Heute</button>
            <button class={task.due === day(1) ? 'on' : ''} onClick={() => set({ due: day(1) })}>Morgen</button>
            <input type="date" aria-label="Fälligkeitsdatum" value={task.due ?? ''} onChange={(e) => (e.target.value === '' || /^\d{4}-/.test(e.target.value)) && set({ due: e.target.value || null })} />
            {task.due && <IconButton icon="x" size={16} label="Datum entfernen" onClick={() => set({ due: null })} />}
          </div>
        </section>

        <section class="card">
          <h3><Icon name="move" size={17} />Einordnen</h3>
          <label class="line"><span>Liste</span>
            <select value={task.listId} onChange={(e) => { dispatch(m.moveToList(ix, task, e.target.value, m.endPosition(ix.roots(e.target.value)))); ctx.openList(e.target.value, task.id) }}>
              {state.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label class="line"><span>Gehört zu</span>
            <select value={task.parentId ?? ''} onChange={(e) => set({ parentId: e.target.value || null, position: m.endPosition(e.target.value ? ix.children(e.target.value) : ix.roots(task.listId)) })}>
              <option value="">Oberste Ebene</option>
              {parentChoices.map((t) => <option key={t.id} value={t.id}>{label(t)}</option>)}
            </select>
          </label>
        </section>
      </div>
      <footer>
        <span>{creator ? `Von ${creator.name}, ` : 'Erstellt am '}{new Date(task.createdAt).toLocaleDateString('de-DE')}</span>
        <button class="danger-btn" onClick={() => { act.remove(ix, [task.id]); onClose() }}><Icon name="trash" size={17} />Löschen</button>
      </footer>
    </aside>
  )
}
