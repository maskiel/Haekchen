import { useRef, useState } from 'preact/hooks'
import * as m from './model.js'
import * as act from './actions.js'
import { Check, Icon, IconButton, Swipe, tagColor } from './ui.jsx'

export function dueLabel(due) {
  const days = Math.round((new Date(due + 'T12:00') - new Date(m.isoDate() + 'T12:00')) / 864e5)
  if (days === 0) return 'Heute'
  if (days === 1) return 'Morgen'
  if (days === -1) return 'Gestern'
  return new Date(due + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', ...(Math.abs(days) > 300 && { year: 'numeric' }) })
}
export const linkLabel = (l) => l.replace(/^(https?:\/\/(www\.)?|mailto:|tel:)/i, '').replace(/[/?#].*$/, '')

function Meta({ ctx, task, context }) {
  const { ix, state } = ctx
  const p = m.progress(ix, task.id)
  const waiting = m.isWaiting(ix, task)
  const next = !task.done && !waiting && m.chainAfter(ix, task.id).filter((t) => !t.done)
  const list = state.lists.find((l) => l.id === task.listId)
  const items = [
    context && <span key="c">{[list?.name, ...m.ancestors(ix, task).reverse().map((a) => a.title)].join(' › ')}</span>,
    ...m.tagsOf(task).map((t) => <span key={'#' + t} class="tag" data-color={tagColor(t)}>{t}</span>),
    waiting && <span key="w"><Icon name="clock" size={13} />wartet auf „{ix.byId.get(task.afterId).title}“</span>,
    p.total > 0 && <span key="p">{p.done} von {p.total}</span>,
    task.due && <span key="d" class={!task.done && task.due < m.isoDate() ? 'overdue' : ''}><Icon name="calendar" size={13} />{dueLabel(task.due)}</span>,
    task.link && <a key="l" href={task.link} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}><Icon name="link" size={13} />{linkLabel(task.link)}</a>,
    task.note && <span key="n" class="note-hint"><Icon name="note" size={13} /><span>{task.note.trim().split('\n')[0].slice(0, 120) || 'Notiz'}</span></span>,
    next?.length > 0 && <span key="f" title={next.map((t) => t.title).join(' → ')}><Icon name="chain" size={13} />{next.length === 1 ? `danach: ${next[0].title}` : `${next.length} folgen`}</span>,
    task.done && list?.members.length > 1 && task.doneBy && <span key="b">von {state.users.find((u) => u.id === task.doneBy)?.name ?? 'jemandem'}</span>,
  ].filter(Boolean)
  return items.length ? <div class="meta">{items}</div> : null
}

export function TaskRow({ ctx, task, context, toggleKids, open, kids }) {
  const waiting = m.isHidden(ctx.ix, task)
  return (
    <Swipe onDelete={() => act.removeWithSubs(ctx.ix, task)}><div class={`row ${task.done ? 'is-done' : ''} ${waiting ? 'is-waiting' : ''} ${ctx.taskId === task.id ? 'selected' : ''}`} onClick={() => ctx.openTask(task.id)}>
      {waiting ? <span class="check waiting" title="Wartet noch"><Icon name="clock" size={14} /></span>
        : <Check done={task.done} title={task.title} onToggle={() => act.toggle(ctx.ix, task)} />}
      <div class="row-text">
        <button type="button" class="row-title" onClick={(e) => { e.stopPropagation(); ctx.openTask(task.id) }}>{task.title}</button>
        <Meta ctx={ctx} task={task} context={context} />
      </div>
      {kids && <IconButton icon="chevron" class={`twist ${open ? 'open' : ''}`} label={open ? 'Unteraufgaben einklappen' : 'Unteraufgaben ausklappen'} onClick={(e) => { e.stopPropagation(); toggleKids() }} />}
      <IconButton icon="star" active={task.important} label={task.important ? 'Nicht mehr wichtig' : 'Als wichtig markieren'} onClick={(e) => { e.stopPropagation(); act.patch(task.id, { important: !task.important }) }} />
    </div></Swipe>
  )
}

export function Branch({ ctx, task }) {
  const kids = ctx.ix.children(task.id).filter((k) => ctx.visible(k) && (ctx.showWaiting || !m.isWaiting(ctx.ix, k)))
  const open = !ctx.collapsed[task.id]
  return (
    <li>
      <TaskRow ctx={ctx} task={task} kids={kids.length > 0} open={open} toggleKids={() => ctx.setCollapsed({ ...ctx.collapsed, [task.id]: open || undefined })} />
      {open && kids.length > 0 && <ul class="kids">{kids.map((k) => <Branch key={k.id} ctx={ctx} task={k} />)}</ul>}
    </li>
  )
}

/** Filterleiste: Antippen wechselt zwischen „nur diese“, „ausblenden“ und „egal“. */
export function TagBar({ tags, filter, setFilter }) {
  const next = { undefined: 1, 1: -1, [-1]: undefined }
  const says = { undefined: 'nicht gefiltert', 1: 'nur diese anzeigen', [-1]: 'ausgeblendet' }
  return (
    <div class="tag-bar" role="group" aria-label="Nach Tags filtern">
      {[...tags, m.UNTAGGED].map((t) => {
        const key = m.tagKey(t), mode = filter[key], name = t || 'Ohne Tag'
        return <button key={key} type="button" class={`tag-btn ${mode > 0 ? 'only' : mode < 0 ? 'off' : ''}`} data-color={t ? tagColor(t) : undefined}
          aria-label={`${name}: ${says[mode]}`} title={`${name}: ${says[mode]}`} onClick={() => setFilter({ ...filter, [key]: next[mode] })}>
          {mode && <Icon name={mode > 0 ? 'check' : 'hidden'} size={14} />}{name}</button>
      })}
    </div>
  )
}

export function AddTask({ placeholder, onAdd, small, autoFocus, tags = [] }) {
  const [text, setText] = useState('')
  const input = useRef()
  // Beim Tippen von # die vorhandenen Tags der Liste anbieten.
  const typed = /(?:^|\s)#([^\s#]*)$/.exec(text)?.[1].toLowerCase()
  const suggestions = typed === undefined ? [] : tags.filter((t) => /^\p{L}[\p{L}\p{N}_&-]*$/u.test(t) && t.toLowerCase().startsWith(typed) && t.toLowerCase() !== typed).slice(0, 8)
  const add = (raw) => { if (raw.trim()) { onAdd(raw); setText('') } }
  return (
    <form class={`add ${small ? 'small' : ''}`} onSubmit={(e) => { e.preventDefault(); add(text) }}>
      <Icon name="plus" size={small ? 17 : 20} />
      <input ref={input} value={text} placeholder={placeholder} aria-label={placeholder} maxlength={2500} enterkeyhint="done" autoFocus={autoFocus} onInput={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const clip = e.clipboardData.getData('text')
          // Mehrzeilig eingefügter Text wird zu mehreren Aufgaben, praktisch für den Umzug.
          if (clip.trim().includes('\n')) { e.preventDefault(); add(text + clip) }
        }} />
      {text.trim() && <button class="add-btn">Hinzufügen</button>}
      {suggestions.length > 0 && <div class="tag-suggest">{suggestions.map((t) => <button key={t} type="button" class="tag-btn" data-color={tagColor(t)} onMouseDown={(e) => e.preventDefault()}
        onClick={() => { setText(text.replace(/#[^\s#]*$/, `#${t} `)); input.current.focus() }}>{t}</button>)}</div>}
    </form>
  )
}

const px = (n) => `${n}px` // Preact 11 ergänzt keine Einheiten
const W = 232, H = 62, GX = 52, GY = 14, PAD = 20
export function TreeView({ ctx, roots }) {
  const { ix } = ctx
  const visible = (t) => ix.children(t.id).filter((k) => ctx.visible(k) && (ctx.showWaiting || !m.isWaiting(ix, k)))
  const { nodes, rows, depth } = m.layoutTree(roots, visible)
  const pos = new Map(nodes.map((n) => [n.task.id, { x: PAD + n.depth * (W + GX), y: PAD + n.row * (H + GY), depth: n.depth }]))
  const chains = nodes.filter((n) => pos.has(n.task.afterId)).map((n) => {
    const a = pos.get(n.task.afterId), b = pos.get(n.task.id)
    const free = a.x === b.x && ![...pos.values()].some((p) => p.x === a.x && p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y))
    if (free && b.y > a.y) return [n.task.id, `M${a.x + 21} ${a.y + H}V${b.y - 3}`]
    const x = Math.max(a.x, b.x) + W
    return [n.task.id, `M${a.x + W} ${a.y + H / 2}C${x + 44} ${a.y + H / 2} ${x + 44} ${b.y + H / 2} ${b.x + W + 3} ${b.y + H / 2}`]
  })
  const width = PAD * 2 + depth * (W + GX) - GX, height = PAD * 2 + rows * (H + GY) - GY
  return (
    <div class="tree-scroll">
      <div class="tree" style={{ width: px(width), height: px(height) }}>
        <svg width={width} height={height} aria-hidden="true">
          <defs><marker id="tip" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0l8 4-8 4z" class="tip" /></marker></defs>
          {nodes.filter((n) => n.parent).map((n) => {
            const a = pos.get(n.parent.task.id), b = pos.get(n.task.id), x1 = a.x + W, y1 = a.y + H / 2, y2 = b.y + H / 2
            return <path key={n.task.id} class="edge" d={`M${x1} ${y1}C${x1 + GX / 2} ${y1} ${b.x - GX / 2} ${y2} ${b.x} ${y2}`} />
          })}
          {chains.map(([id, d]) => <path key={id} class="chain" d={d} marker-end="url(#tip)" />)}
        </svg>
        {nodes.map(({ task }) => {
          const p = pos.get(task.id), pr = m.progress(ix, task.id), waiting = m.isHidden(ix, task)
          return (
            <div key={task.id} class={`node ${task.done ? 'is-done' : ''} ${waiting ? 'is-waiting' : ''} ${ctx.taskId === task.id ? 'selected' : ''}`}
              style={{ left: px(p.x), top: px(p.y), width: px(W), height: px(H) }} onClick={() => ctx.openTask(task.id)}>
              {waiting ? <span class="check waiting"><Icon name="clock" size={14} /></span> : <Check done={task.done} title={task.title} onToggle={() => act.toggle(ix, task)} />}
              <button type="button" class="node-title" title={task.title} onClick={(e) => { e.stopPropagation(); ctx.openTask(task.id) }}>{task.title}</button>
              {pr.total > 0 && <span class="node-count">{pr.done}/{pr.total}</span>}
              {pr.total > 0 && <span class="node-bar"><i style={{ width: `${(pr.done / pr.total) * 100}%` }} /></span>}
              <IconButton icon="plus" size={16} label={`Unteraufgabe zu ${task.title}`} onClick={(e) => { e.stopPropagation(); ctx.openTask(task.id, true) }} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
