/**
 * B 站直播弹幕协议：组包与解包。
 *
 * 包结构 = 16 字节头 + body：
 *   0..3  packetLen 整包长度    4..5  headerLen 头长度（固定 16）
 *   6..7  ver  0=明文 JSON / 1=心跳或认证回包 / 3=brotli（内部又是一段完整帧序列）
 *   8..11 op   2=心跳 3=人气值 5=业务消息 7=认证 8=认证回包    12..15 seq
 *
 * 解包必须逐帧读各自的 ver/op：一个 WebSocket 消息里可以塞多帧，各帧版本还能不同。
 * 参考实现（streetartist/BiliKit 的 _parse_ws_data）也是每帧各读各的 header。
 */
import decompress from 'brotli/decompress'
import { stripInvisible } from './sendUtils'

export const OP_HEARTBEAT = 2
export const OP_AUTH = 7
export const OP_AUTH_REPLY = 8
export const OP_SEND_MSG_REPLY = 5

const HEADER_LEN = 16
const encoder = new TextEncoder()

/** 组一个协议包：认证包 op=7 带 body，心跳包 op=2 无 body */
export function makePacket(op: number, body?: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(HEADER_LEN + (body?.length ?? 0))
  const view = new DataView(buf)
  view.setUint32(0, buf.byteLength)
  view.setUint16(4, HEADER_LEN)
  view.setUint16(6, 1)
  view.setUint32(8, op)
  view.setUint32(12, 1)
  if (body) new Uint8Array(buf, HEADER_LEN).set(body)
  return buf
}

/** 认证包：把 joinData 按 op=7 打包 */
export function getCertification(json: string): ArrayBuffer {
  return makePacket(OP_AUTH, encoder.encode(json))
}

/** 弹幕里的一条点歌/切歌指令 */
export type DanmakuCommand =
  | { type: 'pick'; name: string; source: 'wy' | 'qq'; quality?: string }
  | { type: 'skip' }

/**
 * 解析弹幕文本里的指令，不是指令返回 null。
 *
 * 文本先去不可见字符再 trim：弹幕自带零宽字符或前后空白时，不清理就匹配不上「点歌」，
 * 或者把脏字符当歌名去搜。
 * QQ 源用 + 代替空白，且必须全局替换 —— 只替第一个空格会让「点歌qq 周杰伦 晴天」搜不到。
 */
export function parseDanmakuCommand(text: string): DanmakuCommand | null {
  const content = stripInvisible(text).trim()
  if (content.startsWith('点歌qq')) {
    return { type: 'pick', name: content.slice(4).trim().replace(/\s+/g, '+'), source: 'qq' }
  }
  if (content.startsWith('点歌')) {
    let name = content.slice(2).trim()
    let quality = '320k'
    if (name.endsWith(' flac') || name.endsWith(' FLAC')) {
      quality = 'flac'
      name = name.slice(0, -5).trim()
    }
    return { type: 'pick', name, source: 'wy', quality }
  }
  if (content.startsWith('切歌') || content.startsWith('投票切歌')) {
    return { type: 'skip' }
  }
  return null
}

export interface DanmakuPacket {
  /** 业务消息（op=5）；brotli 包内层帧会递归展开合并到这里 */
  messages: any[]
  /** 认证回包（op=8），没有则为 null */
  authReply: any | null
}

/**
 * 解一条 WebSocket 消息（内部可能含多个帧），并按帧分发。
 *
 * 之前是拿「首帧」的 ver/op 判定整包：只要首帧恰好是心跳/人气值（ver=1 op=3），
 * 后面的弹幕帧就不匹配任何分支，整包弹幕被静默丢掉 —— 表现就是弹幕计数不动、
 * 点歌时灵时不灵。
 */
export function convertToObject(buf: ArrayBufferLike): DanmakuPacket {
  const dataView = new DataView(buf)
  const packet: DanmakuPacket = { messages: [], authReply: null }

  for (let i = 0; i + HEADER_LEN <= dataView.byteLength; ) {
    const packetLen = dataView.getInt32(i)
    // 长度非法说明数据不完整，停止解析（继续读会越界抛异常）
    if (packetLen < HEADER_LEN || i + packetLen > dataView.byteLength) break
    const headerLen = dataView.getInt16(i + 4)
    const ver = dataView.getInt16(i + 6)
    const op = dataView.getInt32(i + 8)
    const payload = buf.slice(i + headerLen, i + packetLen)
    try {
      if (ver === 3) {
        // brotli 压缩：解压出来又是一段完整帧序列
        const plain = decompress(new Uint8Array(payload))
        const plainBuf = plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength)
        const inner = convertToObject(plainBuf)
        packet.messages.push(...inner.messages)
        if (inner.authReply) packet.authReply = inner.authReply
      } else if (op === OP_SEND_MSG_REPLY) {
        // 业务消息是 ver=0 的明文 JSON
        const text = new TextDecoder().decode(payload)
        if (text.length !== 0) packet.messages.push(JSON.parse(text))
      } else if (op === OP_AUTH_REPLY) {
        // 认证回包是 ver=1 的 JSON，如 {"code":0}
        const text = new TextDecoder().decode(payload)
        if (text.length !== 0) packet.authReply = JSON.parse(text)
      }
      // op=2/3 心跳与人气值没有 JSON body，忽略
    } catch (err) {
      console.warn('[BiliLive] 数据帧解析失败：', err)
    }
    i += packetLen
  }
  return packet
}
