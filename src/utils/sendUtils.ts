/**
 * 发送消息工具集 —— 解析聊天框输入的指令
 */

/**
 * 去掉零宽字符等不可见字符。
 *
 * 从网页、弹幕、聊天记录里复制文本时常混入 U+200B 这类字符：肉眼完全看不出来，
 * 但 `split(/\s+/)` 不认它，于是「点歌」匹配不上指令 —— 消息被当成普通聊天发出去，
 * 用户还以为点了歌（表现为"点了很多首都没进点歌房"）。
 */
export function stripInvisible(text: string): string {
  return text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
}

/** 解析指令（取第一个空格分隔的 token） */
export function parseInstruction(message: string | null | undefined): string {
  if (!message || message.length === 0) return ''
  const strings = stripInvisible(message).trim().split(/\s+/)
  return strings.length > 0 ? strings[0] : ''
}

/** 解析指令后的内容 */
export function parseContent(instruction: string, message: string | null | undefined): string {
  if (!message || message.length === 0) return ''
  const replaced = stripInvisible(message).replace(instruction, '')
  return replaced.length > 0 ? replaced.replace(/^\s*/g, '') : ''
}
