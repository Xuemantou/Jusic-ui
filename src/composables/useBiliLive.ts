/**
 * B站直播弹幕点歌（模块级单例，与 useSocket 同一套写法）。
 *
 * 逻辑必须常驻：房间管理面板只是它的 UI，关掉面板要照常收弹幕，
 * 刷新页面回来后还要按房间配置自动恢复连接。
 *
 * 「谁能连」由租约决定，不用角色判断 —— 站点只有面板密码鉴权、没有真实用户身份，
 * 谁输了密码谁是管理员，拿它决定"该由谁连"没有意义。
 * 租约 = Redis SET NX + TTL(45s)：先到先得、持有者每 15s 续期、
 * 浏览器关掉后自动过期让别的窗口接管，保证同一房间任何时刻只有一条弹幕连接。
 */
import { computed, ref } from 'vue'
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
import { useHouseStore } from '@/stores/house'

// B 站要求 30s 内发一次心跳，取 20s 留出网络抖动余量（贴 30s 会踩线被踢下线）
const HEARTBEAT_MS = 20000
// B 站会周期性推送 op=3 人气值，连续 60s 一帧都没有说明连接已假死
const FRAME_TIMEOUT_MS = 60000
// 租约续期间隔：后端 TTL 45s，这里 15s 续一次，留两次重试余量
const LEASE_RENEW_MS = 15000
/** 本窗口的标识放 sessionStorage：同标签页刷新后不变（能续自己的租约），新标签页则是新身份 */
const HOLDER_KEY = 'BILI_HOLDER_ID'

// ---------------- 模块级单例状态 ----------------
const roomId = ref('')
const switchLimit = ref(3)
const autoConnect = ref(false)
const connected = ref(false)
const danmakuCount = ref(0)
const lastDanmaku = ref('')
/** 当前租约持有者（别的窗口在连时前端据此提示） */
const leaseHolder = ref<string | null>(null)
const busy = ref(false)

let socket: WebSocket | null = null
let timer: ReturnType<typeof setInterval> | null = null
let watchdog: ReturnType<typeof setInterval> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let leaseTimer: ReturnType<typeof setInterval> | null = null
let manualClose = false
let reconnectDelay = 3000
let lastFrameAt = 0
/**
 * 连接代次。关闭/重连/重复点按钮都会自增，
 * 旧 socket 派发的事件在代次不匹配时一律忽略（见 closeSocket）。
 */
let generation = 0
/** 已经投过票的观众 uid：同一个人重复刷「切歌」不重复投票 */
let switchUsers: Record<number, string> = {}
/** 自动连接只尝试一次（用户手动断开后不再自己连回来） */
let autoTried = false
// 换房或主动断开后，旧请求不能再改动配置、续租或打开连接。
let roomEpoch = 0

// useSocket / useToast 依赖 Pinia，只能在 setup 里取，取到后存下来给模块级回调用
type SendFn = (destination: string, body?: unknown) => void
let sendFn: SendFn | null = null
let toastFn: { error: (m: string) => void; info: (m: string) => void } | null = null

function holderId(): string {
  let id = sessionStorage.getItem(HOLDER_KEY)
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    sessionStorage.setItem(HOLDER_KEY, id)
  }
  return id
}

const isHolder = computed(() => leaseHolder.value === holderId())

// ---------------- 后端接口 ----------------
async function loadConfig(): Promise<void> {
  const epoch = roomEpoch
  try {
    const response = await fetch(`${baseUrl}/bili/room/${useHouseStore().houseId}`)
    if (!response.ok) return
    const text = await response.json()
    if (epoch !== roomEpoch || text.code !== '20000') return
    roomId.value = text.data.roomId ?? ''
    autoConnect.value = text.data.autoConnect === true
    switchLimit.value = text.data.switchLimit ?? 3
    leaseHolder.value = text.data.holder ?? null
  } catch {
    // 房间配置读不到不影响手动连接
  }
}

/** 保存房间配置（写操作要房间管理员密码，站点没有用户身份） */
async function saveConfig(adminPwd: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/bili/room/${useHouseStore().houseId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminPwd,
        roomId: roomId.value,
        autoConnect: autoConnect.value,
        switchLimit: switchLimit.value,
      }),
    })
    const text = await response.json()
    if (text.code !== '20000') {
      toastFn?.error(text.message ?? '保存失败')
      return false
    }
    return true
  } catch {
    toastFn?.error('保存配置失败，请稍后重试')
    return false
  }
}

async function postLease(method: 'POST' | 'DELETE', house = useHouseStore().houseId): Promise<any> {
  const url =
    method === 'POST'
      ? `${baseUrl}/bili/lease/${house}`
      : `${baseUrl}/bili/lease/${house}?holderId=${encodeURIComponent(holderId())}`
  try {
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'POST' ? JSON.stringify({ holderId: holderId() }) : undefined,
    })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  }
}

/** 抢或续租约；返回是否持有连接权 */
async function takeLease(): Promise<boolean> {
  const epoch = roomEpoch
  const house = useHouseStore().houseId
  const text = await postLease('POST', house)
  if (epoch !== roomEpoch) {
    if (text?.code === '20000' && house !== useHouseStore().houseId) void postLease('DELETE', house)
    return false
  }
  if (text?.code === '20000') {
    leaseHolder.value = holderId()
    return true
  }
  if (text?.data) leaseHolder.value = String(text.data)
  return false
}

function stopLeaseRenew() {
  if (leaseTimer) {
    clearInterval(leaseTimer)
    leaseTimer = null
  }
}

/** 连接期间定时续期；发现租约已被别人拿走就让出连接 */
function startLeaseRenew() {
  stopLeaseRenew()
  const epoch = roomEpoch
  leaseTimer = setInterval(async () => {
    const text = await postLease('POST')
    if (epoch !== roomEpoch) return
    if (text?.code === '20000') return
    stopLeaseRenew()
    toastFn?.error('直播间连接已被其他窗口接管')
    disconnect()
  }, LEASE_RENEW_MS)
}

function releaseLease(house: string) {
  stopLeaseRenew()
  if (isHolder.value) void postLease('DELETE', house)
  leaseHolder.value = null
}

// ---------------- B 站侧握手 ----------------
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

// ---------------- 连接生命周期 ----------------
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

async function connect(isReconnect = false): Promise<void> {
  const epoch = roomEpoch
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
    toastFn?.error('请输入正确的直播间房间号或链接')
    return
  }

  const realRoom = await getRoomId(room)
  if (epoch !== roomEpoch) return
  if (!realRoom?.room_id) {
    toastFn?.error('获取直播间信息失败，请检查房间号')
    if (isReconnect) scheduleReconnect('获取直播间信息失败')
    return
  }
  const realData = await getWebSocketHost(realRoom.room_id)
  if (epoch !== roomEpoch) return
  if (!realData?.host_server_list?.length) {
    toastFn?.error('获取弹幕服务器失败，请稍后重试')
    if (isReconnect) scheduleReconnect('获取弹幕服务器失败')
    return
  }
  const buvid = await getBuvid()
  if (epoch !== roomEpoch) return
  openSocket(realRoom, realData, buvid)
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
  toastFn?.error(`弹幕连接中断（${reason}），${Math.round(delay / 1000)} 秒后自动重连`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (!manualClose) connect(true)
  }, delay)
}

function onMessage(evt: MessageEvent) {
  lastFrameAt = Date.now()
  const packet = convertToObject(evt.data as ArrayBuffer)
  if (packet.authReply) handleAuthReply(packet.authReply)
  if (packet.messages.length !== 0) onMessageReply(packet.messages)
}

// op=8 是认证结果。不处理它的话，认证失败时界面照样显示「已连接」
function handleAuthReply(body: any) {
  const reply = Array.isArray(body) ? body[0] : body
  if (!reply || typeof reply !== 'object' || reply.code === undefined) return
  if (reply.code === 0) {
    connected.value = true
    reconnectDelay = 3000
  } else {
    toastFn?.error(`弹幕服务器认证失败（code=${reply.code}），正在重连`)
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
        sendFn?.('/music/pick', {
          name: command.name,
          source: command.source,
          quality: command.quality,
          sendTime: Date.now(),
        })
      } else if (command?.type === 'skip') {
        switchUsers[data.info[2][0]] = data.info[2][1]
        if (Object.keys(switchUsers).length > switchLimit.value) {
          sendFn?.('/music/skip/vote')
        }
      }
    }
  } catch (e) {
    console.error('On Message Resolve Error: ', e)
  }
}

/** 断开并释放租约，让别的窗口能立刻接管 */
function disconnect() {
  stopRoom(useHouseStore().houseId)
}

function stopRoom(house: string) {
  roomEpoch++
  manualClose = true
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  closeSocket()
  releaseLease(house)
}

/** 用户在面板里点「连接直播间」：先抢租约，成功才建连接 */
async function connectByUser(adminPwd?: string): Promise<void> {
  if (busy.value) return
  const epoch = roomEpoch
  busy.value = true
  try {
    if (adminPwd) {
      const saved = await saveConfig(adminPwd)
      if (!saved || epoch !== roomEpoch) return
    }
    const acquired = await takeLease()
    if (epoch !== roomEpoch) return
    if (!acquired) {
      toastFn?.error('已有其他窗口在连接该直播间，请先在那里断开')
      return
    }
    startLeaseRenew()
    await connect()
  } finally {
    if (epoch === roomEpoch) busy.value = false
  }
}

/**
 * 进房间时按房间配置自动恢复连接（房主配置了「自动连接」才连）。
 * 只在第一次进入时尝试，用户手动断开后不会自己连回来。
 */
async function autoConnectIfNeeded(): Promise<void> {
  if (autoTried) return
  autoTried = true
  const epoch = roomEpoch
  await loadConfig()
  if (epoch !== roomEpoch || busy.value) return
  if (!autoConnect.value || !roomId.value) {
    return
  }
  if (!(await takeLease()) || epoch !== roomEpoch) {
    // 别的窗口已经在连了，这里什么都不做，等它断开后重新进房即可
    return
  }
  startLeaseRenew()
  await connect()
}

function leaveRoom(house: string) {
  stopRoom(house)
  autoTried = false
  roomId.value = ''
  switchLimit.value = 3
  autoConnect.value = false
  switchUsers = {}
  lastDanmaku.value = ''
  danmakuCount.value = 0
  busy.value = false
}

export function useBiliLive() {
  const { send } = useSocket()
  sendFn = send
  toastFn = useToast()

  return {
    roomId,
    switchLimit,
    autoConnect,
    connected,
    danmakuCount,
    lastDanmaku,
    leaseHolder,
    isHolder,
    busy,
    loadConfig,
    saveConfig,
    connectByUser,
    disconnect,
    autoConnectIfNeeded,
    leaveRoom,
    /** 换歌时清空投票记录 */
    onSongChanged() {
      switchUsers = {}
    },
  }
}
