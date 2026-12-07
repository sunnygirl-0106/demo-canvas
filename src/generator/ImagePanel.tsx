import { useState } from 'react'
import { useGenerator } from '../store/generator'
import { connOf, useCanvas } from '../store/canvas'
import { fakeImageGen } from '../demo/fake'
import { matOf } from '../demo/assets'
import BottomBar from './BottomBar'
import PromptBox from './PromptBox'
import { docText, type Seg } from './promptDoc'
import { IcCamera, IcCollapse, IcExpand } from '../ui/icons'
import ImageSettings from './ImageSettings'
import { resolveImageSettings } from './imageOptions'
import { ImageRefRow } from './MaterialRow'
import SourceChip from './SourceChip'
import type { Mat, MatGet } from './materialLayout'
import { useTip } from './useTip'

/**
 * 图片节点面板：无模式 Tab。
 * 上游连了图片就在顶上摆一排参考图（视频节点连不进来，所以这里只会是图），提示词里 @ 能引用它们；
 * 一张都没连时顶上只剩右上角一枚撑大键，提示词顶上去。
 */
export default function ImagePanel({ nodeId }: { nodeId: string }) {
  const gen = useGenerator((s) => s.map[nodeId])
  const patch = useGenerator((s) => s.patch)
  const nodes = useCanvas((s) => s.nodes)
  const edges = useCanvas((s) => s.edges)
  const busy = nodes.find((n) => n.id === nodeId)?.data.busy
  const settings = resolveImageSettings(gen?.imageSettings)
  /** 插一枚 @ 引用是从外面改句子：可编辑区得重挂一遍 */
  const [ver, setVer] = useState(0)
  /** 提示词框撑大 / 收回，和视频面板同一枚键、同一个位置 */
  const [big, setBig] = useState(false)
  const { tip, node: tipNode } = useTip()

  const get: MatGet = (id) => matOf(nodes.find((n) => n.id === id))
  const refs = connOf(edges, nodeId).map(get).filter((m): m is Mat => m?.kind === 'image')
  /** 句子：老数据只有 prompt 一段文字，先当成一段纯文字接着用 */
  const doc: Seg[] = gen?.doc.length ? gen.doc : [{ t: 'text', v: gen?.prompt ?? '' }]
  const say = (doc: Seg[]) => docText(doc, { nameOf: (id) => get(id)?.name })

  return (
    <>
      {tipNode}
      {/*
        * 顶上这一行：左边参考图，右端撑大键。没有参考图时这一行和文生视频一样浮到右上角，
        * 提示词顶上去 —— 撑大键只占一个角，不为它单开一条带子。
        * 没有模式球，所以也没有那条细线：线是用来隔开「在做什么」和「怎么看」的，这里只有后一件。
        */}
      <div className="gp-tabrow gp-tabrow-img">
        <ImageRefRow nodeId={nodeId} mats={refs} />
        <div className="gp-tabend">
          <button className={'gp-grow' + (big ? ' on' : '')} aria-pressed={big}
            aria-label={big ? '收起提示词框' : '放大提示词框'} {...tip(big ? '收起提示词框' : '放大提示词框')}
            onClick={() => setBig((v) => !v)}>
            {big ? <IcCollapse size={16} sw={1.8} /> : <IcExpand size={16} sw={1.8} />}</button>
        </div>
      </div>
      <PromptBox
        doc={doc}
        ver={`${nodeId}:${ver}`}
        onDoc={(doc) => patch(nodeId, { doc, prompt: say(doc) })}
        renderSeg={(s) => {
          if (s.t !== 'ref') return null
          const m = get(s.id)
          return m ? <SourceChip mat={m} role="参考图" label={s.name} /> : null
        }}
        placeholder="描述你想要生成的图片，输入 @ 引用素材"
        mats={refs}
        onInsert={(doc) => { patch(nodeId, { doc, prompt: say(doc) }); setVer((v) => v + 1) }}
        big={big}
      />
      <BottomBar
        cost={94 * settings.count}
        busy={!!busy}
        onSend={() => fakeImageGen(nodeId, settings)}
        left={
          <>
            <ImageSettings nodeId={nodeId} />
            <div className="gp-chip"><IcCamera size={12} />摄像机</div>
          </>
        }
      />
    </>
  )
}
