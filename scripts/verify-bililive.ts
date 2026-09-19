/**
 * B 站弹幕链路校验
 *
 * 覆盖两处只在真实弹幕下才暴露、且都曾让「弹幕点歌」时灵时不灵的逻辑：
 * 1. 解包：一个 WebSocket 消息里可能有多个帧、各帧版本还不同，必须逐帧判读；
 * 2. 指令解析：弹幕文本 → 点歌 / 切歌指令。
 *
 * 运行：npm run verify:bililive
 */
import { brotliCompressSync } from 'node:zlib'
import { OP_AUTH_REPLY, OP_SEND_MSG_REPLY, convertToObject, getCertification, makePacket, parseDanmakuCommand } from '../src/utils/biliDanmaku'
import { parseContent, parseInstruction } from '../src/utils/sendUtils'

let failed = 0

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? `  ${detail}` : ''}`)
  if (!ok) failed++
}

const encoder = new TextEncoder()

/** 组一个指定 ver/op 的帧（协议头固定 16 字节） */
function frame(ver: number, op: number, body?: Uint8Array): Buffer {
  const buf = Buffer.alloc(16 + (body?.length ?? 0))
  buf.writeUInt32BE(buf.length, 0)
  buf.writeUInt16BE(16, 4)
  buf.writeUInt16BE(ver, 6)
  buf.writeUInt32BE(op, 8)
  buf.writeUInt32BE(1, 12)
  if (body) Buffer.from(body).copy(buf, 16)
  return buf
}
const jsonFrame = (cmd: string, text = '') =>
  frame(0, OP_SEND_MSG_REPLY, encoder.encode(JSON.stringify({ cmd, info: [0, text, [10086, '观众']] })))
/** op=3 人气值帧：ver=1，body 是 4 字节大端数字，没有 JSON */
const popularityFrame = () => frame(1, 3, Buffer.from([0, 0, 0x27, 0x0f]))
/** op=5 ver=3：body 是 brotli，解压后又是完整帧序列 */
const brotliFrame = (...frames: Buffer[]) => frame(3, OP_SEND_MSG_REPLY, brotliCompressSync(Buffer.concat(frames)))

const asAB = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
const cmdsOf = (buf: Buffer) => convertToObject(asAB(buf)).messages.filter((d) => d?.cmd).map((d) => d.cmd as string)
const danmuCount = (buf: Buffer) => cmdsOf(buf).filter((c) => c === 'DANMU_MSG').length

check('单帧明文弹幕', danmuCount(jsonFrame('DANMU_MSG', '点歌 晴天')) === 1)

const compressed = brotliFrame(jsonFrame('DANMU_MSG'), jsonFrame('DANMU_MSG'), jsonFrame('WATCHED_CHANGE'))
check('brotli 压缩包展开', danmuCount(compressed) === 2, `弹幕 ${danmuCount(compressed)} 条`)

// 旧实现拿首帧的 ver/op 判定整包：首帧是心跳时，后面的弹幕被整包丢掉
const popularityFirst = Buffer.concat([popularityFrame(), compressed])
check('首帧为心跳/人气时不丢弹幕', danmuCount(popularityFirst) === 2, `弹幕 ${danmuCount(popularityFirst)} 条`)

// 同上，但后面跟的是明文弹幕帧
const popularityThenPlain = Buffer.concat([popularityFrame(), jsonFrame('DANMU_MSG', '点歌 晴天')])
check('人气帧在前、明文弹幕在后', danmuCount(popularityThenPlain) === 1, `弹幕 ${danmuCount(popularityThenPlain)} 条`)

// 尾帧不是 JSON 时，既不能污染前面已解析的弹幕，也不能凭空多出一条
const popularityLast = Buffer.concat([jsonFrame('DANMU_MSG', '点歌 晴天'), popularityFrame()])
check('尾帧为心跳/人气时结果不受影响', danmuCount(popularityLast) === 1, `弹幕 ${danmuCount(popularityLast)} 条`)

const auth = convertToObject(asAB(frame(1, OP_AUTH_REPLY, encoder.encode('{"code":0}'))))
check('认证回包可解析', auth.authReply?.code === 0, JSON.stringify(auth.authReply))

check('纯人气帧无业务消息', convertToObject(asAB(popularityFrame())).messages.length === 0)

const truncated = asAB(compressed.subarray(0, Math.floor(compressed.length / 2)))
let threw = false
try {
  convertToObject(truncated)
} catch {
  threw = true
}
check('截断数据不抛异常', !threw)

const heartbeat = new DataView(makePacket(2))
check('心跳包 16 字节 / op=2 / ver=1', heartbeat.byteLength === 16 && heartbeat.getInt32(8) === 2 && heartbeat.getInt16(6) === 1)

const cert = new DataView(getCertification('{"a":1}'))
check('认证包 op=7 且长度正确', cert.getInt32(0) === 23 && cert.getInt32(8) === 7)

const commands: [string, ReturnType<typeof parseDanmakuCommand>][] = [
  ['点歌 晴天', { type: 'pick', name: '晴天', source: 'wy', quality: '320k' }],
  ['点歌 晴天 flac', { type: 'pick', name: '晴天', source: 'wy', quality: 'flac' }],
  ['  点歌 晴天  ', { type: 'pick', name: '晴天', source: 'wy', quality: '320k' }],
  ['点歌qq 周杰伦 晴天', { type: 'pick', name: '周杰伦+晴天', source: 'qq' }],
  ['切歌', { type: 'skip' }],
  ['投票切歌', { type: 'skip' }],
  ['今天天气不错', null],
]
for (const [text, expected] of commands) {
  const got = parseDanmakuCommand(text)
  check(`指令「${text}」`, JSON.stringify(got) === JSON.stringify(expected), `得到 ${JSON.stringify(got)}`)
}

// 弹幕里混入零宽字符（复制粘贴常见）时，既不能漏识别，也不能把脏字符当歌名
check(
  '弹幕指令含零宽字符',
  JSON.stringify(parseDanmakuCommand('点歌\u200B 勇气')) === JSON.stringify({ type: 'pick', name: '勇气', source: 'wy', quality: '320k' }),
  JSON.stringify(parseDanmakuCommand('点歌\u200B 勇气')),
)

// 聊天框路径：识别不出指令就会降级成普通聊天发出去，用户还以为点了歌
const chatCases: [string, string, string][] = [
  ['点歌 勇气', '点歌', '勇气'],
  ['点歌\u200B 勇气', '点歌', '勇气'],
  ['\uFEFF点歌 勇气', '点歌', '勇气'],
  ['点歌\u3000勇气', '点歌', '勇气'],
]
for (const [input, expectInstruction, expectContent] of chatCases) {
  const instruction = parseInstruction(input)
  const content = parseContent(instruction, input)
  const label = input.replace(/[\u200B\uFEFF]/g, (c) => (c === '\u200B' ? '<ZWSP>' : '<BOM>'))
  check(`聊天指令「${label}」`, instruction === expectInstruction && content === expectContent, `instruction=${JSON.stringify(instruction)} content=${JSON.stringify(content)}`)
}

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`)
process.exit(failed === 0 ? 0 : 1)
