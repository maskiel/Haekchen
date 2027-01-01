import { useEffect, useRef } from 'preact/hooks'

const PATHS = {
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
  calendar: 'M4 9h16M8 3v4M16 3v4M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', back: 'M15 5l-7 7 7 7', menu: 'M4 7h16M4 12h16M4 17h16',
  chevron: 'M9 6l6 6-6 6', check: 'M5 12.5l4.5 4.5L19 7.5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  link: 'M10 14a4 4 0 005.7 0l3-3A4 4 0 0013 5.3l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1',
  note: 'M5 5h14M5 10h14M5 15h9', share: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M18 8v6M15 11h6',
  chain: 'M6 4v9a3 3 0 003 3h9M14 12l4 4-4 4', tree: 'M4 12h5M9 6h4M9 18h4M9 6v12M13 4h7v4h-7zM13 16h7v4h-7z',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01', search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  dots: 'M5 12h.01M12 12h.01M19 12h.01', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2', move: 'M4 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2zM9 13h6M13 11l2 2-2 2',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 19.500a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  sort: 'M7 5v14M3.500 15.500L7 19l3.500-3.500M13 6h8M13 12h6M13 18h4', folder: 'M4 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2z',
  tag: 'M4 5a1 1 0 011-1h6.500l8.500 8.500a1.500 1.500 0 010 2.100l-5.400 5.400a1.500 1.500 0 01-2.100 0L4 11.500zM8 8h.01',
  hidden: 'M4 4l16 16M10 6.200A9.500 9.500 0 0121 12a14 14 0 01-2.500 3.200M6.500 7.800A14 14 0 003 12a9.500 9.500 0 0012.500 5M10 10a3 3 0 004 4',
  offline: 'M3 3l18 18M8 17h9M6.5 10A4 4 0 007 17M10 6.500A5.5 5.5 0 0117.5 11 3 3 0 0120 15',
}
export const Icon = ({ name, size = 20, fill }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor"
    stroke-width={name === 'dots' || name === 'list' ? 2.2 : 1.7} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

export const IconButton = ({ icon, label, active, class: c = '', size, ...rest }) => (
  <button type="button" class={`icon-btn ${active ? 'active' : ''} ${c}`} aria-label={label} title={label} {...rest}><Icon name={icon} size={size} fill={active && icon === 'star'} /></button>
)

export const Check = ({ done, onToggle, title }) => (
  <button type="button" role="checkbox" aria-checked={done} class={`check ${done ? 'done' : ''}`}
    aria-label={`${title} ${done ? 'wieder aktivieren' : 'erledigen'}`} title={done ? 'Wieder aktivieren' : 'Erledigen'}
    onClick={(e) => { e.stopPropagation(); if (!done) navigator.vibrate?.(12); onToggle() }}><Icon name="check" size={14} /></button>
)

export const Avatar = ({ user, size = 26 }) => (
  <span class="avatar" data-color={user.color} style={{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px` }} title={user.name}>{user.name.slice(0, 1).toUpperCase()}</span>
)

const TAG_COLORS = ['blue', 'orange', 'green', 'purple', 'red', 'teal', 'pink', 'indigo']
/** Gleicher Tag, gleiche Farbe, auf allen Geräten. */
export const tagColor = (tag) => TAG_COLORS[[...tag.toLowerCase()].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7) % TAG_COLORS.length]

export function Dialog({ title, onClose, children, wide }) {
  const ref = useRef()
  useEffect(() => { ref.current.showModal() }, [])
  return (
    <dialog ref={ref} class={wide ? 'wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }}
      onMouseDown={(e) => e.target === ref.current && onClose()}>
      <div class="dialog-body">
        <header><h2>{title}</h2><IconButton icon="x" label="Schließen" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  )
}

/** Löschen durch Wischen nach links, nur per Finger. Senkrechtes Scrollen bleibt beim Browser (touch-action). */
export function Swipe({ onDelete, children }) {
  const box = useRef(), g = useRef({})
  const front = () => box.current.lastElementChild
  const far = (way) => way > box.current.offsetWidth * 0.4
  const reset = () => { box.current?.classList.remove('swiping', 'armed', 'settle') }
  const end = (e, cancelled) => {
    const s = g.current
    if (s.id !== e.pointerId) return
    s.id = null
    if (!s.active) return
    s.active = false
    const gone = !cancelled && far(s.x - e.clientX) // Loslassposition zählt: bei Ruckeln fehlen die letzten Bewegungen
    box.current.classList.add('settle')
    front().style.transform = gone ? 'translateX(-100%)' : ''
    s.timer = setTimeout(() => { if (gone) onDelete(); else reset() }, 170)
  }
  useEffect(() => () => clearTimeout(g.current.timer), [])
  return (
    <div ref={box} class="swipe"
      onPointerDown={(e) => {
        if (g.current.id != null) return
        g.current.swiped = false
        if (e.pointerType !== 'touch' || box.current.classList.contains('settle')) return
        g.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      }}
      onPointerMove={(e) => {
        const s = g.current
        if (s.id !== e.pointerId) return
        const dx = e.clientX - s.x, dy = Math.abs(e.clientY - s.y)
        if (!s.active) {
          if (dx > 12 || (dy > 12 && dy > -dx)) { s.id = null; return }
          if (dx > -12 || -dx < dy * 1.5) return
          s.active = s.swiped = true
          box.current.setPointerCapture(e.pointerId)
          box.current.classList.add('swiping')
        }
        front().style.transform = `translateX(${Math.min(0, dx)}px)`
        const armed = far(-dx)
        if (armed !== !!s.armed) { s.armed = armed; box.current.classList.toggle('armed', armed); if (armed) navigator.vibrate?.(12) }
      }}
      onPointerUp={(e) => end(e, false)} onPointerCancel={(e) => end(e, true)}
      onClickCapture={(e) => { if (g.current.swiped) { g.current.swiped = false; e.stopPropagation(); e.preventDefault() } }}>
      <span class="swipe-hint" aria-hidden="true"><Icon name="trash" size={20} /></span>
      {children}
    </div>
  )
}

/** Textfeld, das erst beim Verlassen speichert und Änderungen von außen übernimmt. */
export function LazyText({ value, onSave, multiline, ...rest }) {
  const ref = useRef(), latest = useRef()
  latest.current = { value, onSave }
  const fit = () => { const el = ref.current; if (el && multiline) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' } }
  useEffect(() => { if (document.activeElement !== ref.current) ref.current.value = value; fit() }, [value])
  const commit = () => {
    const v = ref.current?.value
    if (v !== undefined && v !== latest.current.value && latest.current.onSave(v) === false && ref.current) ref.current.value = latest.current.value
  }
  // Auch sichern, wenn das Feld mit geöffneter Tastatur verschwindet.
  useEffect(() => { const el = ref.current; return () => { if (el.value !== latest.current.value) latest.current.onSave(el.value) } }, [])
  // Beim Wechsel in eine andere App, etwa um einen Link zu kopieren, schon Getipptes sichern.
  useEffect(() => {
    if (!multiline || rest.single) return
    const f = () => document.hidden && commit()
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])
  const Tag = multiline ? 'textarea' : 'input'
  return <Tag ref={ref} rows={multiline ? 1 : undefined} onInput={fit} onBlur={commit}
    onKeyDown={(e) => { if (e.key === 'Enter' && (!multiline || rest.single)) { e.preventDefault(); ref.current.blur() } }} {...rest} />
}
