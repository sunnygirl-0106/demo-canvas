import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Mat } from './materialLayout'
import { DUR_READING, fmt } from './materialLayout'
import { CARET, docWritten, putAtCaret, segKey, type Seg } from './promptDoc'
import Overlay from './Overlay'
import { useCanvas } from '../store/canvas'
import { IcSearch } from '../ui/icons'
interface Props {
  /** 这一句的内容：文字段和标签。 */
  doc: Seg[]
  /**
   * 重建标志。打字不改它 —— 一改就把这块可编辑区整个重新挂一遍，光标会回到末尾。
   * 所以只有「起头」「插入标签」「换了模式」这种由外部改动内容的时刻才让它变。
   */
  ver: string
  onDoc: (doc: Seg[]) => void
  /** 一枚标签渲染成什么。文字由这里自己渲染。 */
  renderSeg: (s: Seg) => ReactNode
  placeholder: string
  mats: Mat[]
  /** 从 @ 面板挑了一段素材：整份句子（标签已经插在光标那一点）连同它一起交出去 */
  onInsert?: (doc: Seg[], mat: Mat) => void
  /** 撑大：可编辑区从三行长到九行。长句子、贴进来一整段脚本的时候，不必在三行的窗口里滚。 */
  big?: boolean
}
/**
 * 提示词框。这里不是「灰色模板 + 一个输入框」，而是一整句可以编辑的话：
 * 「把」「中」「时间段里的」这些字和用户自己打的字一样能删能改，标签则是原子，退格一次整枚消失。
 *
 * 做法上是一块 contentEditable：React 只在 ver 变化时把内容挂一遍，打字期间一律不碰 DOM
 * （children 用 useMemo 锁住引用，React 会整棵跳过）—— 否则每敲一个字光标都会跳回去。
 * 每次输入都把 DOM 读回一份 doc，谁被删了、谁被挪了，读一遍就知道。
 */
export default function PromptBox({ doc, ver, onDoc, renderSeg, placeholder, mats, onInsert, big }: Props) {
  const ed = useRef<HTMLDivElement>(null); const wrap = useRef<HTMLDivElement>(null)
  /** 量占位文案宽度用的影子节点（在可编辑区外面，不会被当成句子的一部分读回去） */
  const shadow = useRef<HTMLSpanElement>(null)
  const [menu, setMenu] = useState(false)
  /** 呼出时的光标位置。挑完素材要回到这里，把触发菜单的那个 @ 一起换掉。 */
  const at = useRef<Range | null>(null)
  const [q, setQ] = useState('')
  /** 解析时要按 DOM 里的身份证把标签认回来，认的是最新这一份 */
  const live = useRef(doc); live.current = doc
  /** 呼出面板里现在能看见的几行：按名字过滤，搜不到就说搜不到，不留一片空白。 */
  const hits = useMemo(() => {
    const k = q.trim().toLowerCase()
    return k ? mats.filter((m) => m.name.toLowerCase().includes(k)) : mats
  }, [mats, q])

  /** 把可编辑区里现在的样子读成一份 doc：文字归文字，标签按身份证认回原来那一枚。 */
  const read = (): Seg[] => {
    const box = ed.current
    if (!box) return live.current
    const known = new Map(live.current.filter((s) => s.t !== 'text').map((s) => [(s as { k: string }).k, s]))
    const out: Seg[] = []
    const push = (v: string) => {
      if (!v) return
      const last = out[out.length - 1]
      if (last?.t === 'text') last.v += v; else out.push({ t: 'text', v })
    }
    const walk = (node: Node) => {
      for (const n of Array.from(node.childNodes)) {
        if (n.nodeType === Node.TEXT_NODE) { push(n.nodeValue ?? ''); continue }
        if (!(n instanceof HTMLElement)) continue
        const seg = n.dataset.seg && known.get(n.dataset.seg)
        if (seg) { out.push({ ...seg }); continue }
        if (n.tagName === 'BR') { push('\n'); continue }
        // 粘贴进来的结构一律降成纯文字；换行的块级元素补一个换行
        if (getComputedStyle(n).display !== 'inline' && out.length) push('\n')
        walk(n)
      }
    }
    walk(box)
    return out
  }
  /**
   * 占位文案摆不下就不摆。它是接在句尾的那一截灰字 —— 站的是「下一个字要落的那一点」，
   * 一旦折到下一行，读起来就不再是这句话的延续，而是句子底下莫名多出来半句灰话；
   * 汉字还能从任意两个字之间断开，劈成两截更难看。编辑视频这一档起头就是
   * 「把 @素材 中 @时间段 里的 @标记 的」，一行很快就占满了，这件事随手就能撞上。
   *
   * 所以每次内容变了都量一遍：句尾那一点到右边界还剩多少，够不够摆下这几个字 ——
   * 够就照旧接在句尾，不够就整截不出现，宁可少一句提示，也不让这句话看着散掉。
   */
  const fit = (now: Seg[] = live.current) => {
    const box = ed.current; const mea = shadow.current
    if (!box || !mea) return
    // 影子节点在框外面，字体得照可编辑区抄一份（这几项还跟着窄屏的媒体查询变）
    const cs = getComputedStyle(box)
    mea.style.fontFamily = cs.fontFamily; mea.style.fontSize = cs.fontSize
    mea.style.fontWeight = cs.fontWeight; mea.style.letterSpacing = cs.letterSpacing
    mea.textContent = box.getAttribute('data-ph') ?? ''
    const r = document.createRange(); r.selectNodeContents(box)
    const rects = r.getClientRects(); const tail = rects[rects.length - 1]
    // 空句子、或者刚敲了回车：光标在行首，整行都是空的（行首这一格浏览器未必给出矩形）
    const end = now[now.length - 1]
    const head = !end || (end.t === 'text' && end.v.endsWith('\n'))
    const used = head || !tail ? 0 : tail.right - box.getBoundingClientRect().left
    // 句尾还落在右上角那块让位（.prompt-float）旁边的话，这一行右边少了那么一截
    const float = box.previousElementSibling as HTMLElement | null
    const fr = float?.offsetWidth ? float.getBoundingClientRect() : null
    const top = tail && !head ? tail.top : box.getBoundingClientRect().top
    const cut = fr && top < fr.bottom ? fr.width : 0
    box.toggleAttribute('data-ph-off', mea.offsetWidth > box.clientWidth - cut - used)
  }
  // 每次重渲染都量一遍：句子、占位文案、框的宽度，哪一样变了都可能换一个答案
  useLayoutEffect(() => { fit() })
  // 面板跟着窗口收宽：内容一个字没动，剩下的地方变了，也得重新算
  useEffect(() => {
    const box = ed.current
    if (!box) return
    const ro = new ResizeObserver(() => fit())
    ro.observe(box)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /** 占位文案的显隐直接改 DOM：打字期间这块区域不重新渲染，交给 React 就慢半拍 */
  const sync = () => {
    const next = read()
    ed.current?.toggleAttribute('data-empty', !docWritten(next))
    fit(next)
    onDoc(next)
    return next
  }
  /** 在光标处插入一段文字（@ 引用走这条路） */
  const type = (text: string) => {
    ed.current?.focus()
    document.execCommand('insertText', false, text)
    sync()
  }
  /**
   * 刚落下的那枚标签的身份证。插完标签整块可编辑区会重挂一遍，光标跟着掉到外面 ——
   * 记着是哪一枚，重挂完把光标送回它后面，用户接着打字就是接着这一句往下写。
   * 用 useLayoutEffect 而不是 rAF：这一句得在浏览器绘制之前跑完，
   * 否则中间隔着一帧，手快的人那一帧里敲的字会掉在框外面。
   */
  const landed = useRef<string | null>(null)
  useLayoutEffect(() => {
    const k = landed.current
    landed.current = null
    const box = ed.current
    const chip = k && box?.querySelector(`[data-seg="${k}"]`)
    if (!box || !chip) return
    box.focus()
    const r = document.createRange()
    r.setStartAfter(chip); r.collapse(true)
    const sel = document.getSelection(); sel?.removeAllRanges(); sel?.addRange(r)
  }, [ver])
  /**
   * 挑中一段素材：句子里落下的是一枚标签，不是 @名字 这几个字 ——
   * 缩略图 + 名字一眼认得出是哪一段（名字是随机 id，光看字认不出），
   * 而 @ 只是「怎么把它选进来的」，选完就不必再摆在句子里。
   * 落点交给浏览器：先在光标处插一个占位字符，读回来再按它切开。
   */
  const insert = (mat: Mat) => {
    setMenu(false)
    // 挑中的那一行连同菜单一起消失，它的 onMouseLeave 再也不会来 —— 不在这儿手动熄掉，
    // 「悬浮在这段素材上」就一直挂着：画布上那个节点一直亮着，句子里刚落下的这一枚
    // 也一直停在 hover 的那一档灰，看着就像它比旁边几枚特殊
    useCanvas.getState().setHoverMat(null)
    // 焦点这会儿在面板里，先把光标放回呼出时的那一点，再删掉它前面的 @ 一起替换
    ed.current?.focus()
    const r = at.current
    if (r) { const sel = document.getSelection(); sel?.removeAllRanges(); sel?.addRange(r) }
    document.execCommand('delete')
    document.execCommand('insertText', false, CARET)
    const k = segKey()
    landed.current = k
    onInsert?.(putAtCaret(read(), { t: 'ref', k, id: mat.id, name: mat.name }), mat)
  }
  /**
   * 内容在 ver 不变时保持同一批元素引用：React 见到相同引用会整棵跳过，
   * 用户敲进去的字就不会被 React 的 vdom「纠正」回上一次的样子。
   */
  const body = useMemo(() => doc.map((s, i) => s.t === 'text'
    ? <Fragment key={`t${i}`}>{s.v}</Fragment>
    // 标签整枚不可编辑：退格删掉的是一整枚，删不出半张缩略图
    : <span key={s.k} data-seg={s.k} contentEditable={false}>{renderSeg(s)}</span>),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ver])

  return <div className={'prompt-editor nodrag nowheel' + (big ? ' big' : '')} ref={wrap}>
    <div className="prompt-field" onPointerDown={(e) => { if (e.target === e.currentTarget) ed.current?.focus() }}>
      {/* 右上角浮着一簇按钮的时候（文生视频、没连参考图的图片面板），头几行在这里让开它；平时不占地方 */}
      <i className="prompt-float" aria-hidden />
      <div key={ver} ref={ed} className="prompt-input" contentEditable suppressContentEditableWarning
        role="textbox" aria-multiline aria-label="修改或生成要求"
        // 起过头的句子后面接占位文案，中间空一格；空句子则顶格，占位文案就落在光标那一点上
        data-ph={doc.length ? ` ${placeholder}` : placeholder}
        data-empty={!docWritten(doc) || undefined}
        onInput={() => {
          const sel = document.getSelection()
          const before = sel?.focusNode?.nodeValue?.slice(0, sel.focusOffset) ?? ''
          sync()
          const open = before.endsWith('@')
          if (open) { at.current = sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null; setQ('') }
          setMenu(open)
        }}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setMenu(false) }}
        /*
         * 粘贴一律取纯文字，而且一律**就是**纯文字（§3.5.3）：
         * 别人页面上的样式和结构进了这一句只会碍事，而认得出「@客厅沙发」也不替他还原成标签 ——
         * 还原一枚标签等于替他认下一段素材、或者在画面上补一处框，那都是他没做过的动作。
         * 留成文字他看得见、也改得动。
         */
        onPaste={(e) => {
          e.preventDefault()
          type(e.clipboardData.getData('text/plain'))
        }}>
        {body}
      </div>
      <span ref={shadow} className="prompt-ph-mea" aria-hidden="true" />
    </div>
    {menu && <Overlay label="引用已连接资产" anchor={wrap} className="asset-picker" onClose={() => setMenu(false)}>
      <div className="asset-search">
        <IcSearch size={14} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索节点或素材" aria-label="搜索节点或素材"
               onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { e.preventDefault(); insert(hits[0]) } }} />
      </div>
      <div className="asset-list">
        {hits.map((m, i) => <button key={m.id} className="asset-option" style={{ animationDelay: `${i * 26}ms` }}
                                    onMouseEnter={() => useCanvas.getState().setHoverMat(m.id)}
                                    onMouseLeave={() => useCanvas.getState().setHoverMat(null)}
                                    onClick={() => insert(m)}>
          {/* 一行只留三样：一张认得出的正方形缩略图、名字、行末的时长。素材名是随机 id 的时候，认的是图 */}
          <span className="asset-shot">{m.thumb && <img src={m.thumb} alt="" />}</span>
          <span className="asset-name">{m.name}</span>
          <span className="asset-dur">{m.kind === 'video' ? (m.dur != null ? fmt(m.dur) : DUR_READING) : ''}</span>
        </button>)}
        {!hits.length && <p className="helper">{mats.length ? '暂无匹配的素材' : '当前模式暂无可引用的素材'}</p>}
      </div>
    </Overlay>}
  </div>
}
