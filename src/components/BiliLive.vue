<template>
  <v-dialog :model-value="modelValue" width="auto" max-width="480" @update:model-value="$emit('update:modelValue', $event)">
    <v-card>
      <v-card-title class="d-flex align-center">
        <span>B站直播弹幕点歌</span>
        <v-spacer />
        <v-btn icon size="small" variant="text" @click="$emit('update:modelValue', false)">
          <v-icon>mdi-close</v-icon>
        </v-btn>
      </v-card-title>

      <v-card-text>
        <v-text-field v-model="roomId" label="请输入B站直播间房间号或链接" variant="outlined" density="compact" hide-details />
        <v-text-field
          v-model.number="switchLimit"
          label="超过多少人投票切歌"
          type="number"
          variant="outlined"
          density="compact"
          hide-details
          class="mt-3"
        />
        <v-btn :color="connected ? 'error' : 'primary'" block class="mt-4" @click="connected ? disconnectBiliBili() : connectBiliBili()">
          {{ connected ? '断开连接' : '连接直播间' }}
        </v-btn>

        <div class="text-caption mt-3">
          <span :class="connected ? 'text-success' : 'text-medium-emphasis'">{{ connected ? '● 已连接' : '○ 未连接' }}</span>
          <span class="on-surface-variant">
            · 已收到 {{ danmakuCount }} 条弹幕<template v-if="lastDanmaku"> · 最近：{{ lastDanmaku }}</template>
          </span>
        </div>

        <div class="text-caption on-surface-variant mt-4">
          <div>1. 弹幕发送「点歌 歌曲名」即可点歌（默认网易云）</div>
          <div>2. 弹幕发送「点歌qq 歌曲名」切换到 QQ 曲源</div>
          <div>3. 弹幕发送「切歌」或「投票切歌」发起投票切歌</div>
        </div>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { baseUrl } from '@/config/environment'
import {
  OP_HEARTBEAT,
  convertToObject,
  getCertification,
  makePacket,
  parseDanmakuCommand,
} from '@/utils/biliDanmaku'
import { useSocket } from '@/composables/useSocket'
import { useToast } from '@/composables/useToast'

const props = defineProps<{
  modelValue: boolean
  playingId?: string
}>()

defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { send } = useSocket()
const toast = useToast()

const roomId = ref('')
const connected = ref(false)
const danmakuCount = ref(0)
const lastDanmaku = ref('')
const switchLimit = ref(3)
const switchUsers = ref<Record<number, string>>({})
let socket: WebSocket | null = null
let timer: ReturnType<typeof setInterval> | null = null
let watchdog: ReturnType<typeof setInterval> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let manualClose = false
let reconnectDelay = 3000
let lastFrameAt = 0
/**
 * 连接代次。关闭/重连/重复点按钮都会自增，
 * 旧 socket 派发的事件在代次不匹配时一律忽略（见 closeSocket）。
 */
let generation = 0
/** 组件已销毁：异步流程回来后不允许再建立连接 */
let disposed = false

// B 站要求 30s 内发一次心跳，取 20s 留出网络抖动余量（贴 30s 会踩线被踢下线）
const HEARTBEAT_MS = 20000
// B 站会周期性推送 op=3 人气值，连续 60s 一帧都没有说明连接已假死
const FRAME_TIMEOUT_MS = 60000

watch(
  () => props.playingId,
  (newValue, oldValue) => {
    if (newValue && newValue !== oldValue) {
      switchUsers.value = {}
    }
  },
)

async function getRoomId(id: string) {
  try {
    const response = await fetch(`${baseUrl}/bili/room_init/${id}`)
    if (!response.ok) return {}
    const text = await response.json()
    if (text.code == '20000') return text.data.data
    return {}
  } catch {
    return {}
  }
}

async function getWebSocketHost(roomid: string) {
  try {
    // getDanmuInfo 已被 B 站风控拦截（固定返回 code -352，需要登录态 + WBI 签名），
    // 这里改用 getConf：同样给出弹幕服务器地址与 wss 握手 token，且无需登录。
    const response = await fetch(`${baseUrl}/bili/getConf/${roomid}`)
    if (!response.ok) return {}
    const text = await response.json()
    if (text.code == '20000') return text.data.data
    return {}
  } catch {
    return {}
  }
}

/**
 * B 站设备指纹 buvid3。
 *
 * 弹幕服务器按它决定往这条连接推多少消息：认证包里不带 buvid 时推送会被大幅降级
 * —— 实测同一房间、同一时段，两条连接的差别只有这个字段：
 * 不带 buvid 收到 85 条消息 / 48 条弹幕，带了收到 381 条消息 / 109 条弹幕。
 * 冷清一点的直播间，降级后就是"一条都收不到"。
 *
 * 浏览器直连 B 站 spi 接口会被跨域拦下，所以走后端代理；这个值本身是设备级的，缓存长期复用。
 */
async function getBuvid(): Promise<string> {
  const cached = window.localStorage.getItem('BILI_BUVID')
  if (cached) return cached
  try {
    const response = await fetch(`${baseUrl}/bili/buvid`)
    if (!response.ok) return ''
    const text = await response.json()
    const buvid: string = text?.data?.data?.b_3 ?? ''
    if (buvid) window.localStorage.setItem('BILI_BUVID', buvid)
    return buvid
  } catch {
    return ''
  }
}

async function connectBiliBili(isReconnect = false) {
  manualClose = false
  // 取消待执行的重连：否则它会在新连接刚建立后，又把新连接当成旧连接掐掉
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (!isReconnect) {
    danmakuCount.value = 0
    lastDanmaku.value = ''
  }

  let room = roomId.value
  if (room.indexOf('h5/') !== -1) room = room.replace('h5/', '')
  const numberStrArray = room.match(/\d+/)
  if (numberStrArray) room = numberStrArray[0]
  else {
    toast.error('请输入正确的直播间房间号或链接')
    return
  }

  const realRoom = await getRoomId(room)
  // 组件已销毁（用户离开页面）时，await 回来的结果不能再建连接 ——
  // 否则会留下一条无人关闭的弹幕连接，人在别处、歌却还在被点
  if (disposed) return
  if (!realRoom?.room_id) {
    toast.error('获取直播间信息失败，请检查房间号')
    if (isReconnect) scheduleReconnect('获取直播间信息失败')
    return
  }
  const realData = await getWebSocketHost(realRoom.room_id)
  if (disposed) return
  if (!realData?.host_server_list?.length) {
    toast.error('获取弹幕服务器失败，请稍后重试')
    if (isReconnect) scheduleReconnect('获取弹幕服务器失败')
    return
  }
  const buvid = await getBuvid()
  if (disposed) return

  openSocket(realRoom, realData, buvid)
}

/**
 * 关掉当前弹幕连接，并作废它的全部回调。
 *
 * 旧 socket 的 onclose/onerror 是异步派发的：不拦的话，它会在新连接建立之后
 * 清掉新连接的心跳定时器、把 connected 置回 false、再触发一次重连，
 * 于是新旧两条连接同时收弹幕 —— 同一条「点歌 xx」被处理两次（第二次必然
 * 「已在播放列表」），心跳还停摆被 B 站踢下线，接着就是重连循环。
 */
function closeSocket() {
  generation++
  stopTimers()
  connected.value = false
  const old = socket
  socket = null
  if (old) {
    old.onopen = null
    old.onmessage = null
    old.onerror = null
    old.onclose = null
    try {
      old.close()
    } catch {
      // 已经关闭或从未打开，忽略
    }
  }
}

function openSocket(realRoom: any, realData: any, buvid: string) {
  closeSocket() // 任何时刻只允许存在一条弹幕连接
  const gen = generation
  const ws = new WebSocket(`wss://${realData.host_server_list[0].host}/sub`)
  /** 只有「当前代次 + 当前 socket」的事件才允许改动状态与定时器 */
  const isCurrent = () => gen === generation && socket === ws
  socket = ws
  ws.binaryType = 'arraybuffer'

  ws.onopen = () => {
    if (!isCurrent()) return
    // 握手成功不代表认证通过：connected 要等 op=8 返回 {"code":0} 才置位
    const joinData: Record<string, unknown> = {
      uid: 0,
      roomid: realRoom.room_id,
      protover: 3,
      platform: 'web',
      type: 2,
      key: realData.token,
    }
    // 没取到就不带这个字段：发空串和带一个无效值一样会被 B 站当成没有
    if (buvid) joinData.buvid = buvid
    ws.send(getCertification(JSON.stringify(joinData)))
    lastFrameAt = Date.now()

    timer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return
      // 心跳包：op=2、无 body
      ws.send(makePacket(OP_HEARTBEAT))
    }, HEARTBEAT_MS)

    // TCP 还开着但 B 站已停止推送时不会触发 onclose，只能靠无帧超时兜底
    watchdog = setInterval(() => {
      if (!isCurrent() || ws.readyState !== WebSocket.OPEN) return
      if (Date.now() - lastFrameAt > FRAME_TIMEOUT_MS) {
        console.warn('[BiliLive] 超过 60s 未收到任何帧，判定连接假死，强制重连')
        ws.close()
      }
    }, 15000)
  }

  // 断线/失败时必须复位状态，否则按钮一直显示「断开连接」、定时器继续跑
  ws.onclose = () => {
    if (!isCurrent()) return
    socket = null
    stopTimers()
    connected.value = false
    if (!manualClose) scheduleReconnect('连接已断开')
  }
  ws.onerror = () => {
    if (!isCurrent()) return
    stopTimers()
    connected.value = false
    // onerror 不保证后面跟 onclose，这里也要兜底触发重连
    if (!manualClose) scheduleReconnect('连接出错')
  }
  ws.onmessage = (evt) => {
    if (!isCurrent()) return
    onMessage(evt)
  }
}

function stopTimers() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  if (watchdog) {
    clearInterval(watchdog)
    watchdog = null
  }
}

function scheduleReconnect(reason: string) {
  if (manualClose || reconnectTimer) return
  const delay = reconnectDelay
  reconnectDelay = Math.min(reconnectDelay * 2, 30000)
  toast.error(`弹幕连接中断（${reason}），${Math.round(delay / 1000)} 秒后自动重连`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (!manualClose) connectBiliBili(true)
  }, delay)
}

function onMessage(evt: MessageEvent) {
  lastFrameAt = Date.now()
  const packet = convertToObject(evt.data as ArrayBuffer)
  if (packet.authReply) handleAuthReply(packet.authReply)
  if (packet.messages.length !== 0) onMessageReply(packet.messages)
}

// op=8 是认证结果。之前完全没处理它，导致认证失败时界面照样显示「已连接」
function handleAuthReply(body: any) {
  const reply = Array.isArray(body) ? body[0] : body
  if (!reply || typeof reply !== 'object' || reply.code === undefined) return
  if (reply.code === 0) {
    connected.value = true
    reconnectDelay = 3000
  } else {
    toast.error(`弹幕服务器认证失败（code=${reply.code}），正在重连`)
    socket?.close()
  }
}

function onMessageReply(data: any) {
  try {
    if (Array.isArray(data)) {
      data.forEach((d) => onMessageReply(d))
    } else if (data.cmd == 'DANMU_MSG') {
      const rawContent: string = data.info?.[1] ?? ''
      danmakuCount.value++
      lastDanmaku.value = `${data.info[2]?.[1] ?? ''}：${rawContent}`
      const command = parseDanmakuCommand(rawContent)
      if (command?.type === 'pick') {
        // 只发后端 Music 认识的字段（别把指令自身的 type 一起塞进点歌载荷）
        send('/music/pick', {
          name: command.name,
          source: command.source,
          quality: command.quality,
          sendTime: Date.now(),
        })
      } else if (command?.type === 'skip') {
        switchUsers.value[data.info[2][0]] = data.info[2][1]
        if (Object.keys(switchUsers.value).length > switchLimit.value) {
          send('/music/skip/vote')
        }
      }
    }
  } catch (e) {
    console.error('On Message Resolve Error: ', e)
  }
}

function disconnectBiliBili() {
  manualClose = true
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  closeSocket()
}

onBeforeUnmount(() => {
  disposed = true
  disconnectBiliBili()
})
</script>
